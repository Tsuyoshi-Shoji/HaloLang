import {
  DynamoChatConversations,
  DynamoChatRepository,
  MemoryChatRepository,
} from '../repositories/chat-repository.js';
import { LocalMockAiProvider, OpenAiClient } from './openai-client.js';
import { loadPersonaConfig } from './persona-config.js';
import { loadOccupationConfig } from './occupation-config.js';
import { DynamoLearningRecordRepository } from '../repositories/learning-record-repository.js';
import { createChatApi } from '../handlers/chat-api.js';
import { StoreBilling } from './store-billing.js';
import { SubscriptionRepository } from '../repositories/subscription-repository.js';
import { DynamoUserOperations } from '../repositories/user-operations-repository.js';
import { readChatCostCalibration } from '../domain/chat-cost.js';
import { DynamoCallRepository } from '../repositories/call-repository.js';
import { DynamoDeviceRepository, MemoryDeviceRepository } from '../repositories/device-repository.js';
import {
  AppleAppAttestVerifier,
  LocalDevelopmentAttestationVerifier,
  PlayIntegrityVerifier,
  type DeviceAttestationVerifier,
} from '../security/device-attestation.js';

export async function createApiRuntime() {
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

  const idempotencySecret = localMode
    ? undefined
    : requiredEnv('IDEMPOTENCY_HMAC_SECRET');
  if (idempotencySecret && Buffer.byteLength(idempotencySecret, 'utf8') < 32) {
    throw new Error('IDEMPOTENCY_HMAC_SECRET is too short.');
  }
  const repository = localMode
    ? new MemoryChatRepository()
    : new DynamoChatRepository(requiredEnv('DYNAMODB_TABLE'));
  const conversations = localMode ? undefined : new DynamoChatConversations(
    requiredEnv('DYNAMODB_TABLE'),
  );
  const billingSecret = process.env.STORE_BILLING_SECRET?.trim();
  const subscriptions = conversations && billingSecret
    ? new SubscriptionRepository(StoreBilling.fromSecret(billingSecret), requiredEnv('DYNAMODB_TABLE'))
    : undefined;
  const feedbackLimit = process.env.FEEDBACK_DAILY_LIMIT && process.env.FEEDBACK_DAILY_LIMIT !== '0'
    ? requiredInteger('FEEDBACK_DAILY_LIMIT', 100)
    : undefined;
  const freeChatCost = readChatCostCalibration(process.env.CALIBRATED_FREE_CHAT_COST);
  const callCost = readChatCostCalibration(process.env.CALIBRATED_CALL_COST);
  const validationUnlimitedChatSubject = process.env.VALIDATION_UNLIMITED_CHAT_SUBJECT;
  if (validationUnlimitedChatSubject &&
      (!/^halolang-validation-api-chat-api$/.test(process.env.AWS_LAMBDA_FUNCTION_NAME ?? '') ||
       !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(validationUnlimitedChatSubject))) {
    throw new Error('検証用チャットの利用上限設定が不正です。');
  }
  const commercial = conversations && {
    ...(freeChatCost ? { freeChatCost } : {}),
    ...(validationUnlimitedChatSubject ? { validationUnlimitedChatSubject } : {}),
    ...(callCost ? { callCost, calls: new DynamoCallRepository(requiredEnv('DYNAMODB_TABLE')) } : {}),
    userOperations: new DynamoUserOperations(requiredEnv('DYNAMODB_TABLE')),
    conversations,
    history: conversations,
    ...(subscriptions ? { subscriptions } : {}),
    // 課金未導入の検証環境だけ、検証ユーザーに通話を許可する（他ユーザーは free 扱いで拒否）。
    ...(!subscriptions && callCost && validationUnlimitedChatSubject ? {
      callPlan: async (subject: string) => subject === validationUnlimitedChatSubject ? 'premium' as const : 'free' as const,
    } : {}),
    ...(subscriptions && feedbackLimit ? {
      feedback: { repository: conversations, dailyLimit: feedbackLimit },
    } : {}),
    learningRecords: new DynamoLearningRecordRepository(requiredEnv('DYNAMODB_TABLE')),
  };
  const deviceAuth = createDeviceAuth(localMode);
  const apiKey =
    process.env.AI_PROVIDER_MODE === 'openai'
      ? requiredEnv('OPENAI_API_KEY')
      : undefined;
  const aiProvider = apiKey
    ? new OpenAiClient(apiKey, 35_000)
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
    realtimeCall: apiKey && localMode ? {
      apiKey,
      localMode,
      authorizeCallSession: api.authorizeCallSession,
      moderate: api.moderate,
      personaConfig,
    } : undefined,
  };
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
