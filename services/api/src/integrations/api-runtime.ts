import {
  DynamoChatRepository,
  MemoryChatRepository,
} from '../repositories/chat-repository.js';
import { LocalMockAiProvider, OpenAiClient, UnavailableAiProvider } from './openai-client.js';
import { loadPersonaConfig } from './persona-config.js';
import { loadOccupationConfig } from './occupation-config.js';
import { createChatApi, type ChatApiDependencies } from '../handlers/chat-api.js';
import { createContactApi } from '../handlers/contact-api.js';
import { StoreBilling } from './store-billing.js';
import { SubscriptionRepository } from '../repositories/subscription-repository.js';
import { DynamoContactStore } from '../repositories/contact-repository.js';
import { KmsContactCipher } from './contact-cipher.js';
import { KmsPurchaseReferenceCipher } from './purchase-reference-cipher.js';
import { StoreNotificationQueue } from './store-notification-queue.js';
import { DynamoUserOperations } from '../repositories/user-operations-repository.js';
import { readChatCostCalibration } from '../domain/chat-cost.js';
import { DynamoCallRepository } from '../repositories/call-repository.js';
import { DynamoDeviceRepository, MemoryDeviceRepository } from '../repositories/device-repository.js';
import { DynamoCostGuardStore } from '../repositories/cost-guard-store.js';
import { CostGuardSwitches } from './cost-guard-switches.js';
import { closedTestPermitService } from './closed-test-calls.js';
import {
  AppleAppAttestVerifier,
  LocalDevelopmentAttestationVerifier,
  PlayIntegrityVerifier,
  type DeviceAttestationVerifier,
} from '../security/device-attestation.js';

