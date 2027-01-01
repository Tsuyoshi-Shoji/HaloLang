import { createHmac, randomBytes } from 'node:crypto';
import { ApiError, errors } from '../domain/api-error.js';
import { CostGuardError } from '../domain/cost-guard.js';
import type { GuardCallPermitIssuer } from '../integrations/cost-guard-call-permit.js';
import type { CostGuardCalls } from '../integrations/cost-guard-calls.js';
import { estimateChatMicroyen, type ChatCostCalibration } from '../domain/chat-cost.js';
import {
  dailyFeedbackInstructions,
  feedbackInstructions,
  parseFeedback,
} from '../domain/feedback.js';
import {
  historyForProvider,
  isUuid,
  isAvailableOnFreePlan,
  parseChatRequest,
} from '../domain/chat-request.js';
import type {
  ChatRepository,
} from '../repositories/chat-repository.js';
import type {
  ConversationMode,
  LearningLanguage,
} from '../domain/chat-request.js';
import type { ReportReason, UserOperationsRepository } from '../repositories/user-operations-repository.js';
import type { SubscriptionRepository } from '../repositories/subscription-repository.js';
import type { CallRepository } from '../repositories/call-repository.js';
import {
  stores,
  storeForPlatform,
  type Plan,
  type VerifiedStoreNotification,
} from '../integrations/store-billing.js';
import type { AiProvider } from '../integrations/openai-client.js';
import type { CostGuardSwitches } from '../integrations/cost-guard-switches.js';
import { assertGuardRoute, type GuardRouteFacts } from '../integrations/cost-guard-api-adapter.js';
import type { DeviceTokenClaims } from '../security/device-token.js';
import { createDeviceApi, type DeviceAuthDependencies } from './device-api.js';
import {
  getBillingEntitlement,
  issuePlanChangeIntent,
  markPlanChangeAwaitingStore,
  registerStorePurchase,
} from './plan-change-intents.js';
import type { ContactRequest, ContactResponse } from './contact-api.js';
import {
  CALL_MODEL_PROFILE,
  resolveConversation,
  resolveCallConversation,
  type PersonaConfig,
} from '../integrations/persona-config.js';
import {
  findScene,
  isOccupationCode,
  reviewTargets,
  sceneCatalog,
  scenarioInstructions,
  type OccupationConfig,
} from '../integrations/occupation-config.js';

const REQUEST_RECORD_TTL_SECONDS = 24 * 60 * 60;
const MAX_BODY_BYTES = 64 * 1024;
// 930分/月 × 0.8円/分。通話原価の採用基準と合わせて更新する。
const PREMIUM_CALL_MONTHLY_COST_LIMIT_MICROYEN = 744_000_000;
const textEncoder = new TextEncoder();
const feedbackLanguageNames: Readonly<Record<LearningLanguage, string>> = {
  ja: 'Japanese',
  en: 'English',
  'zh-Hans': 'Simplified Chinese',
  ko: 'Korean',
};

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<
    Record<string, string | readonly string[] | undefined>
  >;
  readonly body: string;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly sourceIp: string;
  /** 短期アクセストークンから検証した匿名端末 ID。handle() が設定する。 */
  readonly authenticatedSubject?: string;
  /** 短期アクセストークンの検証結果。handle() が設定する。 */
  readonly authenticatedDevice?: DeviceTokenClaims;
}

export interface ApiResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | AsyncIterable<Uint8Array>;
}

export interface ChatApiDependencies {
  readonly repository: ChatRepository;
  readonly deviceAuth: DeviceAuthDependencies;
  readonly aiProvider: AiProvider;
  readonly personaConfig: PersonaConfig;
  readonly occupationConfig?: OccupationConfig;
  readonly idempotencySecret?: string;
  readonly localMode: boolean;
  readonly localValidationCallSubject?: string;
  readonly localValidationAllFeatures?: boolean;
  readonly localValidationFeedbackSubject?: string;
  readonly validationCallLowReasoning?: boolean;
  readonly contactApi?: (request: ContactRequest) => Promise<ContactResponse | undefined>;
  readonly contactWebsiteOrigin?: string;
  readonly onStoreNotificationFailure?: (failure: {
    readonly store: 'apple' | 'google';
    readonly stage: 'verification' | 'processing';
  }) => void;
  readonly onCallTiming?: (timing: {
    readonly beforeModerationMs: number;
    readonly inputModerationMs: number;
    readonly generationMs: number;
    readonly outputModerationMs: number;
    readonly afterModerationMs: number;
  }) => void;
  readonly commercial?: {
    readonly closedTestFreePlan?: boolean;
    readonly freeChatCost?: ChatCostCalibration;
    readonly validationUnlimitedChatSubject?: string;
    readonly callCost?: ChatCostCalibration;
    readonly calls?: CallRepository;
    readonly qwenCalls?: {
      readonly calls: CostGuardCalls;
      readonly issuer: GuardCallPermitIssuer;
    };
    readonly userOperations?: UserOperationsRepository;
    readonly subscriptions?: Pick<SubscriptionRepository, 'plan' | 'register' | 'billing'> &
      Partial<Pick<SubscriptionRepository, 'salesOpen' | 'entitlementForPlatform' |
        'issuePlanChangeIntent' | 'markPlanChangeAwaitingStore'>>;
    readonly storeNotifications?: {
      enqueue(notification: VerifiedStoreNotification): Promise<void>;
    };
    readonly callPlan?: (subject: string) => Promise<Plan>;
    readonly feedback?: {
      readonly dailyLimit: number;
    };
    // 未設定のまま商用で動かした場合、生成系・通話開始は 503 で拒否する（fail closed）。
    readonly costGuardSwitches?: Pick<CostGuardSwitches, 'assertAllowed'>;
  };
}

function header(
  headers: Readonly<
    Record<string, string | readonly string[] | undefined>
  >,
  name: string,
): string | undefined {
  const key = Object.keys(headers).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  const value = key ? headers[key] : undefined;
  return typeof value === 'string' ? value : undefined;
}

