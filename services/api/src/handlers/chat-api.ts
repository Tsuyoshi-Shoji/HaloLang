import { createHmac, randomBytes } from 'node:crypto';
import { ApiError, errors } from '../domain/api-error.js';
import { estimateChatMicroyen, type ChatCostCalibration } from '../domain/chat-cost.js';
import {
  dailyFeedbackInstructions,
  feedbackAxes,
  feedbackHints,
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
  ChatConversationRepository,
  ChatFeedbackRepository,
  ChatHistoryRepository,
  ChatRepository,
  DailyFeedbackRecord,
  SavedMessage,
} from '../repositories/chat-repository.js';
import type {
  ConversationMode,
  LearningLanguage,
} from '../domain/chat-request.js';
import type { ReportReason, UserOperationsRepository } from '../repositories/user-operations-repository.js';
import type { SubscriptionRepository } from '../repositories/subscription-repository.js';
import type { CallRepository } from '../repositories/call-repository.js';
import { stores, validPurchaseReference, type Plan } from '../integrations/store-billing.js';
import type { AiProvider } from '../integrations/openai-client.js';
import { createDeviceApi, type DeviceAuthDependencies } from './device-api.js';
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
  usedVocabulary,
  type OccupationConfig,
} from '../integrations/occupation-config.js';
import type { LearningRecordRepository } from '../repositories/learning-record-repository.js';

const REQUEST_RECORD_TTL_SECONDS = 24 * 60 * 60;
const MAX_BODY_BYTES = 64 * 1024;
// 930分/月 × 0.8円/分。通話原価の採用基準と合わせて更新する。
const PREMIUM_CALL_MONTHLY_COST_LIMIT_MICROYEN = 744_000_000;
const textEncoder = new TextEncoder();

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
  readonly validationCallLowReasoning?: boolean;
  readonly onCallTiming?: (timing: {
    readonly beforeModerationMs: number;
    readonly inputModerationMs: number;
    readonly generationMs: number;
    readonly outputModerationMs: number;
    readonly afterModerationMs: number;
  }) => void;
  readonly commercial?: {
    readonly freeChatCost?: ChatCostCalibration;
    readonly validationUnlimitedChatSubject?: string;
    readonly callCost?: ChatCostCalibration;
    readonly calls?: CallRepository;
    readonly conversations: ChatConversationRepository;
    /** 段階2で端末保存化するまで、日次フィードバックの材料取得にだけ使う。 */
    readonly history?: ChatHistoryRepository;
    readonly userOperations?: UserOperationsRepository;
    readonly subscriptions?: Pick<SubscriptionRepository, 'plan' | 'register' | 'billing'>;
    readonly callPlan?: (subject: string) => Promise<Plan>;
    readonly feedback?: { readonly repository: ChatFeedbackRepository; readonly dailyLimit: number };
    readonly learningRecords?: LearningRecordRepository;
  };
}