export async function createApiRuntime(options?: {
  readonly localContactApi?: NonNullable<ChatApiDependencies['contactApi']>;
}) {
  const localMode =
    process.env.CHAT_ENV === 'local' &&
    process.env.AWS_LAMBDA_FUNCTION_NAME === undefined;
  if (
    process.env.CHAT_ENV !== (localMode ? 'local' : 'production') ||
    !['openai', 'mock'].includes(process.env.AI_PROVIDER_MODE ?? '') ||
    (process.env.AI_PROVIDER_MODE === 'mock' && !localMode)
  ) {
    throw new Error('API runtime configuration is invalid.');
  }
  if (options?.localContactApi && !localMode) {
    throw new Error('問い合わせのローカル検証は本番では利用できません。');
  }
  if (process.env.CONTACT_API_ENABLED !== undefined &&
      !['true', 'false'].includes(process.env.CONTACT_API_ENABLED)) {
    throw new Error('CONTACT_API_ENABLED の設定が不正です。');
  }
  if (localMode && process.env.CONTACT_API_ENABLED === 'true') {
    throw new Error('本番問い合わせ API はローカル検証では利用できません。');
  }
  if (!localMode && process.env.CONTACT_API_ENABLED === 'true') {
    throw new Error('問い合わせ通知・監視の準備が未完了のため本番受付は無効です。');
  }

  const idempotencySecret = localMode
    ? undefined
    : requiredEnv('IDEMPOTENCY_HMAC_SECRET');
  if (idempotencySecret && Buffer.byteLength(idempotencySecret, 'utf8') < 32) {
    throw new Error('IDEMPOTENCY_HMAC_SECRET is too short.');
  }
  const repository = localMode
    ? new MemoryChatRepository()
    : new DynamoChatRepository(requiredEnv('DYNAMODB_TABLE'));
  const contactWebsiteOrigin = !localMode && process.env.CONTACT_API_ENABLED === 'true'
    ? requiredEnv('CONTACT_WEBSITE_ORIGIN')
    : undefined;
  const contactApi = localMode
    ? options?.localContactApi
    : process.env.CONTACT_API_ENABLED === 'true'
      ? createContactApi(
        new DynamoContactStore(requiredEnv('DYNAMODB_TABLE')),
        new KmsContactCipher(requiredEnv('CONTACT_DATA_KEY_ARN')),
        requiredEnv('IDEMPOTENCY_HMAC_SECRET'),
        Date.now,
        contactWebsiteOrigin,
      )
      : undefined;
  const billingSecret = process.env.STORE_BILLING_SECRET?.trim();
  const planChangeIntentTtlMs = optionalPlanChangeIntentTtl();
  const purchaseCipher = !localMode && billingSecret
    ? new KmsPurchaseReferenceCipher(requiredEnv('PURCHASE_DATA_KMS_KEY_ARN'))
    : undefined;
  const subscriptions = !localMode && billingSecret && purchaseCipher
    ? new SubscriptionRepository(
      StoreBilling.fromSecret(billingSecret),
      requiredEnv('DYNAMODB_TABLE'),
      purchaseCipher,
      undefined,
      requiredEnv('FEATURE_SWITCHES_TABLE'),
      planChangeIntentTtlMs,
    )
    : undefined;
  const feedbackLimit = process.env.FEEDBACK_DAILY_LIMIT && process.env.FEEDBACK_DAILY_LIMIT !== '0'
    ? requiredInteger('FEEDBACK_DAILY_LIMIT', 100)
    : undefined;
  const freeChatCost = readChatCostCalibration(process.env.CALIBRATED_FREE_CHAT_COST);
  const callCost = readChatCostCalibration(process.env.CALIBRATED_CALL_COST);
  const validationUnlimitedChatSubject = process.env.VALIDATION_UNLIMITED_CHAT_SUBJECT;
  const localValidationCallSubject = process.env.LOCAL_VALIDATION_CALL_SUBJECT;
  const localValidationAllFeatures = process.env.LOCAL_VALIDATION_ALL_FEATURES === 'true';
  const localValidationFeedbackSubject = process.env.LOCAL_VALIDATION_FEEDBACK_SUBJECT;
  if (localValidationCallSubject &&
      (!localMode || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(localValidationCallSubject))) {
    throw new Error('ローカル通話検証の端末設定が不正です。');
  }
  if (localValidationAllFeatures && (!localMode || !localValidationCallSubject)) {
    throw new Error('ローカル機能検証の端末設定が不正です。');
  }
  if (localValidationFeedbackSubject &&
      (!localMode || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(localValidationFeedbackSubject))) {
    throw new Error('ローカル振り返り検証の端末設定が不正です。');
  }
  if (validationUnlimitedChatSubject &&
      (!/^halolang-validation-api-chat-api$/.test(process.env.AWS_LAMBDA_FUNCTION_NAME ?? '') ||
       !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(validationUnlimitedChatSubject))) {
    throw new Error('検証用チャットの利用上限設定が不正です。');
  }
  const closedTestFreePlan = process.env.CLOSED_TEST_FREE_PLAN === 'true';
  const callRoutes = process.env.CLOSED_TEST_CALL_ROUTES === 'true';
  if (callRoutes !== Boolean(process.env.CLOSED_TEST_PERMIT_SECRET) ||
      (callRoutes && !closedTestFreePlan) ||
      (closedTestFreePlan && (localMode ||
        process.env.AWS_LAMBDA_FUNCTION_NAME !== 'halolang-validation-api-chat-api' ||
        billingSecret || validationUnlimitedChatSubject || !freeChatCost || callCost ||
        process.env.GOOGLE_PLAY_PACKAGE_NAME !== 'app.halolang.mobile' ||
        !process.env.PLAY_INTEGRITY_CERT_DIGESTS?.split(',').every(value => value.trim().length > 0)))) {
    throw new Error('配布用通話の検証環境・認証・開始許可の設定が一致しません。');
  }
  const commercial = !localMode && {
    closedTestFreePlan,
    ...(callRoutes ? { qwenCalls: closedTestPermitService(
      new DynamoCostGuardStore(requiredEnv('COST_GUARD_TABLE')), requiredEnv('CLOSED_TEST_PERMIT_SECRET'),
    ) } : {}),
    ...(freeChatCost ? { freeChatCost } : {}),
    ...(validationUnlimitedChatSubject ? { validationUnlimitedChatSubject } : {}),
    ...(callCost ? {
      callCost,
      calls: new DynamoCallRepository(
        requiredEnv('DYNAMODB_TABLE'),
        requiredEnv('FEATURE_SWITCHES_TABLE'),
      ),
    } : {}),
    userOperations: new DynamoUserOperations(requiredEnv('DYNAMODB_TABLE')),
    // 停止スイッチ。テーブル未設定なら起動を拒否し、未初期化のスイッチは停止として扱う（fail closed）。
    costGuardSwitches: new CostGuardSwitches(new DynamoCostGuardStore(requiredEnv('COST_GUARD_TABLE'))),
    ...(subscriptions ? { subscriptions } : {}),
    ...(purchaseCipher ? {
      storeNotifications: new StoreNotificationQueue(requiredEnv('STORE_NOTIFICATION_QUEUE_URL'), purchaseCipher),
    } : {}),
    // 課金未導入の検証環境だけ、検証ユーザーに通話を許可する（他ユーザーは free 扱いで拒否）。
    ...(!subscriptions && callCost && validationUnlimitedChatSubject ? {
      callPlan: async (subject: string) => subject === validationUnlimitedChatSubject ? 'premium' as const : 'free' as const,
    } : {}),
    ...(subscriptions && feedbackLimit ? {
      feedback: { dailyLimit: feedbackLimit },
    } : {}),
  };
  const deviceAuth = createDeviceAuth(localMode);
  const apiKey =
    process.env.AI_PROVIDER_MODE === 'openai'
      ? requiredEnv('OPENAI_API_KEY')
      : undefined;
  const aiProvider = apiKey
    ? externalAiPolicyVerified()
      ? new OpenAiClient(apiKey, 35_000)
      : new UnavailableAiProvider()
    : new LocalMockAiProvider();
  const personaConfig = await loadPersonaConfig();
  const occupationConfig = await loadOccupationConfig();

  const api = createChatApi({
    repository,
    deviceAuth,
    aiProvider,
    personaConfig,
    occupationConfig,
    idempotencySecret,
    localMode,
    ...(contactApi ? { contactApi } : {}),
    ...(contactWebsiteOrigin ? { contactWebsiteOrigin } : {}),
    ...(!localMode ? {
      onStoreNotificationFailure: (failure: { store: 'apple' | 'google'; stage: 'verification' | 'processing' }) =>
        console.info(JSON.stringify({ event: 'store_notification_failure', ...failure })),
    } : {}),
    ...(localValidationCallSubject ? { localValidationCallSubject } : {}),
    ...(localValidationAllFeatures ? { localValidationAllFeatures } : {}),
    ...(localValidationFeedbackSubject ? { localValidationFeedbackSubject } : {}),
    validationCallLowReasoning:
      process.env.AWS_LAMBDA_FUNCTION_NAME === 'halolang-validation-api-chat-api' &&
      process.env.CALL_LOW_REASONING_EXPERIMENT === 'true',
    ...(process.env.AWS_LAMBDA_FUNCTION_NAME === 'halolang-validation-api-chat-api' &&
      process.env.CALL_TIMING_DIAGNOSTICS === 'true'
      ? { onCallTiming: (timing) => console.info('call_timing_server', timing) }
      : {}),
    ...(commercial ? { commercial } : {}),
  });
  return {
    api,
    realtimeCall: apiKey && localMode && externalAiPolicyVerified() ? {
      apiKey,
      localMode,
      authorizeCallSession: api.authorizeCallSession,
      moderate: api.moderate,
      personaConfig,
    } : undefined,
  };
}

