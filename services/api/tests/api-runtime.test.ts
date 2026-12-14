import { afterEach, expect, it, vi } from 'vitest';
import { createApiRuntime } from '../src/integrations/api-runtime.js';

afterEach(() => vi.unstubAllEnvs());

it('does not enable the Realtime relay for mock mode even with a provider key', async () => {
  vi.stubEnv('CHAT_ENV', 'local');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
  vi.stubEnv('AI_PROVIDER_MODE', 'mock');
  vi.stubEnv('OPENAI_API_KEY', 'unused-test-key');

  const runtime = await createApiRuntime();

  expect(runtime.realtimeCall).toBeUndefined();
});

it('検証用上限解除を別の Lambda や不正な利用者 ID では起動できない', async () => {
  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  vi.stubEnv('IDEMPOTENCY_HMAC_SECRET', 'test-only-fingerprint-key'.repeat(2));
  vi.stubEnv('DYNAMODB_TABLE', 'test-table');
  vi.stubEnv('VALIDATION_UNLIMITED_CHAT_SUBJECT', '57f26d92-1b14-4c80-a591-d085c7d26629');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  await expect(createApiRuntime()).rejects.toThrow('検証用チャットの利用上限設定が不正です。');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'halolang-validation-api-chat-api');
  vi.stubEnv('VALIDATION_UNLIMITED_CHAT_SUBJECT', 'invalid');
  await expect(createApiRuntime()).rejects.toThrow('検証用チャットの利用上限設定が不正です。');
});

it('本番では端末トークン署名鍵と少なくとも1つの真正性確認を必須にする', async () => {
  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  vi.stubEnv('OPENAI_API_KEY', 'unused-test-key');
  vi.stubEnv('IDEMPOTENCY_HMAC_SECRET', 'test-only-fingerprint-key'.repeat(2));
  vi.stubEnv('DYNAMODB_TABLE', 'test-table');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  vi.stubEnv('AWS_REGION', 'ap-northeast-1');
  vi.stubEnv('DEVICE_TOKEN_SECRET', undefined);
  vi.stubEnv('APPLE_APP_ID', undefined);
  vi.stubEnv('GOOGLE_PLAY_PACKAGE_NAME', undefined);
  await expect(createApiRuntime()).rejects.toThrow('API runtime configuration is incomplete.');
  vi.stubEnv('DEVICE_TOKEN_SECRET', 'short');
  await expect(createApiRuntime()).rejects.toThrow('DEVICE_TOKEN_SECRET is too short.');
  vi.stubEnv('DEVICE_TOKEN_SECRET', 'test-only-device-token-secret-0123456789');
  await expect(createApiRuntime()).rejects.toThrow('No device attestation verifier is configured.');
  vi.stubEnv('GOOGLE_PLAY_PACKAGE_NAME', 'com.example.halolang');
  await expect(createApiRuntime()).rejects.toThrow('API runtime configuration is incomplete.');
  vi.stubEnv('GOOGLE_PLAY_PACKAGE_NAME', undefined);
  vi.stubEnv('APPLE_APP_ID', 'ABCDE12345.com.example.halolang');
  const runtime = await createApiRuntime();
  expect(runtime.realtimeCall).toBeUndefined();
});
