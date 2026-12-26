import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApiRuntime } from '../src/integrations/api-runtime.js';
import { createContactApi, type ContactStore } from '../src/handlers/contact-api.js';

afterEach(() => vi.unstubAllEnvs());

it('問い合わせの実ハンドラーはローカルでのみ注入でき、既定では無効', async () => {
  vi.stubEnv('CHAT_ENV', 'local');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
  vi.stubEnv('AI_PROVIDER_MODE', 'mock');
  const store: ContactStore = {
    submit: vi.fn<ContactStore['submit']>(async ({ caseNumber }) => ({ kind: 'accepted', caseNumber })),
    issue: vi.fn(async () => true),
    confirm: vi.fn(),
  };
  const contactApi = createContactApi(store, {
    encrypt: async () => ({
      ciphertext: Buffer.of(1), encryptedKey: Buffer.of(2), iv: Buffer.of(3), tag: Buffer.of(4),
    }),
    decrypt: async () => '',
  }, 'contact-test-only-key'.repeat(2));
  const request = {
    method: 'POST',
    path: '/v1/public/contact',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    sourceIp: '127.0.0.1',
    body: JSON.stringify({ category: 'privacy_request', message: '相談', replyTo: 'test@example.com', locale: 'ja' }),
  };
  const disabled = await createApiRuntime();
  expect((await disabled.api.handle(request)).statusCode).toBe(404);
  const local = await createApiRuntime({ localContactApi: contactApi });
  expect((await local.api.handle(request)).statusCode).toBe(202);
  expect(store.submit).toHaveBeenCalledOnce();
  const issueRequest = { ...request, path: '/v1/privacy-request-codes', body: '{}' };
  expect((await local.api.handle(issueRequest)).statusCode).toBe(401);
  const challengeResponse = await local.api.handle({ ...issueRequest, path: '/v1/device/challenges' });
  if (typeof challengeResponse.body !== 'string') throw new Error('チャレンジ応答が不正です。');
  const { challenge } = JSON.parse(challengeResponse.body) as { challenge: string };
  const deviceId = randomUUID();
  const tokenResponse = await local.api.handle({
    ...issueRequest,
    path: '/v1/device/tokens',
    body: JSON.stringify({ deviceId, challenge, platform: 'local', attestation: 'local-development' }),
  });
  if (typeof tokenResponse.body !== 'string') throw new Error('トークン応答が不正です。');
  const { accessToken } = JSON.parse(tokenResponse.body) as { accessToken: string };
  const issued = await local.api.handle({
    ...issueRequest,
    headers: { ...issueRequest.headers, Authorization: `Bearer ${accessToken}` },
    authenticatedSubject: randomUUID(),
  });
  expect(issued.statusCode).toBe(201);
  expect(store.issue).toHaveBeenCalledWith(expect.objectContaining({ deviceId }));

  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  await expect(createApiRuntime({ localContactApi: contactApi }))
    .rejects.toThrow('問い合わせのローカル検証は本番では利用できません。');
});

it('本番問い合わせ受付は通知・監視の準備が完了するまで起動時に拒否する', async () => {
  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  vi.stubEnv('CONTACT_API_ENABLED', 'true');
  await expect(createApiRuntime()).rejects.toThrow('問い合わせ通知・監視の準備が未完了');
});

it('does not enable the Realtime relay for mock mode even with a provider key', async () => {
  vi.stubEnv('CHAT_ENV', 'local');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
  vi.stubEnv('AI_PROVIDER_MODE', 'mock');
  vi.stubEnv('OPENAI_API_KEY', 'unused-test-key');

  const runtime = await createApiRuntime();

  expect(runtime.realtimeCall).toBeUndefined();
});

it('プラン変更期限は未設定を許容し、不正な設定を拒否する', async () => {
  vi.stubEnv('CHAT_ENV', 'local');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
  vi.stubEnv('AI_PROVIDER_MODE', 'mock');
  vi.stubEnv('PLAN_CHANGE_INTENT_TTL_MS', '');
  await expect(createApiRuntime()).resolves.toBeDefined();
  for (const value of ['0', '-1', '1.5', '9007199254740991']) {
    vi.stubEnv('PLAN_CHANGE_INTENT_TTL_MS', value);
    await expect(createApiRuntime()).rejects.toThrow('PLAN_CHANGE_INTENT_TTL_MS');
  }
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

it('振り返りの検証端末はローカルかつ有効な UUID の場合だけ設定できる', async () => {
  vi.stubEnv('CHAT_ENV', 'local');
  vi.stubEnv('AI_PROVIDER_MODE', 'mock');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
  vi.stubEnv('LOCAL_VALIDATION_FEEDBACK_SUBJECT', 'invalid');
  await expect(createApiRuntime()).rejects.toThrow('ローカル振り返り検証の端末設定が不正です。');
  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  vi.stubEnv('IDEMPOTENCY_HMAC_SECRET', 'test-only-fingerprint-key'.repeat(2));
  vi.stubEnv('DYNAMODB_TABLE', 'test-table');
  vi.stubEnv('LOCAL_VALIDATION_FEEDBACK_SUBJECT', '57f26d92-1b14-4c80-a591-d085c7d26629');
  await expect(createApiRuntime()).rejects.toThrow('ローカル振り返り検証の端末設定が不正です。');
});

it('全機能検証は指定端末のあるローカル環境だけで有効にできる', async () => {
  vi.stubEnv('CHAT_ENV', 'local');
  vi.stubEnv('AI_PROVIDER_MODE', 'mock');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
  vi.stubEnv('LOCAL_VALIDATION_ALL_FEATURES', 'true');
  vi.stubEnv('LOCAL_VALIDATION_CALL_SUBJECT', undefined);
  await expect(createApiRuntime()).rejects.toThrow('ローカル機能検証の端末設定が不正です。');
  vi.stubEnv('LOCAL_VALIDATION_CALL_SUBJECT', randomUUID());
  await expect(createApiRuntime()).resolves.toBeDefined();
  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  vi.stubEnv('IDEMPOTENCY_HMAC_SECRET', 'test-only-fingerprint-key'.repeat(2));
  vi.stubEnv('DYNAMODB_TABLE', 'test-table');
  vi.stubEnv('LOCAL_VALIDATION_CALL_SUBJECT', undefined);
  await expect(createApiRuntime()).rejects.toThrow('ローカル機能検証の端末設定が不正です。');
});

it('本番では端末トークン署名鍵と少なくとも1つの真正性確認を必須にする', async () => {
  vi.stubEnv('CHAT_ENV', 'production');
  vi.stubEnv('AI_PROVIDER_MODE', 'openai');
  vi.stubEnv('OPENAI_API_KEY', 'unused-test-key');
  vi.stubEnv('IDEMPOTENCY_HMAC_SECRET', 'test-only-fingerprint-key'.repeat(2));
  vi.stubEnv('DYNAMODB_TABLE', 'test-table');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
  vi.stubEnv('AWS_REGION', 'ap-northeast-1');
  vi.stubEnv('COST_GUARD_TABLE', undefined);
  vi.stubEnv('DEVICE_TOKEN_SECRET', 'test-only-device-token-secret-0123456789');
  // 停止スイッチのテーブルがない本番は起動しない（fail closed）。
  await expect(createApiRuntime()).rejects.toThrow('API runtime configuration is incomplete.');
  vi.stubEnv('COST_GUARD_TABLE', 'test-cost-guard-table');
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