function recentHistory(history: readonly SavedMessage[]): readonly SavedMessage[] {
  const recent: SavedMessage[] = [];
  let remaining = 12_000;
  for (const message of history.slice(-20).reverse()) {
    remaining -= Array.from(message.text).length;
    if (remaining < 0) break;
    recent.push(message);
  }
  return recent.reverse();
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
      ? (user: string) => subscriptions.plan(user)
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

  // 学習記録の更新失敗で会話応答やフィードバックを失敗させない。ログには本文や識別子を含めない。
  async function recordLearning(
    owner: string,
    learningLanguage: LearningLanguage,
    occupation: string,
    update: Parameters<LearningRecordRepository['record']>[3],
  ): Promise<void> {
    const repository = commercial?.learningRecords;
    if (!repository) return;
    try {
      await repository.record(owner, learningLanguage, occupation, update);
    } catch (error) {
      console.error(JSON.stringify({
        event: 'learning_record_update_failure',
        failureType: error instanceof Error && /^[A-Za-z]+Error$/.test(error.name)
          ? error.name
          : 'UnknownError',
      }));
    }
  }

  async function handleOccupationLearning(request: ApiRequest): Promise<ApiResponse | undefined> {
    const scenes = /^\/v1\/occupations\/([^/]+)\/scenes$/.exec(request.path);
    const records = /^\/v1\/learning-records(?:\/([^/]+)\/([^/]+))?$/.exec(request.path);
    if (!commercial || (!scenes && !records)) return undefined;
    if (scenes && request.method !== 'GET') return undefined;
    if (records && !(request.method === 'DELETE' || (request.method === 'GET' && !records[1]))) {
      return undefined;
    }
    const subject = request.authenticatedSubject;
    if (!subject) throw errors.unauthenticated();
    const config = dependencies.occupationConfig;
    if (!config) throw errors.unavailable();
    if (await operations?.isBlocked(subject)) throw errors.notAvailable();
    const owner = `device:${subject}`;
    if (scenes) {
      const code = scenes[1];
      const occupation = isOccupationCode(code) ? config.occupations.get(code) : undefined;
      if (!occupation) throw errors.notFound();
      return jsonResponse(200, { ...sceneCatalog(occupation), configVersion: config.configVersion });
    }
    const repository = commercial.learningRecords;
    if (!repository) throw errors.unavailable();
    if (request.method === 'GET') {
      const items = (await repository.list(owner))
        .flatMap((item) => {
          if (!isOccupationCode(item.occupation)) return [];
          const occupation = config.occupations.get(item.occupation);
          if (!occupation) return [];
          const sceneIds = new Set(occupation.scenes.map(({ sceneId }) => sceneId));
          const vocabularyIds = new Set(occupation.scenes.flatMap(({ vocabulary }) => vocabulary.map(({ id }) => id)));
          return [{
            ...item,
            practicedSceneIds: item.practicedSceneIds.filter((id) => sceneIds.has(id)),
            usedVocabularyIds: item.usedVocabularyIds.filter((id) => vocabularyIds.has(id)),
            presentedVocabularyIds: item.presentedVocabularyIds.filter((id) => vocabularyIds.has(id)),
          }];
        })
        .sort((left, right) => right.lastUsedAt - left.lastUsedAt);
      return jsonResponse(200, { records: items });
    }
    await consumeLimit(`learning-record-delete:${owner}`, 10, 60);
    const [, language, occupation] = records ?? [];
    if (language !== undefined || occupation !== undefined) {
      if (!['ja', 'en', 'zh-Hans', 'ko'].includes(language ?? '') ||
          !isOccupationCode(occupation ?? '')) throw errors.validation();
      await repository.remove(owner, language as LearningLanguage, occupation);
    } else {
      await repository.remove(owner);
    }
    return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
  }

    async function handleFeedback(request: ApiRequest): Promise<ApiResponse | undefined> {
      const feedback = commercial?.feedback;
      const subscriptions = commercial?.subscriptions;
      const match = /^\/v1\/feedback\/([^/]+)$/.exec(request.path);
      if (!commercial || !feedback || !subscriptions || !match ||
          !['GET', 'POST', 'DELETE'].includes(request.method)) return undefined;
      const subject = request.authenticatedSubject;
      if (!subject) throw errors.unauthenticated();
      if (await operations?.isBlocked(subject)) throw errors.notAvailable();
      const id = match[1];
      if (!isUuid(id)) throw errors.validation();
      const owner = `device:${subject}`;
      if (request.method === 'GET') {
        const saved = await commercial.conversations.load(owner, id);
        if (!saved) throw errors.notFound();
        return jsonResponse(200, { feedback: saved.feedback ?? null });
      }

      await consumeLimit(`feedback:${owner}`, 10, 60);
      const lock = randomBytes(16).toString('hex');
      const locked = await dependencies.repository.claimActiveGeneration(
        owner, lock, Math.floor(Date.now() / 1000) + 90,
      );
      if (!locked) throw errors.conflict('GENERATION_IN_PROGRESS');
      try {
        const saved = await commercial.conversations.load(owner, id);
        if (!saved) throw errors.notFound();
        if (request.method === 'DELETE') {
          await feedback.repository.updateFeedback(owner, id, saved.revision);
          return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
        }
        const payload = operationPayload(request);
        if (Object.keys(payload).length !== 1 || payload.confirmation !== 'GENERATE_FEEDBACK') {
          throw errors.validation();
        }
        if ((await subscriptions.plan(subject)) === 'free') throw errors.notAvailable();
        if (saved.feedback) return jsonResponse(200, { feedback: saved.feedback });
        const messages = saved.history
          .filter((message) => message.role === 'user')
          .map(({ text }) => text.trim())
          .filter(Boolean);
        if (messages.length < 2 || Array.from(messages.join('')).length < 20) {
          throw errors.conflict('INSUFFICIENT_MATERIAL');
        }
        const persona = dependencies.personaConfig.personas[saved.partnerId];
        if (!persona) throw errors.unavailable();
        const profile = saved.conversationMode === 'business' ? 'high' : 'low';
        await consumeLimit(`feedback-daily:${owner}`, feedback.dailyLimit, 86_400);
        if (await dependencies.aiProvider.isFlagged(messages)) throw errors.safetyBlocked();
        const result = await dependencies.aiProvider.generate({
          model: dependencies.personaConfig.modelProfiles[profile],
          learningLanguage: persona.learningLanguage,
          instructions: feedbackInstructions,
          messages: [{ role: 'user', content: JSON.stringify(messages) }],
        });
        if (await dependencies.aiProvider.isFlagged([result])) throw errors.safetyBlocked();
        const parsed = parseFeedback(result);
        if (Object.values(parsed.scores).every((score) => score === null)) {
          throw errors.conflict('INSUFFICIENT_MATERIAL');
        }
        if (await operations?.isBlocked(subject)) throw errors.notAvailable();
        const item = { ...parsed, createdAt: Date.now() };
        await feedback.repository.updateFeedback(owner, id, saved.revision, item);
        if (saved.scenario && item.hints.length > 0) {
          await recordLearning(owner, persona.learningLanguage, saved.scenario.occupation, {
            hints: item.hints,
          });
        }
        return jsonResponse(200, { feedback: item });
      } finally {
        await dependencies.repository.releaseActiveGeneration(owner, lock);
      }
    }

    async function handleDailyFeedback(request: ApiRequest): Promise<ApiResponse | undefined> {
      const feedback = commercial?.feedback;
      const subscriptions = commercial?.subscriptions;
      if (!commercial || !feedback || !subscriptions) return undefined;
      const listRequest = request.method === 'GET' &&
        request.path === '/v1/feedback/daily';
      const chatRequest = request.method === 'POST' &&
        request.path === '/v1/feedback/daily/chat';
      const callRequest = request.method === 'POST' &&
        request.path === '/v1/feedback/daily/call';
      const deleteMatch = /^\/v1\/feedback\/daily\/(\d{4}-\d{2}-\d{2})\/(chat|call)$/.exec(request.path);
      if (!listRequest && !chatRequest && !callRequest &&
          !(request.method === 'DELETE' && deleteMatch)) return undefined;

      const subject = request.authenticatedSubject;
      if (!subject) throw errors.unauthenticated();
      if (await operations?.isBlocked(subject)) throw errors.notAvailable();
      const owner = `device:${subject}`;
      if (listRequest) {
        const month = request.query?.month;
        if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
          throw errors.validation();
        }
        const entries = await feedback.repository.listDaily(owner, month);
        return jsonResponse(200, {
          entries: entries.map(({ date, chat, call }) => ({
            date,
            ...(chat ? { chat } : {}),
            ...(call ? { call } : {}),
          })),
        });
      }

      if (deleteMatch) {
        const [, date, kind] = deleteMatch;
        if (!isFeedbackDate(date)) throw errors.validation();
        const lock = randomBytes(16).toString('hex');
        const locked = await dependencies.repository.claimActiveGeneration(
          owner, lock, Math.floor(Date.now() / 1_000) + 90,
        );
        if (!locked) throw errors.conflict('GENERATION_IN_PROGRESS');
        try {
          if (await operations?.isBlocked(subject)) throw errors.notAvailable();
          await feedback.repository.deleteDaily(owner, date, kind as 'chat' | 'call');
        } finally {
          await dependencies.repository.releaseActiveGeneration(owner, lock);
        }
        return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
      }

      const plan = await subscriptions.plan(subject);
      if (plan === 'free' || (callRequest && plan !== 'premium')) throw errors.notAvailable();
      await consumeLimit(`feedback:${owner}`, 10, 60);
      const lock = randomBytes(16).toString('hex');
      const locked = await dependencies.repository.claimActiveGeneration(
        owner, lock, Math.floor(Date.now() / 1_000) + 90,
      );
      if (!locked) throw errors.conflict('GENERATION_IN_PROGRESS');
      try {
        const payload = operationPayload(request, MAX_BODY_BYTES);
        const date = payload.date;
        if (typeof date !== 'string' || !isFeedbackDate(date)) {
          throw errors.validation();
        }
        const current = await feedback.repository.loadDaily(owner, date);
        if (chatRequest) {
          if (Object.keys(payload).length !== 4 ||
              payload.confirmation !== 'GENERATE_DAILY_FEEDBACK' ||
              !Number.isSafeInteger(payload.startAt) ||
              !Number.isSafeInteger(payload.endAt)) {
            throw errors.validation();
          }
          const startAt = payload.startAt as number;
          const endAt = payload.endAt as number;
          if (endAt - startAt < 20 * 60 * 60 * 1000 ||
              endAt - startAt > 28 * 60 * 60 * 1000) {
            throw errors.validation();
          }
          const history = commercial.history;
          if (!history) throw errors.unavailable();
          const samples: { language: LearningLanguage; mode: ConversationMode; text: string; sentAt: number }[] = [];
          let cursor: string | undefined;
          do {
            const page = await history.list(owner, cursor);
            for (const summary of page.conversations) {
              const conversation = await commercial.conversations.load(owner, summary.id);
              if (!conversation) continue;
              const persona = dependencies.personaConfig.personas[conversation.partnerId];
              if (!persona) throw errors.unavailable();
              for (const message of conversation.history) {
                if (message.role === 'user' &&
                    typeof message.sentAt === 'number' &&
                    message.sentAt >= startAt && message.sentAt < endAt) {
                  const text = message.text.trim();
                  if (text) {
                    samples.push({
                      language: persona.learningLanguage,
                      mode: conversation.conversationMode,
                      text,
                      sentAt: message.sentAt,
                    });
                  }
                }
              }
            }
            cursor = page.next;
          } while (cursor);
          samples.sort((left, right) => left.sentAt - right.sentAt);
          const boundedSamples = samples.slice(-120);
          if (boundedSamples.length < 2 ||
              Array.from(boundedSamples.map(({ text }) => text).join('')).length < 20) {
            throw errors.conflict('INSUFFICIENT_MATERIAL');
          }
          const firstSample = boundedSamples[0];
          if (!firstSample) throw errors.conflict('INSUFFICIENT_MATERIAL');
          const result = await generateDailyFeedback(
            boundedSamples.map(({ text }) => text),
            firstSample.language,
            boundedSamples.some(({ mode }) => mode === 'business') ? 'business' : 'daily',
            dailyFeedbackInstructions,
            boundedSamples.map(({ language, mode, text }) => ({ language, mode, text })),
            owner,
            feedback.dailyLimit,
          );
          const record: DailyFeedbackRecord = {
            date,
            ...(current?.call ? { call: current.call } : {}),
            ...(current?.callAggregate ? { callAggregate: current.callAggregate } : {}),
            chat: { ...result, createdAt: Date.now() },
          };
          await feedback.repository.saveDaily(owner, record);
          return jsonResponse(200, { feedback: record.chat });
        }

        if (callRequest) {
          if (Object.keys(payload).length !== 6 ||
              payload.confirmation !== 'CALL_FEEDBACK' ||
              typeof payload.sessionId !== 'string' ||
              !/^[A-Za-z0-9_-]{1,64}$/.test(payload.sessionId) ||
              !Array.isArray(payload.messages) ||
              !payload.messages.every((message) => typeof message === 'string') ||
              !['ja', 'en', 'zh-Hans', 'ko'].includes(String(payload.language)) ||
              (payload.mode !== 'daily' && payload.mode !== 'business')) {
            throw errors.validation();
          }
          const messages = (payload.messages as string[])
            .map((message) => message.trim())
            .filter(Boolean);
          if (messages.length < 2 ||
              Array.from(messages.join('')).length < 20 ||
              messages.length > 120 ||
              messages.some((message) => Array.from(message).length > 4_000) ||
              Array.from(messages.join('')).length > 12_000) {
            throw errors.conflict('INSUFFICIENT_MATERIAL');
          }
          const previous = current?.callAggregate;
          if (previous?.sessionIds.includes(payload.sessionId)) {
            return jsonResponse(200, { feedback: current?.call ?? null });
          }
          const mode = payload.mode as ConversationMode;
          const result = await generateDailyFeedback(
            messages,
            payload.language as LearningLanguage,
            mode,
            feedbackInstructions,
            messages,
            owner,
            feedback.dailyLimit,
          );
          const sessionCount = (previous?.sessionCount ?? 0) + 1;
          const scoreTotals = { ...previous?.scoreTotals };
          const scoreCounts = { ...previous?.scoreCounts };
          const hintCounts = { ...previous?.hintCounts };
          for (const axis of feedbackAxes) {
            scoreTotals[axis] = (scoreTotals[axis] ?? 0) + (result.scores[axis] ?? 0);
            scoreCounts[axis] = (scoreCounts[axis] ?? 0) + (result.scores[axis] == null ? 0 : 1);
          }
          for (const hint of feedbackHints) {
            hintCounts[hint] = (hintCounts[hint] ?? 0) + (result.hints.includes(hint) ? 1 : 0);
          }
          const aggregate = {
            sessionCount,
            sessionIds: [...(previous?.sessionIds ?? []), payload.sessionId],
            scoreTotals: Object.fromEntries(feedbackAxes.map((axis) => [axis, scoreTotals[axis] ?? 0])) as Record<typeof feedbackAxes[number], number>,
            scoreCounts: Object.fromEntries(feedbackAxes.map((axis) => [axis, scoreCounts[axis] ?? 0])) as Record<typeof feedbackAxes[number], number>,
            hintCounts: Object.fromEntries(feedbackHints.map((hint) => [hint, hintCounts[hint] ?? 0])) as Record<typeof feedbackHints[number], number>,
          };
          const call = {
            scores: Object.fromEntries(feedbackAxes.map((axis) => [
              axis,
              aggregate.scoreCounts[axis] === 0
                ? null
                : Math.round(aggregate.scoreTotals[axis] / aggregate.scoreCounts[axis]),
            ])) as typeof result.scores,
            hints: feedbackHints
              .filter((hint) => aggregate.hintCounts[hint] > 0)
              .sort((left, right) => aggregate.hintCounts[right] - aggregate.hintCounts[left])
              .slice(0, 2),
            createdAt: Date.now(),
          };
          const record: DailyFeedbackRecord = {
            date,
            ...(current?.chat ? { chat: current.chat } : {}),
            call,
            callAggregate: aggregate,
          };
          await feedback.repository.saveDaily(owner, record);
          return jsonResponse(200, { feedback: call });
        }
      } finally {
        await dependencies.repository.releaseActiveGeneration(owner, lock);
      }
      return undefined;
    }

    async function generateDailyFeedback(
      messages: readonly string[],
      language: LearningLanguage,
      mode: ConversationMode,
      instructions: string,
      input: unknown,
      owner: string,
      dailyLimit: number,
    ) {
      await consumeLimit(`feedback-daily:${owner}`, dailyLimit, 86_400);
      if (await dependencies.aiProvider.isFlagged(messages)) throw errors.safetyBlocked();
      const profile = mode === 'business' ? 'high' : 'low';
      const result = await dependencies.aiProvider.generate({
        model: dependencies.personaConfig.modelProfiles[profile],
        learningLanguage: language,
        instructions,
        messages: [{ role: 'user', content: JSON.stringify(input) }],
      });
      if (await dependencies.aiProvider.isFlagged([result])) throw errors.safetyBlocked();
      const parsed = parseFeedback(result);
      if (Object.values(parsed.scores).every((score) => score === null)) {
        throw errors.conflict('INSUFFICIENT_MATERIAL');
      }
      const subject = owner.slice('device:'.length);
      if (await operations?.isBlocked(subject)) throw errors.notAvailable();
      return parsed;
    }

    async function handleBilling(request: ApiRequest): Promise<ApiResponse | undefined> {
      const subscriptions = commercial?.subscriptions;
      if (!subscriptions) return undefined;
      const catalog = request.method === 'GET' && request.path === '/v1/billing/catalog';
      const entitlement = request.method === 'GET' && request.path === '/v1/billing/entitlement';
      const purchase = request.method === 'POST' && request.path === '/v1/billing/purchases';
      if (!catalog && !entitlement && !purchase) return undefined;
      const subject = request.authenticatedSubject;
      if (!subject) throw errors.unauthenticated();
      if (await operations?.isBlocked(subject)) throw errors.notAvailable();
      await consumeLimit(`billing:device:${subject}`, 20, 60);
      if (catalog) {
        const store = stores.find((item) => item === request.query?.store);
        if (!store) throw errors.validation();
        if (!subscriptions.billing.catalog(store)) throw errors.notAvailable();
        // 商用 WebRTC の再生前検査と強制停止を検証するまでは、復元用の識別子だけを返す。
        return jsonResponse(200, {
          salesOpen: false, accountBinding: subscriptions.billing.accountBinding(subject),
        });
      }
      if (purchase) {
        const payload = operationPayload(request, 8_192);
        const store = stores.find((item) => item === payload.store);
        const reference = payload.reference;
        if (Object.keys(payload).length !== 2 || !store || typeof reference !== 'string' ||
            !validPurchaseReference(store, reference)) throw errors.validation();
        await subscriptions.register(subject, { store, reference });
        return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
      }
      return jsonResponse(200, { plan: await subscriptions.plan(subject) });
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
    const calls = commercial?.calls;
    const subscriptions = commercial?.subscriptions;
    const callPlan = commercial?.callPlan ?? (subscriptions
      ? (user: string) => subscriptions.plan(user)
      : undefined);
    const callFingerprint = callId ? callSettingsFingerprint(parsed) : undefined;
    if (callId) {
      if (!isUuid(callId)) throw errors.validation();
      if (!commercial || !subject || !calls || !callPlan || !operations || !commercial.callCost ||
          commercial.callCost.model !== dependencies.personaConfig.modelProfiles[CALL_MODEL_PROFILE]) throw errors.unavailable();
    }
    if (!callId && !commercial?.subscriptions && !isAvailableOnFreePlan(parsed)) throw errors.notAvailable();
    if (commercial && !callId && parsed.history.length !== 0) throw errors.validation();
    if (parsed.scenario && (!commercial || callId)) throw errors.notAvailable();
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

      const [saved, callGenerationPlan] = await Promise.all([
        callId
          ? undefined
          : commercial?.conversations.load(sessionId, parsed.conversationId, true),
        callId && subject && callPlan ? callPlan(subject) : undefined,
      ]);
      const entitlementPlan = commercial
        ? callId
          ? callGenerationPlan
          : request.authenticatedSubject && subscriptions
            ? await subscriptions.plan(request.authenticatedSubject)
            : 'free'
        : undefined;
      if (commercial && !entitlementPlan) throw errors.unavailable();
      if (
        commercial &&
        !callId &&
        entitlementPlan !== 'premium' &&
        parsed.voiceType === 'female'
      ) {
        throw errors.notAvailable();
      }
      if (commercial && parsed.continuation && !saved) throw errors.notFound();
      if (
        saved &&
        (saved.partnerId !== parsed.partnerId ||
          saved.conversationMode !== parsed.conversationMode ||
          saved.scenario?.occupation !== parsed.scenario?.occupation ||
          saved.scenario?.sceneId !== parsed.scenario?.sceneId)
      ) {
        throw errors.conflict('CONVERSATION_SETTINGS_CONFLICT');
      }
      if (scenarioTarget && entitlementPlan === 'free') throw errors.notAvailable();
      const scenarioRecord = scenarioTarget && commercial?.learningRecords
        ? await commercial.learningRecords
          .load(sessionId, parsed.learningLanguage, scenarioTarget.occupation.code)
          .catch(() => undefined)
        : undefined;
      const scenarioPrompt = scenarioTarget && scenarioConfig
        ? scenarioInstructions(
            scenarioConfig,
            scenarioTarget.occupation,
            scenarioTarget.scene,
            parsed.learningLanguage,
            reviewTargets(
              scenarioTarget.occupation,
              scenarioTarget.scene,
              new Set(scenarioRecord?.presentedVocabularyIds ?? []),
              new Set(scenarioRecord?.usedVocabularyIds ?? []),
            ),
          )
        : undefined;
      const history = saved?.history ?? parsed.history;
      const providerMessages = historyForProvider({ ...parsed, history });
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
      if (commercial && !callId) {
        const sentAt = Date.now();
        await commercial.conversations.save(
          sessionId,
          parsed.conversationId,
          {
            partnerId: parsed.partnerId,
            conversationMode: parsed.conversationMode,
            history: recentHistory([
              ...history,
              { role: 'user', text: parsed.message.text, id: parsed.message.id, sentAt },
              { role: 'assistant', text: responseText, generationRequestId: parsed.requestId, sentAt },
            ]),
            revision: parsed.requestId,
            createdAt: saved?.createdAt ?? sentAt,
            updatedAt: sentAt,
            ...(saved?.feedback ? { feedback: saved.feedback } : {}),
            ...(parsed.scenario ? { scenario: parsed.scenario } : {}),
          },
          saved?.revision,
          callId && subject && callFingerprint ? {
            subject, callId, fingerprint: callFingerprint, requestId: parsed.requestId,
          } : undefined,
        );
      }
      await dependencies.repository.completeRequest(
        sessionId,
        parsed.requestId,
      );
      if (scenarioTarget) {
        await recordLearning(sessionId, parsed.learningLanguage, scenarioTarget.occupation.code, {
          sceneId: scenarioTarget.scene.sceneId,
          presentedVocabularyIds: scenarioTarget.scene.vocabulary.map(({ id }) => id),
          usedVocabularyIds: usedVocabulary(
            scenarioTarget.occupation, parsed.learningLanguage, parsed.message.text,
          ),
        });
      }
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
      const deviceId = deviceApi.authenticate(header(request.headers, 'Authorization'));
      // 呼び出し元が設定した主体は信用せず、トークンから得た端末 ID だけを使う。
      const unauthenticated: ApiRequest = { ...request };
      delete (unauthenticated as { authenticatedSubject?: string }).authenticatedSubject;
      request = deviceId === undefined ? unauthenticated : { ...unauthenticated, authenticatedSubject: deviceId };
      const occupationLearning = await handleOccupationLearning(request);
      if (occupationLearning) return occupationLearning;
      const billing = await handleBilling(request);
      if (billing) return billing;
      const dailyFeedback = await handleDailyFeedback(request);
      if (dailyFeedback) return dailyFeedback;
      const feedback = await handleFeedback(request);
      if (feedback) return feedback;
      const operation = await handleUserOperation(request);
      if (operation) return operation;
      const callControl = await handleCallControl(request);
      if (callControl) return callControl;
      if (request.method === 'GET' && request.path === '/v1/validation/call-access') {
        return await validationCallAccess(request);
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
      if (error instanceof ApiError) return failureResponse(error, requestId);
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
      return failureResponse(errors.unavailable(), requestId);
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