function hasContentType(request: ApiRequest): boolean {
  return (
    header(request.headers, 'Content-Type')
      ?.split(';', 1)[0]
      ?.trim()
      .toLowerCase() === 'application/json'
  );
}

function isFeedbackDate(value: string): boolean {
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value;
}

function successHeaders(contentType: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

function jsonResponse(statusCode: number, value: unknown): ApiResponse {
  return {
    statusCode,
    headers: successHeaders('application/json; charset=utf-8'),
    body: JSON.stringify(value),
  };
}

function failureResponse(
  error: ApiError,
  requestId?: string,
): ApiResponse {
  const response: ApiResponse = {
    ...jsonResponse(error.statusCode, {
      error: {
        code: error.code,
        message: error.message,
        ...(requestId ? { requestId } : {}),
      },
    }),
    headers: {
      ...successHeaders('application/json; charset=utf-8'),
      ...(error.retryAfterSeconds
        ? { 'Retry-After': String(error.retryAfterSeconds) }
        : {}),
    },
  };
  return response;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw errors.validation();
  }
}

function operationPayload(request: ApiRequest, maxBytes = 1024): Record<string, unknown> {
  if (Buffer.byteLength(request.body, 'utf8') > maxBytes) throw errors.tooLarge();
  if (!hasContentType(request)) throw errors.validation();
  const parsed = parseJson(request.body);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw errors.validation();
  }
  return parsed as Record<string, unknown>;
}

function reportReason(reason: unknown): ReportReason {
  if (reason === 'harmful' || reason === 'sexual' || reason === 'hate' || reason === 'other') {
    return reason;
  }
  throw errors.validation();
}