// 実契約・対象モデル・実設定を検証する仕組みの受入まで実送信を許可しない。
function externalAiPolicyVerified(): boolean {
  return false;
}

function optionalPlanChangeIntentTtl(): number | undefined {
  const value = process.env.PLAN_CHANGE_INTENT_TTL_MS;
  if (value === undefined || value === '') return undefined;
  const ttl = Number(value);
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(ttl) ||
      !Number.isSafeInteger(Date.now() + ttl)) {
    throw new Error('PLAN_CHANGE_INTENT_TTL_MS の設定が不正です。');
  }
  return ttl;
}

function createDeviceAuth(localMode: boolean) {
  if (localMode) {
    return {
      repository: new MemoryDeviceRepository(),
      verifiers: [new LocalDevelopmentAttestationVerifier()],
      tokenSecret: process.env.DEVICE_TOKEN_SECRET?.trim() || 'local-development-only-device-token-secret',
    };
  }
  const tokenSecret = requiredEnv('DEVICE_TOKEN_SECRET');
  if (Buffer.byteLength(tokenSecret, 'utf8') < 32) throw new Error('DEVICE_TOKEN_SECRET is too short.');
  const repository = new DynamoDeviceRepository(requiredEnv('DYNAMODB_TABLE'));
  const verifiers: DeviceAttestationVerifier[] = [];
  const appleAppId = process.env.APPLE_APP_ID?.trim();
  if (appleAppId) {
    const environment = process.env.APPLE_APP_ATTEST_ENVIRONMENT ?? 'production';
    if (environment !== 'production' && environment !== 'development') {
      throw new Error('Invalid configuration: APPLE_APP_ATTEST_ENVIRONMENT.');
    }
    verifiers.push(new AppleAppAttestVerifier({ appId: appleAppId, environment, keys: repository }));
  }
  const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME?.trim();
  if (packageName) {
    const digests = process.env.PLAY_INTEGRITY_CERT_DIGESTS?.split(',').map((value) => value.trim()).filter(Boolean);
    verifiers.push(new PlayIntegrityVerifier({
      packageName,
      serviceAccountJson: requiredEnv('PLAY_INTEGRITY_SERVICE_ACCOUNT_JSON'),
      ...(digests?.length ? { certificateDigests: digests } : {}),
    }));
  }
  if (verifiers.length === 0) throw new Error('No device attestation verifier is configured.');
  return { repository, verifiers, tokenSecret };
}

function requiredInteger(name: string, max: number): number {
  const value = Number(requiredEnv(name));
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`Invalid configuration: ${name}.`);
  }
  return value;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error('API runtime configuration is incomplete.');
  }
  return value;
}