function requestIdFromBody(body: string): string | undefined {
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return undefined;
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'requestId' in parsed &&
      typeof parsed.requestId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        parsed.requestId,
      )
    ) {
      return parsed.requestId;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function responseStream(
  requestId: string,
  text: string,
): AsyncIterable<Uint8Array> {
  return (async function* () {
    const event = (name: string, data: object): Uint8Array =>
      textEncoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    yield event('response.started', { requestId });
    const points = Array.from(text);
    for (let index = 0; index < points.length; index += 32) {
      yield event('response.delta', {
        text: points.slice(index, index + 32).join(''),
      });
    }
    yield event('response.completed', { requestId, finishReason: 'stop' });
  })();
}

function windowFor(nowSeconds: number, windowSeconds: number): number {
  return Math.floor(nowSeconds / windowSeconds) * windowSeconds;
}

function retryAfter(windowStart: number, windowSeconds: number): number {
  return Math.max(1, windowStart + windowSeconds - Math.floor(Date.now() / 1_000));
}

function hmac(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function createChatApi(dependencies: ChatApiDependencies) {
  const localMode = dependencies.localMode;
  const commercial = dependencies.commercial;
  const operations = commercial?.userOperations;
  if (!localMode && !commercial) throw new Error('Commercial authentication is required.');
  if (localMode && commercial) {
    throw new Error('Commercial auth cannot be combined with local mode.');
  }
  if (localMode && process.env.AWS_LAMBDA_FUNCTION_NAME) {
    throw new Error('Local development auth is disabled in Lambda.');
  }

  // 停止スイッチの判定。ローカルモードは対象外とし、商用経路だけで判定する。
  async function guard(request: ApiRequest, facts: () => Promise<GuardRouteFacts>): Promise<void> {
    if (!commercial) return;
    if (!commercial.costGuardSwitches) throw errors.unavailable();
    await assertGuardRoute(commercial.costGuardSwitches, request.method, request.path, facts);
  }

  async function consumeLimit(
    key: string,
    max: number,
    seconds: number,
  ): Promise<void> {
    const now = Math.floor(Date.now() / 1_000);
    const windowStart = windowFor(now, seconds);
    const allowed = await dependencies.repository.consumeRateLimit(
      key,
      windowStart,
      max,
      windowStart + seconds + 60,
    );
    if (!allowed) throw errors.rateLimited(retryAfter(windowStart, seconds));
  }

  function requestFingerprint(value: unknown): string {
    const secret = localMode
      ? 'local-development-only-fingerprint-key'
      : dependencies.idempotencySecret;
    if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
      throw errors.unavailable();
    }
    return hmac(secret, JSON.stringify(value));
  }

  const deviceApi = createDeviceApi(dependencies.deviceAuth, consumeLimit);

  function commercialDevice(request: ApiRequest): DeviceTokenClaims {
    const device = request.authenticatedDevice;
    if (!device || device.deviceId !== request.authenticatedSubject) throw errors.unauthenticated();
    if (!storeForPlatform(device.platform)) throw errors.notAvailable();
    return device;
  }

  function commercialPlan(
    request: ApiRequest,
    subscriptions: Pick<SubscriptionRepository, 'plan'>,
  ): Promise<Plan> {
    const device = commercialDevice(request);
    const store = storeForPlatform(device.platform);
    if (!store) throw errors.notAvailable();
    return subscriptions.plan(device.deviceId, store);
  }

  function networkFingerprint(request: ApiRequest): string {
    if (!request.sourceIp) throw errors.unavailable();
    return requestFingerprint(`network:${request.sourceIp}`);
  }

  function callSettingsFingerprint(parsed: ReturnType<typeof parseChatRequest>): string {
    return requestFingerprint({
      conversationId: parsed.conversationId.toLowerCase(),
      partnerId: parsed.partnerId,
      learningLanguage: parsed.learningLanguage,
      voiceType: parsed.voiceType,
      conversationMode: parsed.conversationMode,
    });
  }

  async function handleCallControl(request: ApiRequest): Promise<ApiResponse | undefined> {
    const start = request.path === '/v1/calls' && request.method === 'POST';
    const cancel = /^\/v1\/calls\/([^/]+)\/turns\/([^/]+)\/cancel$/.exec(request.path);
    const end = /^\/v1\/calls\/([^/]+)\/end$/.exec(request.path);
    if (!start && !(request.method === 'POST' && (cancel || end))) return undefined;
    const subject = request.authenticatedSubject;
    if (!subject) throw errors.unauthenticated();
    const calls = commercial?.calls;
    const subscriptions = commercial?.subscriptions;
    const callPlan = commercial?.callPlan ?? (subscriptions
      ? () => commercialPlan(request, subscriptions)
      : undefined);
    const calibration = commercial?.callCost;
    if (!commercial || !calls || !callPlan || !operations || !calibration ||
        calibration.model !== dependencies.personaConfig.modelProfiles[CALL_MODEL_PROFILE]) throw errors.unavailable();
    if (await operations.isBlocked(subject)) throw errors.notAvailable();
    if (!request.sourceIp) throw errors.unavailable();
    const secret = dependencies.idempotencySecret;
    if (!secret || Buffer.byteLength(secret, 'utf8') < 32) throw errors.unavailable();
    if (start) {
      await consumeLimit(`network:${hmac(secret, `chat:${request.sourceIp}`)}`, 30, 60);
      await consumeLimit(`session:device:${subject}`, 5, 60);
    } else {
      await consumeLimit(`network:${hmac(secret, `call-control:${request.sourceIp}`)}`, 30, 60);
      await consumeLimit(`call-control:device:${subject}`, 20, 60);
    }
    const now = Math.floor(Date.now() / 1000);
    if (start) {
      if (await callPlan(subject) !== 'premium') throw errors.notAvailable();
      // 開始 payload に場面はないため、occupation の判定は通話制御側で行う。
      await guard(request, async () => ({ plan: 'premium', occupation: false }));
      const payload = operationPayload(request);
      if (!isUuid(payload.callId) || !Object.keys(payload).every((key) =>
        ['callId', 'conversationId', 'partnerId', 'learningLanguage', 'voiceType', 'conversationMode'].includes(key))) {
        throw errors.validation();
      }
      const parsed = parseChatRequest({
        requestId: payload.callId, conversationId: payload.conversationId, partnerId: payload.partnerId,
        learningLanguage: payload.learningLanguage, voiceType: payload.voiceType, conversationMode: payload.conversationMode,
        message: { id: payload.callId, text: 'validation' }, history: [],
      });
      const callId = payload.callId.toLowerCase();
      const expiresAt = await calls.start(subject, callId, callSettingsFingerprint(parsed), now);
      return jsonResponse(201, { callId, expiresAt });
    }
    const callId = (cancel ?? end)?.[1];
    if (!isUuid(callId)) throw errors.validation();
    if (cancel) {
      const requestId = cancel[2];
      if (!isUuid(requestId)) throw errors.validation();
      await calls.cancel(subject, callId.toLowerCase(), requestId.toLowerCase(), now);
    } else {
      await calls.end(subject, callId.toLowerCase());
    }
    return { statusCode: 204, headers: successHeaders('application/json; charset=utf-8'), body: '' };
  }

  async function handleFeedbackGeneration(
    request: ApiRequest,
  ): Promise<ApiResponse | undefined> {
    const feedback = commercial?.feedback;
    const subscriptions = commercial?.subscriptions;
    const conversationFeedback = request.path === '/v1/feedback/generate';
    const dailyFeedback =
      /^\/v1\/feedback\/daily\/(chat|call)$/.exec(request.path);
    const localFeedback = localMode && !!dependencies.localValidationFeedbackSubject &&
      (conversationFeedback || dailyFeedback?.[1] === 'chat' ||
        (dailyFeedback?.[1] === 'call' && !!dependencies.localValidationCallSubject));
    if (
      request.method !== 'POST' ||
      (!localFeedback && (!commercial || !feedback || !subscriptions)) ||
      (!conversationFeedback && !dailyFeedback)
    ) {
      return undefined;
    }

    const subject = request.authenticatedSubject;
    if (!subject) throw errors.unauthenticated();
    if (await operations?.isBlocked(subject)) throw errors.notAvailable();
    const payload = operationPayload(request, MAX_BODY_BYTES);
    const daily = dailyFeedback !== null;
    const requiredKeys = daily
      ? ['date', 'confirmation', 'language', 'mode', 'messages']
      : ['confirmation', 'language', 'mode', 'messages'];
    if (
      Object.keys(payload).length !== requiredKeys.length ||
      requiredKeys.some((key) => !(key in payload)) ||
      payload.confirmation !==
        (dailyFeedback?.[1] === 'call'
          ? 'CALL_FEEDBACK'
          : daily
            ? 'GENERATE_DAILY_FEEDBACK'
            : 'GENERATE_FEEDBACK') ||
      (daily &&
        (typeof payload.date !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(payload.date) ||
          !isFeedbackDate(payload.date))) ||
      !['ja', 'en', 'zh-Hans', 'ko'].includes(String(payload.language)) ||
      (payload.mode !== 'daily' && payload.mode !== 'business') ||
      !Array.isArray(payload.messages) ||
      !payload.messages.every((message) => typeof message === 'string')
    ) {
      throw errors.validation();
    }

    const messages = (payload.messages as string[])
      .map((message) => message.trim())
      .filter(Boolean);
    if (
      messages.length < 3 ||
      messages.length > 120 ||
      messages.some((message) => Array.from(message).length > 4_000) ||
      Array.from(messages.join('')).length > 12_000 ||
      Array.from(messages.join('')).filter((character) =>
        /[\p{L}\p{N}]/u.test(character),
      ).length < 30
    ) {
      throw errors.conflict('INSUFFICIENT_MATERIAL');
    }

    let dailyLimit: number;
    if (localFeedback) {
      if (subject !== dependencies.localValidationFeedbackSubject) throw errors.notAvailable();
      if (dailyFeedback?.[1] === 'call' &&
          subject !== dependencies.localValidationCallSubject) throw errors.notAvailable();
      dailyLimit = 10;
    } else {
      if (!subscriptions || !feedback) throw errors.notAvailable();
      const plan = await commercialPlan(request, subscriptions);
      if (plan === 'free' || (dailyFeedback?.[1] === 'call' && plan !== 'premium')) {
        throw errors.notAvailable();
      }
      await guard(request, async () => ({ plan, occupation: false }));
      dailyLimit = feedback.dailyLimit;
    }

    const owner = `device:${subject}`;
    await consumeLimit(`feedback:${owner}`, 10, 60);
    const lock = randomBytes(16).toString('hex');
    const locked = await dependencies.repository.claimActiveGeneration(
      owner,
      lock,
      Math.floor(Date.now() / 1_000) + 90,
    );
    if (!locked) throw errors.conflict('GENERATION_IN_PROGRESS');
    try {
      const result = await generateDailyFeedback(
        messages,
        payload.language as LearningLanguage,
        payload.mode as ConversationMode,
        dailyFeedback?.[1] === 'chat'
          ? dailyFeedbackInstructions
          : feedbackInstructions,
        owner,
        dailyLimit,
        localFeedback,
      );
      return jsonResponse(200, {
        feedback: { ...result, createdAt: Date.now() },
      });
    } finally {
      await dependencies.repository.releaseActiveGeneration(owner, lock);
    }
  }

  async function handleOccupationLearning(request: ApiRequest): Promise<ApiResponse | undefined> {
    const scenes = /^\/v1\/occupations\/([^/]+)\/scenes$/.exec(request.path);
    if (!scenes || request.method !== 'GET') return undefined;
    const subject = request.authenticatedSubject;
    const localValidationAllFeatures = localMode &&
      dependencies.localValidationAllFeatures === true &&
      subject !== undefined &&
      dependencies.localValidationCallSubject === subject;
    if (!commercial && !localValidationAllFeatures) return undefined;
    if (!subject) throw errors.unauthenticated();
    const config = dependencies.occupationConfig;
    if (!config) throw errors.unavailable();
    if (await operations?.isBlocked(subject)) throw errors.notAvailable();
    const code = scenes[1];
    const occupation = isOccupationCode(code) ? config.occupations.get(code) : undefined;
    if (!occupation) throw errors.notFound();
    return jsonResponse(200, {
      ...sceneCatalog(occupation),
      configVersion: config.configVersion,
    });
  }

    async function generateDailyFeedback(
      messages: readonly string[],
      language: LearningLanguage,
      mode: ConversationMode,
      instructions: string,
      owner: string,
      dailyLimit: number,
      localFeedback: boolean,
    ) {
      await consumeLimit(`feedback-daily:${owner}`, dailyLimit, 86_400);
      if (await dependencies.aiProvider.isFlagged(messages)) throw errors.safetyBlocked();
      const profile = mode === 'business' ? 'high' : 'low';
      const indexedMessages = messages.map((text, index) => ({ index, text }));
      const result = await dependencies.aiProvider.generate({
        model: dependencies.personaConfig.modelProfiles[profile],
        learningLanguage: language,
        ...(localFeedback ? { maxOutputTokens: 1536 } : {}),
        instructions: `${instructions}\nRequested learning language: ${
          feedbackLanguageNames[language]
        }.`,
        messages: [{
          role: 'user',
          content: JSON.stringify({ language, mode, messages: indexedMessages }),
        }],
      });
      if (await dependencies.aiProvider.isFlagged([result])) throw errors.safetyBlocked();
      const parsed = parseFeedback(result, messages.length);
      if (Object.values(parsed.scores).every((score) => score === null)) {
        throw errors.conflict('INSUFFICIENT_MATERIAL');
      }
      const subject = owner.slice('device:'.length);
      if (await operations?.isBlocked(subject)) throw errors.notAvailable();
      return parsed;
    }

    async function handleBilling(request: ApiRequest): Promise<ApiResponse | undefined> {
      const subscriptions = commercial?.subscriptions;
      const catalog = request.method === 'GET' && request.path === '/v1/billing/catalog';
      const entitlement = request.method === 'GET' && request.path === '/v1/billing/entitlement';
      if (!subscriptions && !(entitlement && commercial?.closedTestFreePlan &&
          commercial.freeChatCost && !commercial.validationUnlimitedChatSubject)) return undefined;
      const purchase = request.method === 'POST' && request.path === '/v1/billing/purchases';
      const intent = request.method === 'POST' && request.path === '/v1/billing/plan-change-intents';
      const awaiting = request.method === 'POST' && request.path === '/v1/billing/plan-change-intents/awaiting-store';
      if (!catalog && !entitlement && !purchase && !intent && !awaiting) return undefined;
      const subject = request.authenticatedSubject;
      if (!subject) throw errors.unauthenticated();
      const device = commercialDevice(request);
      if (await operations?.isBlocked(subject)) throw errors.notAvailable();
      await consumeLimit(`billing:device:${subject}`, 20, 60);
      if (!subscriptions) {
        // 課金未導入の検証スタック限定。購入や通話の権限は付与しない。
        if (device.platform !== 'android') throw errors.notAvailable();
        return jsonResponse(200, { plan: 'free' });
      }
      if (catalog) {
        const store = stores.find((item) => item === request.query?.store);
        if (!store) throw errors.validation();
        if (store !== storeForPlatform(device.platform)) throw errors.notAvailable();
        const products = subscriptions.billing.catalog(store);
        if (!products) throw errors.notAvailable();
        const salesOpen = subscriptions.salesOpen
          ? await subscriptions.salesOpen()
          : false;
        if (salesOpen === undefined) throw errors.unavailable();
        // 商用 WebRTC の再生前検査と強制停止を検証するまでは、復元用の識別子だけを返す。
        return jsonResponse(200, {
          salesOpen,
          accountBinding: subscriptions.billing.accountBinding(subject),
          ...(salesOpen ? { products } : {}),
        });
      }
      if (purchase) {
        if (!subscriptions.salesOpen) throw errors.unavailable();
        await registerStorePurchase({
          register: subscriptions.register.bind(subscriptions),
          salesOpen: subscriptions.salesOpen.bind(subscriptions),
        }, device, operationPayload(request, 8_192));
        return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
      }
      if (intent) {
        if (!subscriptions.issuePlanChangeIntent) throw errors.unavailable();
        return jsonResponse(200, await issuePlanChangeIntent({
          issuePlanChangeIntent: subscriptions.issuePlanChangeIntent.bind(subscriptions),
        }, device, operationPayload(request), header(request.headers, 'Idempotency-Key')));
      }
      if (awaiting) {
        if (!subscriptions.markPlanChangeAwaitingStore) throw errors.unavailable();
        await markPlanChangeAwaitingStore({
          markPlanChangeAwaitingStore: subscriptions.markPlanChangeAwaitingStore.bind(subscriptions),
        }, device, operationPayload(request));
        return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
      }
      if (!subscriptions.entitlementForPlatform) throw errors.unavailable();
      return jsonResponse(200, await getBillingEntitlement({
        entitlementForPlatform: subscriptions.entitlementForPlatform.bind(subscriptions),
      }, device));
    }

    async function handleStoreNotification(request: ApiRequest): Promise<ApiResponse | undefined> {
      const apple = request.method === 'POST' && request.path === '/v1/billing/notifications/apple';
      const google = request.method === 'POST' && request.path === '/v1/billing/notifications/google';
      if (!apple && !google) return undefined;
      let stage: 'verification' | 'processing' = 'verification';
      try {
        const subscriptions = commercial?.subscriptions;
        if (!subscriptions || !commercial?.storeNotifications) throw errors.unavailable();
        const payload = operationPayload(request, 64 * 1024);
        let notification: VerifiedStoreNotification;
        if (apple) {
          if (Object.keys(payload).length !== 1 || typeof payload.signedPayload !== 'string' ||
              payload.signedPayload.length === 0) throw errors.validation();
          notification = await subscriptions.billing.verifyAppleNotification(payload.signedPayload);
        } else {
          notification = await subscriptions.billing.verifyGoogleNotification(
            header(request.headers, 'Authorization'),
            payload,
          );
        }
        stage = 'processing';
        await commercial.storeNotifications.enqueue(notification);
        return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
      } catch (error) {
        dependencies.onStoreNotificationFailure?.({ store: apple ? 'apple' : 'google', stage });
        throw error;
      }
    }

    async function handleUserOperation(request: ApiRequest): Promise<ApiResponse | undefined> {
      if (!operations || request.method !== 'POST' || request.path !== '/v1/ai-reports') {
        return undefined;
      }
      const subject = request.authenticatedSubject;
      if (!subject) throw errors.unauthenticated();
      const payload = operationPayload(request);
      if (await operations.isBlocked(subject)) throw errors.notAvailable();
      if (Object.keys(payload).length !== 2 ||
          typeof payload.requestId !== 'string' ||
          !requestIdFromBody(request.body)) {
        throw errors.validation();
      }
      const reason = reportReason(payload.reason);
      await consumeLimit(`report:device:${subject}`, 5, 60);
      await operations.report(subject, payload.requestId, reason);
      return jsonResponse(202, { status: 'accepted' });
    }

  async function generateResponse(request: ApiRequest, callId?: string): Promise<ApiResponse> {
    const startedAt = callId && dependencies.onCallTiming ? performance.now() : undefined;
    if (Buffer.byteLength(request.body, 'utf8') > MAX_BODY_BYTES) {
      throw errors.tooLarge();
    }
    if (!hasContentType(request)) {
      throw errors.validation();
    }
    if (
      !header(request.headers, 'Accept')
        ?.toLowerCase()
        .includes('text/event-stream')
    ) {
      throw errors.validation();
    }
    if (!request.authenticatedSubject) throw errors.unauthenticated();
    if (commercial && await operations?.isBlocked(request.authenticatedSubject)) throw errors.notAvailable();
    const sessionId = `device:${request.authenticatedSubject}`;
    const initialRequest = parseChatRequest(parseJson(request.body));
    const parsed = callId ? { ...initialRequest, requestId: initialRequest.requestId.toLowerCase() } : initialRequest;
    const subject = request.authenticatedSubject;
    const localValidationAllFeatures = localMode &&
      dependencies.localValidationAllFeatures === true &&
      dependencies.localValidationCallSubject === subject;
    const calls = commercial?.calls;
    const subscriptions = commercial?.subscriptions;
    const callPlan = commercial?.callPlan ?? (subscriptions
      ? () => commercialPlan(request, subscriptions)
      : undefined);
    const callFingerprint = callId ? callSettingsFingerprint(parsed) : undefined;
    if (callId) {
      if (!isUuid(callId)) throw errors.validation();
      if (!commercial || !subject || !calls || !callPlan || !operations || !commercial.callCost ||
          commercial.callCost.model !== dependencies.personaConfig.modelProfiles[CALL_MODEL_PROFILE]) throw errors.unavailable();
    }
    if (!callId && !commercial?.subscriptions && !localValidationAllFeatures &&
        !isAvailableOnFreePlan(parsed)) throw errors.notAvailable();
    if (parsed.scenario && ((!commercial && !localValidationAllFeatures) || callId)) throw errors.notAvailable();
    const scenarioConfig = parsed.scenario ? dependencies.occupationConfig : undefined;
    if (parsed.scenario && !scenarioConfig) throw errors.unavailable();
    const scenarioTarget = parsed.scenario && scenarioConfig
      ? findScene(scenarioConfig, parsed.scenario)
      : undefined;
    if (parsed.scenario && !scenarioTarget) throw errors.validation();
    if (!request.sourceIp) throw errors.unavailable();

    const rateSecret = localMode
      ? 'local-development-only-fingerprint-key'
      : dependencies.idempotencySecret;
    if (!rateSecret || Buffer.byteLength(rateSecret, 'utf8') < 32) {
      throw errors.unavailable();
    }
    const networkKey = hmac(rateSecret, `chat:${request.sourceIp}`);
    await consumeLimit(`network:${networkKey}`, 30, 60);
    if (callId) {
      // 通話は数秒ごとに発話が往復するため、チャットとは別枠で上限を設ける（費用は通話予算で別途制限する）。
      await consumeLimit(`call-turn:device:${subject}`, 15, 60);
    } else {
      await consumeLimit(`session:${sessionId}`, 5, 60);
    }
    await consumeLimit(`burst:${sessionId}`, 2, 10);
    if (callId && subject && calls && callFingerprint &&
        !await calls.isActive(subject, callId, callFingerprint, Math.floor(Date.now() / 1000), parsed.requestId)) {
      throw errors.notFound();
    }

    const now = Math.floor(Date.now() / 1_000);
    const lockClaimed = await dependencies.repository.claimActiveGeneration(
      sessionId,
      parsed.requestId,
      now + (commercial ? 90 : 70),
    );
    if (!lockClaimed) {
      throw errors.conflict('GENERATION_IN_PROGRESS');
    }

    let requestClaimed = false;
    let completedTiming: {
      beforeModerationMs: number;
      inputModerationMs: number;
      generationMs: number;
      outputModerationMs: number;
      outputModerationEnd: number;
    } | undefined;
    try {
      const claim = await dependencies.repository.claimRequest({
        sessionId,
        requestId: parsed.requestId,
        fingerprint: requestFingerprint(parsed),
        expiresAt: now + REQUEST_RECORD_TTL_SECONDS,
      });
      if (claim.result !== 'claimed') {
        const code =
          claim.result === 'processed'
            ? 'REQUEST_ALREADY_PROCESSED'
            : claim.result === 'conflict'
              ? 'IDEMPOTENCY_CONFLICT'
              : 'GENERATION_IN_PROGRESS';
        throw errors.conflict(code);
      }
      requestClaimed = true;

      const callGenerationPlan =
        callId && subject && callPlan ? await callPlan(subject) : undefined;
      const entitlementPlan = commercial
        ? callId
          ? callGenerationPlan
          : request.authenticatedSubject && subscriptions
            ? await commercialPlan(request, subscriptions)
            : 'free'
        : undefined;
      if (commercial && !entitlementPlan) throw errors.unavailable();
      if (commercial && entitlementPlan) {
        const plan = entitlementPlan;
        await guard(request, async () => ({ plan, occupation: !!scenarioTarget }));
      }
      if (
        commercial &&
        !callId &&
        entitlementPlan !== 'premium' &&
        parsed.voiceType === 'female'
      ) {
        throw errors.notAvailable();
      }
      if (scenarioTarget && entitlementPlan === 'free') throw errors.notAvailable();
      const scenarioPrompt = scenarioTarget && scenarioConfig
        ? scenarioInstructions(
            scenarioConfig,
            scenarioTarget.occupation,
            scenarioTarget.scene,
            parsed.learningLanguage,
            reviewTargets(
              scenarioTarget.occupation,
              scenarioTarget.scene,
              new Set(parsed.reviewVocabularyIds ?? []),
              new Set(),
            ),
          )
        : undefined;
      const providerMessages = historyForProvider(parsed);
      const conversation = callId
        ? resolveCallConversation(dependencies.personaConfig, parsed)
        : resolveConversation(
            dependencies.personaConfig,
            parsed,
            entitlementPlan === undefined
              ? undefined
              : entitlementPlan === 'free'
                ? 'low'
                : 'high',
            scenarioPrompt,
          );
      if (commercial) {
        const plan = entitlementPlan;
        if (!plan) throw errors.unavailable();
        if (callId && subject && calls) {
          if (plan !== 'premium') throw errors.notAvailable();
          const amount = estimateChatMicroyen(commercial.callCost, conversation.model, conversation.instructions, providerMessages);
          const date = new Date(Date.now());
          const month = date.toISOString().slice(0, 7);
          const reset = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
          // 課金未設定の検証環境に限り、検証用ユーザーの通話は月間上限を設けない（使用量の記録は継続する）。
          const limit = !subscriptions && subject === commercial.validationUnlimitedChatSubject
            ? Number.MAX_SAFE_INTEGER
            : PREMIUM_CALL_MONTHLY_COST_LIMIT_MICROYEN;
          const reserved = await calls.reserve(subject, callId, parsed.requestId, month, amount, limit, reset, Math.floor(Date.now() / 1000));
          if (!reserved) throw errors.callBudgetExceeded(Math.max(1, reset - Math.floor(Date.now() / 1000)));
        } else if (plan === 'free') {
          if (!isAvailableOnFreePlan(parsed)) throw errors.notAvailable();
          const amount = estimateChatMicroyen(
            commercial.freeChatCost, conversation.model, conversation.instructions, providerMessages,
          );
          if (!subject || subject !== commercial.validationUnlimitedChatSubject) {
            const date = new Date(Date.now());
            const month = date.toISOString().slice(0, 7);
            const reset = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
            const reserved = await dependencies.repository.reserveFreeChatCost(sessionId, parsed.requestId, month, amount, reset);
            if (!reserved) throw errors.freeChatBudgetExceeded(Math.max(1, reset - Math.floor(Date.now() / 1000)));
          }
        }
      }
      const beforeModeration = startedAt === undefined ? undefined : performance.now();
      const flagged = await dependencies.aiProvider.isFlagged(
        providerMessages.map((message) => message.content),
      );
      if (flagged) throw errors.safetyBlocked();

      const inputModerationEnd = beforeModeration === undefined ? undefined : performance.now();
      const responseText = await dependencies.aiProvider.generate({
        ...conversation,
        learningLanguage: parsed.learningLanguage,
        messages: providerMessages,
        ...(callId && dependencies.validationCallLowReasoning &&
          subject && subject === commercial?.validationUnlimitedChatSubject
          ? { reasoningEffort: 'low' as const }
          : {}),
      });
      const generationEnd = inputModerationEnd === undefined ? undefined : performance.now();
      if (await dependencies.aiProvider.isFlagged([responseText])) {
        throw errors.safetyBlocked();
      }
      const outputModerationEnd = generationEnd === undefined ? undefined : performance.now();
      if (request.authenticatedSubject &&
          await operations?.isBlocked(request.authenticatedSubject)) throw errors.notAvailable();
      if (callId && subject && calls && callPlan && callFingerprint) {
        const [plan, active] = await Promise.all([
          callPlan(subject),
          calls.isActive(subject, callId, callFingerprint, Math.floor(Date.now() / 1000), parsed.requestId),
        ]);
        if (plan !== 'premium' || !active) throw errors.notAvailable();
      }
      await dependencies.repository.completeRequest(
        sessionId,
        parsed.requestId,
      );
      if (callId && subject && calls && callFingerprint &&
          !await calls.isActive(subject, callId, callFingerprint, Math.floor(Date.now() / 1000), parsed.requestId)) {
        throw errors.notAvailable();
      }
      if (startedAt !== undefined && beforeModeration !== undefined &&
          inputModerationEnd !== undefined && generationEnd !== undefined &&
          outputModerationEnd !== undefined) {
        completedTiming = {
          beforeModerationMs: Math.round(beforeModeration - startedAt),
          inputModerationMs: Math.round(inputModerationEnd - beforeModeration),
          generationMs: Math.round(generationEnd - inputModerationEnd),
          outputModerationMs: Math.round(outputModerationEnd - generationEnd),
          outputModerationEnd,
        };
      }
      return {
        statusCode: 200,
        headers: successHeaders('text/event-stream; charset=utf-8'),
        body: responseStream(parsed.requestId, responseText),
      };
    } catch (error) {
      if (requestClaimed) {
        try {
          await dependencies.repository.completeRequest(
            sessionId,
            parsed.requestId,
          );
        } catch {
          throw errors.unavailable();
        }
      }
      throw error;
    } finally {
      await dependencies.repository.releaseActiveGeneration(
        sessionId,
        parsed.requestId,
      );
      if (completedTiming) {
        const { outputModerationEnd, ...timing } = completedTiming;
        dependencies.onCallTiming?.({
          ...timing,
          afterModerationMs: Math.round(performance.now() - outputModerationEnd),
        });
      }
    }
  }

  async function validationCallAccess(request: ApiRequest): Promise<ApiResponse> {
    if (localMode && dependencies.localValidationCallSubject) {
      if (!request.authenticatedSubject) throw errors.unauthenticated();
      if (request.authenticatedSubject !== dependencies.localValidationCallSubject) {
        return { statusCode: 403, headers: { 'cache-control': 'no-store' }, body: '' };
      }
      return jsonResponse(200, { allowed: true });
    }
    const allowedSubject = commercial?.validationUnlimitedChatSubject;
    if (!commercial || !allowedSubject || commercial.subscriptions || !commercial.callPlan) {
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
    }
    const subject = request.authenticatedSubject;
    if (!subject) throw errors.unauthenticated();
    if (subject !== allowedSubject) return { statusCode: 403, headers: {}, body: '' };
    if (!commercial.calls || !operations ||
        commercial.callCost?.model !== dependencies.personaConfig.modelProfiles[CALL_MODEL_PROFILE] ||
        await operations.isBlocked(subject) ||
        await commercial.callPlan(subject) !== 'premium') {
      throw errors.unavailable();
    }
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify({ allowed: true }),
    };
  }

  async function handle(request: ApiRequest): Promise<ApiResponse> {
    const requestId =
      request.path === '/v1/chat/responses' || /^\/v1\/calls\/[^/]+\/turns$/.test(request.path)
        ? requestIdFromBody(request.body)
        : undefined;
    try {
      const deviceRoute = request.path.startsWith('/v1/device/')
        ? await deviceApi.handle({
          method: request.method,
          path: request.path,
          body: request.body,
          networkKey: networkFingerprint(request),
        })
        : undefined;
      if (deviceRoute) return jsonResponse(deviceRoute.statusCode, deviceRoute.body);
      if (request.method === 'GET' && request.path === '/health') {
        return jsonResponse(200, { status: 'ok' });
      }
      const storeNotification = await handleStoreNotification(request);
      if (storeNotification) return storeNotification;
      if (request.method === 'OPTIONS' && request.path === '/v1/public/contact' &&
          dependencies.contactApi) {
        const contact = await dependencies.contactApi({
          method: request.method,
          path: request.path,
          body: '',
          origin: header(request.headers, 'Origin'),
          preflightMethod: header(request.headers, 'Access-Control-Request-Method'),
          preflightHeaders: header(request.headers, 'Access-Control-Request-Headers'),
        });
        if (contact) return contact;
        throw errors.unavailable();
      }
      if (request.method === 'POST' && request.path === '/v1/public/contact' && dependencies.contactApi) {
        if (!hasContentType(request)) throw errors.validation();
        const network = networkFingerprint(request);
        await consumeLimit(`contact-hour:${network}`, 3, 3_600);
        await consumeLimit(`contact-day:${network}`, 10, 86_400);
        const contact = await dependencies.contactApi({
          method: request.method,
          path: request.path,
          body: request.body,
          idempotencyKey: header(request.headers, 'Idempotency-Key'),
          origin: header(request.headers, 'Origin'),
        });
        if (contact) return contact;
        throw errors.unavailable();
      }
      const device = deviceApi.authenticateDevice(header(request.headers, 'Authorization'));
      // 呼び出し元の認証情報を信用せず、検証済みトークンの値で置き換える。
      request = {
        ...request,
        authenticatedSubject: device?.deviceId,
        authenticatedDevice: device,
      };
      if (request.method === 'POST' && dependencies.contactApi &&
          (request.path === '/v1/privacy-request-codes' ||
           request.path === '/v1/privacy-request-confirmations')) {
        if (!device) throw errors.unauthenticated();
        if (!hasContentType(request)) throw errors.validation();
        await consumeLimit(`privacy-request:device:${device.deviceId}`, 20, 60);
        const contact = await dependencies.contactApi({
          method: request.method,
          path: request.path,
          body: request.body,
          idempotencyKey: header(request.headers, 'Idempotency-Key'),
          authenticatedDeviceId: device.deviceId,
        });
        if (contact) return contact;
        throw errors.unavailable();
      }
      const issuePermit = request.method === 'POST' && request.path === '/v1/calls/start-permits';
      const checkAccess = request.method === 'GET' && request.path === '/v1/calls/access';
      const recovery = /^\/v1\/calls\/([^/]+)\/(status|stop)$/.exec(request.path);
      if (checkAccess || issuePermit || (recovery && request.method === (recovery[2] === 'status' ? 'GET' : 'POST'))) {
        if (!device) throw errors.unauthenticated();
        if (!commercial?.qwenCalls || device.platform === 'local') throw errors.notAvailable();
        if (request.method === 'POST' && Object.keys(operationPayload(request)).length) throw errors.validation();
        const subject = { deviceId: device.deviceId, platform: device.platform } as const;
        const { issuer, calls } = commercial.qwenCalls;
        // 停止中・権限喪失後も、自端末の状態照会と停止は受け付ける。
        if (recovery) {
          if (!isUuid(recovery[1])) throw errors.validation();
          await consumeLimit(`call-recovery:${device.deviceId}`, 60, 60);
          return jsonResponse(200, {
            status: await calls.recoveryStatus(subject, recovery[1]!, recovery[2] === 'stop'),
          });
        }
        if (device.platform !== 'android') throw errors.notAvailable();
        await consumeLimit(`${checkAccess ? 'call-access' : 'call-permit'}:${device.deviceId}`, 10, 60);
        if (!operations || await operations.isBlocked(device.deviceId)) throw errors.notAvailable();
        try {
          if (checkAccess) {
            await calls.checkAccess(subject);
            return jsonResponse(200, { allowed: true });
          }
          const issued = issuer.issue(subject);
          await calls.registerPermit(subject, issued.callId, issued.permit);
          return jsonResponse(200, {
            callId: issued.callId, startPermit: issued.permit, expiresAtMs: issued.expiresAtMs,
          });
        } catch (error) {
          if (error instanceof CostGuardError && error.code === 'FEATURE_PAUSED') {
            throw new ApiError(503, 'FEATURE_PAUSED', '通話を一時停止しています。');
          }
          if (error instanceof CostGuardError && error.code === 'FEATURE_NOT_AVAILABLE') throw errors.notAvailable();
          throw errors.unavailable();
        }
      }
      const occupationLearning = await handleOccupationLearning(request);
      if (occupationLearning) return occupationLearning;
      const billing = await handleBilling(request);
      if (billing) return billing;
      const feedback = await handleFeedbackGeneration(request);
      if (feedback) return feedback;
      const operation = await handleUserOperation(request);
      if (operation) return operation;
      const callControl = await handleCallControl(request);
      if (callControl) return callControl;
      if (request.method === 'GET' && request.path === '/v1/validation/call-access') {
        return await validationCallAccess(request);
      }
      if (request.method === 'GET' && request.path === '/v1/validation/chat-feedback-access' &&
          localMode && dependencies.localValidationFeedbackSubject) {
        if (!request.authenticatedSubject) throw errors.unauthenticated();
        if (request.authenticatedSubject !== dependencies.localValidationFeedbackSubject) {
          return { statusCode: 403, headers: { 'cache-control': 'no-store' }, body: '' };
        }
        return jsonResponse(200, { allowed: true });
      }
      if (
        request.method === 'POST' &&
        request.path === '/v1/chat/responses'
      ) {
        return await generateResponse(request);
      }
      const callTurn = /^\/v1\/calls\/([^/]+)\/turns$/.exec(request.path);
      if (request.method === 'POST' && callTurn) {
        const callId = callTurn[1];
        if (!isUuid(callId)) throw errors.validation();
        return await generateResponse(request, callId.toLowerCase());
      }
      return jsonResponse(404, {
        error: { code: 'NOT_FOUND', message: 'Not found.' },
      });
    } catch (error) {
      const withContactCors = (response: ApiResponse): ApiResponse => {
        const origin = header(request.headers, 'Origin');
        if (request.method !== 'POST' || request.path !== '/v1/public/contact' ||
            !dependencies.contactApi || !dependencies.contactWebsiteOrigin ||
            origin !== dependencies.contactWebsiteOrigin) return response;
        return {
          ...response,
          headers: { ...response.headers, 'access-control-allow-origin': origin, vary: 'Origin' },
        };
      };
      if (error instanceof ApiError) return withContactCors(failureResponse(error, requestId));
      console.error(
        JSON.stringify({
          event: 'chat_api_failure',
          failureType:
            error instanceof Error && /^[A-Za-z]+Error$/.test(error.name)
              ? error.name
              : 'UnknownError',
          correlationId: randomBytes(8).toString('hex'),
        }),
      );
      return withContactCors(failureResponse(errors.unavailable(), requestId));
    }
  }

  /** 通話 WebSocket 接続時に、匿名端末の短期アクセストークンを検証する。 */
  async function authorizeCallSession(token: string): Promise<string> {
    const deviceId = deviceApi.authenticate(`Bearer ${token}`);
    if (!deviceId) throw errors.unauthenticated();
    if (commercial) throw errors.unavailable();
    return deviceId;
  }

  return {
    handle,
    authorizeCallSession,
    moderate: (texts: readonly string[]) =>
      dependencies.aiProvider.isFlagged(texts),
  };
}
