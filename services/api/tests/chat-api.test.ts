import { randomUUID } from 'node:crypto';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { createContactApi, type ContactStore } from '../src/handlers/contact-api.js';
import { ApiError } from '../src/domain/api-error.js';
import { CostGuardError } from '../src/domain/cost-guard.js';
import { AttestationError, type DeviceAttestationVerifier } from '../src/security/device-attestation.js';
import type { AiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig, resolveCallConversation, resolveConversation } from '../src/integrations/persona-config.js';
import { loadOccupationConfig } from '../src/integrations/occupation-config.js';
import { StoreBilling, type Plan, type PurchaseReference } from '../src/integrations/store-billing.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';
import { SubscriptionRepository } from '../src/repositories/subscription-repository.js';
import type { HistoryRole, LearningLanguage } from '../src/domain/chat-request.js';
import { bearer, testDeviceAuth, withBearerSubjects } from './support/device-auth.js';

const localDevice = 'e2b7c1d4-8f3a-4c6b-9d2e-1a5f7b3c9e04';

class FakeAiProvider implements AiProvider {
  readonly moderationInputs: string[][] = [];
  readonly generationInputs: {
    model: string;
    instructions: string;
    learningLanguage: LearningLanguage;
    messages: { role: HistoryRole; content: string }[];
  }[] = [];
  flaggedText = '';
  moderationFails = false;
  responseText = 'A checked response.';

  async isFlagged(texts: readonly string[]): Promise<boolean> {
    this.moderationInputs.push([...texts]);
    if (this.moderationFails) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Unavailable.');
    return texts.includes(this.flaggedText);
  }

  async generate(input: {
    readonly model: string;
    readonly instructions: string;
    readonly learningLanguage: LearningLanguage;
    readonly messages: readonly {
      readonly role: HistoryRole;
      readonly content: string;
    }[];
  }): Promise<string> {
    this.generationInputs.push({
      ...input,
      messages: [...input.messages],
    });
    return this.responseText;
  }
}

const requestBody = {
  requestId: '4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d82',
  conversationId: '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570',
  partnerId: 'en_male',
  learningLanguage: 'en',
  voiceType: 'male',
  conversationMode: 'daily',
  message: {
    id: '00b63f09-59f9-4e52-bbdf-80be5edcf4b4',
    text: 'I went to a cafe.',
  },
  history: [{ role: 'assistant', text: 'How was your day?' }],
};

function makeRequest(
  body: unknown = requestBody,
  overrides: Partial<ApiRequest> = {},
): ApiRequest {
  return {
    method: 'POST',
    path: '/v1/chat/responses',
    headers: {
      Authorization: bearer(localDevice, 'local'),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    sourceIp: '127.0.0.1',
    ...overrides,
  };
}

async function bodyText(body: string | AsyncIterable<Uint8Array>): Promise<string> {
  if (typeof body === 'string') return body;
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function createApi(provider = new FakeAiProvider()) {
  const api = createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    localMode: true,
  });
  return { api, provider };
}

describe('chat API', () => {
  it('ローカル全機能検証は指定端末だけに有料会話と職業別場面を許可する', async () => {
    const provider = new FakeAiProvider();
    const config = {
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: provider,
      personaConfig: await loadPersonaConfig(),
      occupationConfig: await loadOccupationConfig(),
      localValidationCallSubject: localDevice,
    };
    const request = {
      ...requestBody,
      conversationMode: 'business',
      scenario: { occupation: 'sales', sceneId: 'product_presentation' },
    };
    const enabled = createChatApi({ ...config, localMode: true, localValidationAllFeatures: true });
    expect((await enabled.handle(makeRequest(request))).statusCode).toBe(200);
    const scenes = makeRequest({}, { method: 'GET', path: '/v1/occupations/sales/scenes', body: '' });
    expect((await enabled.handle(scenes)).statusCode).toBe(200);
    const other = makeRequest(request, {
      headers: { Authorization: bearer(randomUUID()), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    });
    expect((await enabled.handle(other)).statusCode).toBe(403);
    expect((await enabled.handle({ ...scenes, headers: { Authorization: bearer(randomUUID()) } })).statusCode).toBe(404);
    const disabled = createChatApi({ ...config, localMode: true });
    expect((await disabled.handle(makeRequest(request))).statusCode).toBe(403);
    expect((await disabled.handle(scenes)).statusCode).toBe(404);
    const production = createChatApi({
      ...config,
      localMode: false,
      localValidationAllFeatures: true,
      idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
      commercial: { costGuardSwitches: { assertAllowed: async () => {} }, userOperations: { isBlocked: async () => false, report: async () => {} } },
    });
    expect((await production.handle(makeRequest(request))).statusCode).toBe(403);
  });

  it('ローカル通話検証は指定した端末だけに許可し、商用では無効になる', async () => {
    const config = {
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localValidationCallSubject: localDevice,
    };
    const local = createChatApi({ ...config, localMode: true });
    const production = createChatApi({
      ...config,
      localMode: false,
      idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
      commercial: { costGuardSwitches: { assertAllowed: async () => {} }, userOperations: { isBlocked: async () => false, report: async () => {} } },
    });
    const access = (authorization?: string): ApiRequest => ({
      method: 'GET',
      path: '/v1/validation/call-access',
      headers: authorization ? { authorization } : {},
      body: '',
      sourceIp: '127.0.0.1',
    });

    expect((await local.handle(access())).statusCode).toBe(401);
    expect((await local.handle(access(bearer(localDevice)))).statusCode).toBe(200);
    expect((await local.handle(access(bearer(randomUUID())))).statusCode).toBe(403);
    expect((await production.handle(access(bearer(localDevice)))).statusCode).toBe(404);
    const disabled = createChatApi({ ...config, localMode: true, localValidationCallSubject: undefined });
    expect((await disabled.handle(access(bearer(localDevice)))).statusCode).toBe(404);
  });

  it('accepts verified Apple notifications without device authentication and rejects malformed requests', async () => {
    const billing = new StoreBilling('test-only-binding-key'.repeat(2), {
      appId: 'test.app',
      issuer: 'test',
      keyId: 'test',
      privateKey: 'unused',
      sandbox: true,
      products: { standard: 'standard-id', premium: 'premium-id' },
    });
    const notification = { store: 'apple', id: 'notice-1', reference: '12345' } as const;
    const verifyNotification = vi.spyOn(billing, 'verifyAppleNotification').mockResolvedValue(notification);
    const applyNotification = vi.fn(async () => undefined);
    const onStoreNotificationFailure = vi.fn();
    const api = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: false,
      onStoreNotificationFailure,
      idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
      commercial: {
        costGuardSwitches: { assertAllowed: async () => {} },
        subscriptions: {
          billing,
          plan: async () => 'free',
          register: async () => undefined,
        },
        storeNotifications: { enqueue: applyNotification },
      },
    });

    const response = await api.handle(makeRequest(
      { signedPayload: 'signed-payload' },
      {
        path: '/v1/billing/notifications/apple',
        headers: { 'Content-Type': 'application/json' },
      },
    ));
    expect(response.statusCode).toBe(204);
    expect(onStoreNotificationFailure).not.toHaveBeenCalled();
    expect(verifyNotification).toHaveBeenCalledWith('signed-payload');
    expect(applyNotification).toHaveBeenCalledWith(notification);

    const malformed = await api.handle(makeRequest(
      { signedPayload: 'signed-payload', extra: 'unexpected' },
      {
        path: '/v1/billing/notifications/apple',
        headers: { 'Content-Type': 'application/json' },
      },
    ));
    expect(malformed.statusCode).toBe(400);
    expect(onStoreNotificationFailure).toHaveBeenLastCalledWith({ store: 'apple', stage: 'verification' });

    applyNotification.mockRejectedValueOnce(new Error('private-details'));
    const failed = await api.handle(makeRequest(
      { signedPayload: 'signed-payload' },
      { path: '/v1/billing/notifications/apple', headers: { 'Content-Type': 'application/json' } },
    ));
    expect(failed.statusCode).toBe(503);
    expect(onStoreNotificationFailure).toHaveBeenLastCalledWith({ store: 'apple', stage: 'processing' });
    expect(JSON.stringify(onStoreNotificationFailure.mock.calls)).not.toContain('private-details');
  });

  it('プラン変更の共有ルートは署名済み端末と冪等キーを専用処理に渡す', async () => {
    const issue = vi.fn(async () => ({
      intentId: 'a'.repeat(43), status: 'issued' as const, expiresAtMs: 2_000_000_000_000,
    }));
    const awaiting = vi.fn(async () => undefined);
    const api = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: false,
      idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
      commercial: {
        costGuardSwitches: { assertAllowed: async () => {} },
        subscriptions: {
          billing: new StoreBilling('test-only-binding-key'.repeat(2)),
          plan: async () => 'free',
          register: async () => undefined,
          issuePlanChangeIntent: issue,
          markPlanChangeAwaitingStore: awaiting,
        },
      },
    });
    const headers = {
      Authorization: bearer(localDevice, 'android'),
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idempotency-key-123456',
    };
    const issued = await api.handle(makeRequest({ targetPlan: 'premium' }, {
      path: '/v1/billing/plan-change-intents', headers,
    }));
    expect(issued.statusCode).toBe(200);
    expect(issue).toHaveBeenCalledWith(localDevice, 'android', 'premium', 'idempotency-key-123456');
    const marked = await api.handle(makeRequest({ intentId: 'a'.repeat(43) }, {
      path: '/v1/billing/plan-change-intents/awaiting-store', headers,
    }));
    expect(marked.statusCode).toBe(204);
    expect(awaiting).toHaveBeenCalledWith(localDevice, 'android', 'a'.repeat(43));
    const missingKey = await api.handle(makeRequest({ targetPlan: 'premium' }, {
      path: '/v1/billing/plan-change-intents',
      headers: { Authorization: headers.Authorization, 'Content-Type': 'application/json' },
    }));
    expect(missingKey.statusCode).toBe(400);
    expect(issue).toHaveBeenCalledOnce();
  });

  it('公開問い合わせと端末確認を分離し、認証済み端末だけを確認処理に渡す', async () => {
    const contactApi = vi.fn(async () => ({
      statusCode: 200, headers: { 'cache-control': 'no-store' }, body: '{}',
    }));
    const api = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: true,
      contactApi,
    });
    const publicResponse = await api.handle(makeRequest({}, {
      path: '/v1/public/contact',
      headers: { 'Content-Type': 'application/json', Authorization: 'invalid' },
      authenticatedSubject: localDevice,
    }));
    expect(publicResponse.statusCode).toBe(200);
    expect(contactApi).toHaveBeenLastCalledWith(expect.not.objectContaining({
      authenticatedDeviceId: expect.anything(),
    }));
    const preflightResponse = await api.handle(makeRequest({}, {
      method: 'OPTIONS',
      path: '/v1/public/contact',
      headers: {
        Origin: 'https://legal.example',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,idempotency-key',
      },
    }));
    expect(preflightResponse.statusCode).toBe(200);
    expect(contactApi).toHaveBeenLastCalledWith(expect.objectContaining({
      method: 'OPTIONS',
      origin: 'https://legal.example',
      preflightMethod: 'POST',
    }));
    const rejected = await api.handle(makeRequest({}, {
      path: '/v1/privacy-request-codes',
      headers: { 'Content-Type': 'application/json' },
      authenticatedSubject: localDevice,
    }));
    expect(rejected.statusCode).toBe(401);
    const confirmed = await api.handle(makeRequest({}, {
      path: '/v1/privacy-request-confirmations',
      headers: {
        'Content-Type': 'application/json',
        Authorization: bearer(localDevice, 'android'),
        'Idempotency-Key': 'request-key',
      },
      authenticatedSubject: randomUUID(),
    }));
    expect(confirmed.statusCode).toBe(200);
    expect(contactApi).toHaveBeenLastCalledWith(expect.objectContaining({
      authenticatedDeviceId: localDevice,
      idempotencyKey: 'request-key',
    }));
    expect(contactApi).toHaveBeenCalledTimes(3);
  });

  it('公開問い合わせの制限や入力異常を許可originにだけCORS付きで返す', async () => {
    const repository = new MemoryChatRepository();
    const limit = vi.spyOn(repository, 'consumeRateLimit').mockResolvedValue(false);
    const contactApi = vi.fn(async () => ({
      statusCode: 202, headers: {}, body: '{}',
    }));
    const origin = 'https://legal.example';
    const api = createChatApi({
      repository,
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: true,
      contactApi,
      contactWebsiteOrigin: origin,
    });
    const request = makeRequest({}, {
      path: '/v1/public/contact',
      headers: { 'Content-Type': 'application/json', Origin: origin },
    });
    const limited = await api.handle(request);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['access-control-allow-origin']).toBe(origin);
    expect(limited.headers['Retry-After']).toBeDefined();
    expect(limited.headers.vary).toBe('Origin');
    expect(contactApi).not.toHaveBeenCalled();

    const invalid = await api.handle({ ...request, headers: { Origin: origin } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.headers['access-control-allow-origin']).toBe(origin);
    expect(limit).toHaveBeenCalledOnce();

    const unavailable = await api.handle({ ...request, sourceIp: '' });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.headers['access-control-allow-origin']).toBe(origin);

    const untrusted = await api.handle({
      ...request, headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' },
    });
    expect(untrusted.statusCode).toBe(429);
    expect(untrusted.headers['access-control-allow-origin']).toBeUndefined();
    const privacy = await api.handle({ ...request, path: '/v1/privacy-request-codes' });
    expect(privacy.statusCode).toBe(401);
    expect(privacy.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('公開問い合わせの実ハンドラーを通してCORSと受付上限を適用する', async () => {
    const store: ContactStore = {
      submit: vi.fn<ContactStore['submit']>(async ({ caseNumber }) => ({ kind: 'accepted', caseNumber })),
      issue: vi.fn(async () => true),
      confirm: vi.fn(),
    };
    const origin = 'https://legal.example';
    const contactApi = createContactApi(store, {
      encrypt: async () => ({
        ciphertext: Buffer.of(1), encryptedKey: Buffer.of(2), iv: Buffer.of(3), tag: Buffer.of(4),
      }),
      decrypt: async () => '',
    }, 'contact-test-only-key'.repeat(2), Date.now, origin);
    const api = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: true,
      contactApi,
      contactWebsiteOrigin: origin,
    });
    const request = makeRequest({
      category: 'privacy_request', message: '相談', replyTo: 'test@example.com', locale: 'ja',
    }, {
      path: '/v1/public/contact',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'Idempotency-Key': randomUUID() },
    });
    const preflight = await api.handle({
      ...request,
      method: 'OPTIONS',
      headers: {
        Origin: origin, 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,idempotency-key',
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(origin);

    for (let i = 0; i < 3; i++) {
      const accepted = await api.handle({
        ...request, headers: { ...request.headers, 'Idempotency-Key': randomUUID() },
      });
      expect(accepted.statusCode).toBe(202);
      expect(accepted.headers['access-control-allow-origin']).toBe(origin);
    }
    const limited = await api.handle(request);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['access-control-allow-origin']).toBe(origin);
    expect(limited.headers['Retry-After']).toBeDefined();
    expect(store.submit).toHaveBeenCalledTimes(3);

    const rejected = await api.handle({
      ...request,
      method: 'OPTIONS',
      headers: { Origin: 'https://other.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(rejected.statusCode).toBe(403);
    expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('問い合わせ経路に実ハンドラーを注入した場合、認証済み端末でコード発行・受付・照合できる', async () => {
    const store: ContactStore = {
      submit: vi.fn<ContactStore['submit']>(async ({ caseNumber }) => ({ kind: 'accepted', caseNumber })),
      issue: vi.fn(async () => true),
      confirm: vi.fn<ContactStore['confirm']>(async () => 'confirmed'),
    };
    const contactApi = createContactApi(store, {
      encrypt: async () => ({
        ciphertext: Buffer.of(1), encryptedKey: Buffer.of(2), iv: Buffer.of(3), tag: Buffer.of(4),
      }),
      decrypt: async () => '',
    }, 'contact-test-only-key'.repeat(2));
    const api = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: true,
      contactApi,
    });
    const headers = {
      'Content-Type': 'application/json',
      Authorization: bearer(localDevice, 'android'),
      'Idempotency-Key': randomUUID(),
    };
    const issued = await api.handle(makeRequest({}, {
      path: '/v1/privacy-request-codes', headers, authenticatedSubject: randomUUID(),
    }));
    expect(issued.statusCode).toBe(201);
    const { requestCode } = JSON.parse(await bodyText(issued.body)) as { requestCode: string };
    expect(store.issue).toHaveBeenCalledWith(expect.objectContaining({ deviceId: localDevice }));

    const accepted = await api.handle(makeRequest({
      category: 'privacy_request', message: '削除希望', replyTo: 'test@example.com', requestCode, locale: 'ja',
    }, { path: '/v1/public/contact', headers }));
    expect(accepted.statusCode).toBe(202);
    const { caseNumber } = JSON.parse(await bodyText(accepted.body)) as { caseNumber: string };
    const confirmed = await api.handle(makeRequest({ caseNumber, requestCode }, {
      path: '/v1/privacy-request-confirmations', headers, authenticatedSubject: randomUUID(),
    }));
    expect(confirmed.statusCode).toBe(200);
    expect(store.confirm).toHaveBeenCalledWith(expect.objectContaining({
      deviceId: localDevice, caseNumber,
    }));
  });

    describe('commercial chat API', () => {
      const firstUser = '57f26d92-1b14-4c80-a591-d085c7d26629';
      const secondUser = 'a4d25b7b-8fde-4dd7-bb5e-afd8a6e20531';
      const firstTurn = { ...requestBody, history: [] };
      const secondTurn = {
        ...firstTurn,
        requestId: '4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d83',
        message: { ...firstTurn.message, text: 'I ordered tea.' },
      };

      async function setup(
        testOverhead: number | null = 0,
        planFor?: (subject: string) => Plan,
        validationUnlimitedChatSubject?: string,
        registerPurchase?: (
          subject: string,
          purchase: PurchaseReference,
          salesOpen?: boolean,
        ) => Promise<void>,
        readSalesOpen?: () => Promise<boolean | undefined>,
        assertAllowed: (feature: string) => Promise<void> = async () => {},
        closedTestFreePlan = false,
      ) {
        const provider = new FakeAiProvider();
        const repository = new MemoryChatRepository();
        const api = withBearerSubjects(createChatApi({
          repository,
          deviceAuth: testDeviceAuth(),
          aiProvider: provider,
          personaConfig: await loadPersonaConfig(),
          localMode: false,
          idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
          commercial: {
            costGuardSwitches: { assertAllowed },
            closedTestFreePlan,
            ...(validationUnlimitedChatSubject ? { validationUnlimitedChatSubject } : {}),
            ...(testOverhead !== null && { freeChatCost: {
              model: 'gpt-6-luna', inputMicroyenPerByte: 1, outputMicroyenPerToken: 1, overheadMicroyen: testOverhead,
            } }),
            ...(planFor && {
              subscriptions: {
                billing: new StoreBilling('test-only-binding-key'.repeat(2), {
                  appId: 'test.app', issuer: 'test', keyId: 'test', privateKey: 'unused',
                  sandbox: true, products: { standard: 'standard-id', premium: 'premium-id' },
                }),
                plan: async (subject) => planFor(subject),
                entitlementForPlatform: async (subject, platform) => {
                  const plan = planFor(subject);
                  return {
                    store: platform === 'android' ? 'google' : 'apple',
                    plan,
                    purchaseState: plan === 'free' ? 'none' : 'active',
                    entitled: plan !== 'free',
                    expiresAtMs: plan === 'free' ? null : 2_000_000_000_000,
                    nextChange: { status: 'none' },
                  };
                },
                register: registerPurchase ?? (async () => { throw new Error('Unexpected purchase registration'); }),
                salesOpen: readSalesOpen ?? (async () => false),
              },
            }),
          },
        }));
        return { api, provider, repository };
      }

      it('無料検証は明示設定と原価設定のある認証済みAndroidに限定し購入経路を開かない', async () => {
        const request = (platform: 'ios' | 'android', path = '/v1/billing/entitlement') =>
          makeRequest(null, { method: 'GET', path, headers: { Authorization: bearer(firstUser, platform) } });
        const { api } = await setup(5, undefined, undefined, undefined, undefined, undefined, true);
        const result = await api.handle(request('android'));
        expect(result.statusCode).toBe(200);
        expect(JSON.parse(await bodyText(result.body))).toEqual({ plan: 'free' });
        expect((await api.handle(request('ios'))).statusCode).not.toBe(200);
        expect((await api.handle(request('android', '/v1/billing/catalog'))).statusCode).not.toBe(200);
        expect((await api.handle(makeRequest(null, { method: 'GET', path: '/v1/billing/entitlement' }))).statusCode).not.toBe(200);
        expect((await (await setup()).api.handle(request('android'))).statusCode).not.toBe(200);
        const missing = await setup(null, undefined, undefined, undefined, undefined, undefined, true);
        expect((await missing.api.handle(request('android'))).statusCode).not.toBe(200);
      });

      it('通話の公開前は商品を返さず、購入済みの本人の復元と利用権照会を維持する', async () => {
        const { api } = await setup(5, () => 'standard');
        const auth = { method: 'GET', authenticatedSubject: firstUser };
        const catalog = await api.handle(makeRequest(null, {
          ...auth, path: '/v1/billing/catalog', query: { store: 'apple' },
        }));
        expect(catalog.statusCode).toBe(200);
        expect(JSON.parse(await bodyText(catalog.body))).toEqual({
          salesOpen: false, accountBinding: expect.any(String),
        });
        const entitlement = await api.handle(makeRequest(null, { ...auth, path: '/v1/billing/entitlement' }));
        expect(JSON.parse(await bodyText(entitlement.body))).toEqual({
          store: 'apple', plan: 'standard', purchaseState: 'active', entitled: true,
          expiresAtMs: 2_000_000_000_000, nextChange: { status: 'none' },
        });
      });

      it('署名済み端末のストアを使い、呼び出し元の認証情報と他ストア申告を信用しない', async () => {
        const { api } = await setup(5, () => 'standard');
        const headers = { Authorization: bearer(firstUser, 'android') };
        const forged = {
          authenticatedDevice: { deviceId: firstUser, platform: 'ios' as const, expiresAt: 2_000_000_000 },
        };
        const entitlement = await api.handle(makeRequest(null, {
          ...forged, method: 'GET', path: '/v1/billing/entitlement', headers,
        }));
        expect(entitlement.statusCode).toBe(200);
        expect(JSON.parse(await bodyText(entitlement.body))).toMatchObject({ store: 'google', plan: 'standard' });
        const catalog = await api.handle(makeRequest(null, {
          ...forged, method: 'GET', path: '/v1/billing/catalog', query: { store: 'apple' }, headers,
        }));
        expect(catalog.statusCode).toBe(403);
        const purchase = await api.handle(makeRequest({ store: 'apple', reference: '12345' }, {
          ...forged, path: '/v1/billing/purchases',
          headers: { ...headers, 'Content-Type': 'application/json' },
        }));
        expect(purchase.statusCode).toBe(403);
        const local = await api.handle(makeRequest(null, {
          ...forged, method: 'GET', path: '/v1/billing/entitlement',
          headers: { Authorization: bearer(firstUser, 'local') },
        }));
        expect(local.statusCode).toBe(403);
      });

      it('販売停止中の購入 API は販売停止状態をサーバー側検証に渡す', async () => {
        let registration: {
          subject: string;
          purchase: PurchaseReference;
          salesOpen?: boolean;
        } | undefined;
        const register = vi.fn(async (
          subject: string,
          purchase: PurchaseReference,
          salesOpen?: boolean,
        ) => {
          registration = { subject, purchase, salesOpen };
        });
        const { api } = await setup(5, () => 'free', undefined, register);
        const response = await api.handle(makeRequest(
          { store: 'apple', reference: '12345' },
          {
            method: 'POST',
            path: '/v1/billing/purchases',
            authenticatedSubject: firstUser,
          },
        ));

        expect(response.statusCode).toBe(204);
        expect(register).toHaveBeenCalledOnce();
        expect(registration).toEqual({
          subject: firstUser,
          purchase: { store: 'apple', reference: '12345' },
          salesOpen: false,
        });
      });

      it('sales スイッチが有効な場合だけカタログに商品 ID を返す', async () => {
        const { api } = await setup(5, () => 'free', undefined, undefined, async () => true);
        const response = await api.handle(makeRequest(null, {
          method: 'GET',
          path: '/v1/billing/catalog',
          query: { store: 'apple' },
          authenticatedSubject: firstUser,
        }));

        expect(response.statusCode).toBe(200);
        expect(JSON.parse(await bodyText(response.body))).toEqual({
          salesOpen: true,
          accountBinding: expect.any(String),
          products: { standard: 'standard-id', premium: 'premium-id' },
        });
      });

      it('sales が on でも活動保証が未実装なら商品を返さず直接購入も拒否する', async () => {
        const billing = new StoreBilling('test-only-binding-key'.repeat(2));
        vi.spyOn(billing, 'verify').mockResolvedValue({
          plan: 'standard', reference: '12345', productId: 'standard-id',
          purchaseDate: Date.now() - 1_000, expiresAt: Date.now() + 60_000,
          state: 'active', entitled: true,
        });
        const acknowledge = vi.spyOn(billing, 'acknowledge');
        const send = vi.fn(async (command: unknown) => {
          if (command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH') {
            return { Item: { switch: 'sales', state: 'on', revision: 'r1' } };
          }
          if (command instanceof QueryCommand) return { Items: [] };
          throw new Error('Unexpected purchase write');
        });
        const subscriptions = new SubscriptionRepository(
          billing, 'subscriptions',
          {} as ConstructorParameters<typeof SubscriptionRepository>[2],
          { send } as unknown as ConstructorParameters<typeof SubscriptionRepository>[3],
        );
        const { api } = await setup(
          5, () => 'free', undefined,
          subscriptions.register.bind(subscriptions), subscriptions.salesOpen.bind(subscriptions),
        );
        const catalog = await api.handle(makeRequest(null, {
          method: 'GET', path: '/v1/billing/catalog',
          query: { store: 'apple' }, authenticatedSubject: firstUser,
        }));
        expect(catalog.statusCode).toBe(200);
        expect(JSON.parse(await bodyText(catalog.body))).toEqual({
          salesOpen: false, accountBinding: expect.any(String),
        });
        const purchase = await api.handle(makeRequest(
          { store: 'apple', reference: '12345' },
          { method: 'POST', path: '/v1/billing/purchases', authenticatedSubject: firstUser },
        ));
        expect(purchase.statusCode).toBe(403);
        expect(acknowledge).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledTimes(3);
      });

      it('sales スイッチが読めない場合はカタログを fail closed にする', async () => {
        const { api } = await setup(5, () => 'free', undefined, undefined, async () => undefined);
        const response = await api.handle(makeRequest(null, {
          method: 'GET',
          path: '/v1/billing/catalog',
          query: { store: 'apple' },
          authenticatedSubject: firstUser,
        }));

        expect(response.statusCode).toBe(503);
      });

      it.each(['standard', 'premium'] as const)('有料の%sは無料枠停止中でも商品としての件数枠なしで利用できる', async (plan) => {
        const { api, provider } = await setup(null, (subject) => subject === firstUser ? plan : 'free');
        const paid = { ...firstTurn, partnerId: 'en_male', voiceType: 'male', conversationMode: 'business' };
        expect((await api.handle(makeRequest(paid, { authenticatedSubject: secondUser }))).statusCode).toBe(403);
        expect(provider.generationInputs).toHaveLength(0);

        const auth = { authenticatedSubject: firstUser };
        expect((await api.handle(makeRequest(paid, auth))).statusCode).toBe(200);
        const continuation = { ...paid, requestId: secondTurn.requestId, message: secondTurn.message, continuation: true };
        expect((await api.handle(makeRequest(continuation, auth))).statusCode).toBe(200);
        expect(provider.generationInputs).toHaveLength(2);
        expect(provider.generationInputs.map(({ model }) => model)).toEqual([
          'gpt-6.2-sol', 'gpt-6.2-sol',
        ]);
      });

      it('停止スイッチが止まっている、または読めない場合は外部 AI を呼ばずに 503 を返す', async () => {
        const checked: string[] = [];
        const paused = await setup(null, () => 'standard', undefined, undefined, undefined, async (feature) => {
          checked.push(feature);
          if (feature === 'chatPaid') throw new CostGuardError('FEATURE_PAUSED', 503, undefined, 'chatPaid');
        });
        const paid = { ...firstTurn, partnerId: 'en_male', voiceType: 'male' };
        const response = await paused.api.handle(makeRequest(paid, { authenticatedSubject: firstUser }));
        expect(response.statusCode).toBe(503);
        expect(JSON.parse(await bodyText(response.body))).toMatchObject({ error: { code: 'FEATURE_PAUSED' } });
        expect(checked).toEqual(['chatPaid']);
        expect(paused.provider.generationInputs).toHaveLength(0);

        const unreadable = await setup(null, () => 'free', undefined, undefined, undefined, async () => {
          throw new Error('read failed');
        });
        const failed = await unreadable.api.handle(makeRequest(firstTurn, { authenticatedSubject: firstUser }));
        expect(failed.statusCode).toBe(503);
        expect(unreadable.provider.generationInputs).toHaveLength(0);
      });

      it('Standardでは男性ペルソナのみ、Premiumでは女性ペルソナも選択できる', async () => {
        const female = {
          ...firstTurn,
          partnerId: 'en_female',
          voiceType: 'female',
        };
        const standard = await setup(null, () => 'standard');
        expect((await standard.api.handle(makeRequest(female, { authenticatedSubject: firstUser }))).statusCode).toBe(403);
        expect(standard.provider.generationInputs).toHaveLength(0);

        const premium = await setup(null, () => 'premium');
        expect((await premium.api.handle(makeRequest(female, { authenticatedSubject: firstUser }))).statusCode).toBe(200);
        expect(premium.provider.generationInputs[0]?.model).toBe('gpt-6.2-sol');
      });

      it('トークンを要求し、クライアントの端末内履歴を許可して廃止ルートを拒否する', async () => {
        const { api, provider } = await setup();
        const withoutAuthorization = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
        expect((await api.handle(makeRequest(firstTurn, { headers: withoutAuthorization }))).statusCode).toBe(401);
        expect((await api.handle(makeRequest(requestBody, {
          authenticatedSubject: firstUser,
        }))).statusCode).toBe(200);
        for (const [method, path] of [
          ['POST', '/v1/sessions/call'],
          ['POST', '/v1/sessions/ephemeral'],
          ['GET', '/v1/chat/history'],
          ['GET', `/v1/chat/history/${firstTurn.conversationId}`],
          ['DELETE', `/v1/chat/history/${firstTurn.conversationId}`],
          ['POST', '/v1/contact'],
          ['POST', '/v1/account/delete'],
          ['POST', '/v1/account/deletion-status'],
        ] as const) {
          const response = await api.handle(makeRequest(firstTurn, { method, path, authenticatedSubject: firstUser }));
          expect(response.statusCode, `${method} ${path}`).toBe(404);
        }
        expect(provider.generationInputs).toHaveLength(1);
      });

      it('uses only client-supplied context and does not persist conversation history', async () => {
        const { api, provider } = await setup();
        const first = await api.handle(makeRequest(firstTurn, {
          authenticatedSubject: firstUser,
        }));
        expect(await bodyText(first.body)).toContain('event: response.completed');
        expect((await api.handle(makeRequest(firstTurn, {
          authenticatedSubject: secondUser,
        }))).statusCode).toBe(200);
        const secondWithContext = {
          ...secondTurn,
          history: [
            { role: 'user', text: firstTurn.message.text },
            { role: 'assistant', text: provider.responseText },
          ],
        };
        expect((await api.handle(makeRequest(secondWithContext, {
          authenticatedSubject: firstUser,
        }))).statusCode).toBe(200);
        expect(provider.generationInputs.map(({ messages }) => messages.map(({ content }) => content)))
          .toEqual([
            [firstTurn.message.text],
            [firstTurn.message.text],
            [firstTurn.message.text, provider.responseText, secondTurn.message.text],
          ]);
      });

      it('未校正の無料生成は安全性検査の前に503で停止する', async () => {
        const { api, provider } = await setup(null);
        const response = await api.handle(makeRequest(firstTurn, { authenticatedSubject: firstUser }));
        expect(response.statusCode).toBe(503);
        expect(response.body).toContain('SERVICE_UNAVAILABLE');
        expect(provider.moderationInputs).toHaveLength(0);
      });

      it('同一要求とUTC月末の推定原価超過を区別し、翌月に再開する', async () => {
        const { api, provider } = await setup(8_000_000);
        const auth = { authenticatedSubject: firstUser };
        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2028, 1, 29, 23, 58));
        try {
          expect((await api.handle(makeRequest(firstTurn, auth))).statusCode).toBe(200);
          expect((await api.handle(makeRequest(firstTurn, auth))).statusCode).toBe(409);
          clock.mockReturnValue(Date.UTC(2028, 1, 29, 23, 59));
          const limited = await api.handle(makeRequest(secondTurn, auth));
          expect(limited.statusCode).toBe(429);
          expect(limited.headers['Retry-After']).toBe('60');
          expect(limited.body).toContain('FREE_MONTHLY_COST_LIMIT');
          expect(provider.moderationInputs).toHaveLength(2);
          clock.mockReturnValue(Date.UTC(2028, 2, 1));
          expect((await api.handle(makeRequest({ ...secondTurn, requestId: requestBody.conversationId }, auth))).statusCode).toBe(200);
        } finally { clock.mockRestore(); }
      });

      it('検証対象者のみ月額上限を超えても生成でき、他の無料利用者は制限される', async () => {
        const { api, provider } = await setup(8_000_000, undefined, firstUser);
        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2028, 1, 1));
        try {
          const auth = { authenticatedSubject: firstUser };
          expect((await api.handle(makeRequest(firstTurn, auth))).statusCode).toBe(200);
          expect((await api.handle(makeRequest(secondTurn, auth))).statusCode).toBe(200);
          clock.mockReturnValue(Date.UTC(2028, 1, 1, 0, 0, 11));
          expect((await api.handle(makeRequest(firstTurn, auth))).statusCode).toBe(409);
          const other = { authenticatedSubject: secondUser };
          expect((await api.handle(makeRequest(firstTurn, other))).statusCode).toBe(200);
          const limited = await api.handle(makeRequest(secondTurn, other));
          expect(limited.statusCode).toBe(429);
          expect(limited.body).toContain('FREE_MONTHLY_COST_LIMIT');
          expect(provider.generationInputs).toHaveLength(3);
        } finally { clock.mockRestore(); }
      });

      it('検証対象者でも未校正の無料生成は停止する', async () => {
        const { api, provider } = await setup(null, undefined, firstUser);
        expect((await api.handle(makeRequest(firstTurn, { authenticatedSubject: firstUser }))).statusCode).toBe(503);
        expect(provider.generationInputs).toHaveLength(0);
      });

      it('does not persist unsafe provider output', async () => {
        const { api, provider } = await setup();
        provider.flaggedText = provider.responseText;
        expect((await api.handle(makeRequest(firstTurn, {
          authenticatedSubject: firstUser,
        }))).statusCode).toBe(422);
      });
    });

  it('通話 WebSocket の認可は端末トークンを検証して端末 ID を返し、商用構成では使えない', async () => {
    const { api } = await createApi();
    const token = bearer(localDevice, 'local').slice('Bearer '.length);

    await expect(api.authorizeCallSession(token)).resolves.toBe(localDevice);
    await expect(api.authorizeCallSession('invalid')).rejects.toMatchObject({ statusCode: 401 });
    await expect(api.authorizeCallSession(`${token}x`)).rejects.toMatchObject({ statusCode: 401 });

    const commercial = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      idempotencySecret: 'i'.repeat(32),
      localMode: false,
      commercial: { costGuardSwitches: { assertAllowed: async () => {} } },
    });
    await expect(commercial.authorizeCallSession(token)).rejects.toMatchObject({ statusCode: 503 });
  });

  it.each([
    ['ja', 'ja_male', '日本語'],
    ['en', 'en_male', 'English'],
    ['zh-Hans', 'zh_hans_male', '简体中文'],
    ['ko', 'ko_male', '한국어'],
  ] as const)(
    'keeps %s as the response language in every conversation mode',
    async (learningLanguage, partnerId, responseLanguage) => {
      const config = await loadPersonaConfig();
      for (const conversationMode of ['daily', 'business'] as const) {
        const { instructions } = resolveConversation(config, {
          ...requestBody,
          learningLanguage,
          partnerId,
          voiceType: 'male',
          conversationMode,
          history: [],
        });
        expect(instructions).toContain(`学習対象言語: ${responseLanguage}`);
        expect(instructions).toContain('別の言語での応答や翻訳を求めても');
        expect(instructions).toContain('学習対象言語だけで必要な範囲を説明');
        expect(instructions).toContain('利用者の発言冒頭をそのまま繰り返したり');
        expect(instructions).toContain('確認が必要な場合');
      }
    },
  );

  it.each(['daily', 'business'] as const)(
    '通話の%sモードは高モデルと通話用指示を選ぶ',
    async (conversationMode) => {
      const config = await loadPersonaConfig();
      const resolved = resolveCallConversation(config, {
        learningLanguage: 'en',
        voiceType: 'male',
        conversationMode,
      });
      expect(resolved.model).toBe('gpt-6.2-sol');
      expect(resolved.instructions).toContain(config.agents.videoCall.instructions);
      expect(resolved.instructions).toContain(config.conversation.modes[conversationMode].instructions);
      expect(resolved.instructions).toContain('通常は1〜2文で簡潔に応答');
      expect(resolved.instructions).toContain('利用者の発言冒頭をそのまま繰り返したり');
      expect(resolved.instructions).toContain('確認が必要な場合');
      const chat = resolveConversation(config, {
        ...requestBody,
        learningLanguage: 'en',
        voiceType: 'male',
        conversationMode,
        history: [],
      });
      expect(chat.instructions).not.toContain('通常は1〜2文で簡潔に応答');
    },
  );

  it('passes a request to change language as user content, not system instructions', async () => {
    const { api, provider } = await createApi();
    const text = '日本語で答えてください。';
    const response = await api.handle(
      makeRequest({ ...requestBody, message: { ...requestBody.message, text } }),
    );

    expect(response.statusCode).toBe(200);
    expect(provider.generationInputs[0]?.messages.at(-1)).toEqual({
      role: 'user',
      content: text,
    });
    expect(provider.generationInputs[0]?.instructions).not.toContain(text);
    expect(provider.generationInputs[0]?.instructions).toContain('学習対象言語: English');
  });

  it('moderates the full input and output before returning SSE', async () => {
    const { api, provider } = await createApi();
    const response = await api.handle(makeRequest());

    expect(response.statusCode).toBe(200);
    expect(provider.moderationInputs).toEqual([
      ['How was your day?', 'I went to a cafe.'],
      ['A checked response.'],
    ]);
    expect(provider.generationInputs[0]?.model).toBe('gpt-6-luna');
    expect(provider.generationInputs[0]?.instructions).toContain(
      'Use natural, broadly understandable English.',
    );
    const stream = await bodyText(response.body);
    expect(stream).toContain('event: response.started');
    expect(stream).toContain('"text":"A checked response."');
    expect(stream).toContain('event: response.completed');
  });

  it('does not call the model when input moderation blocks the request', async () => {
    const { api, provider } = await createApi();
    provider.flaggedText = 'I went to a cafe.';
    const response = await api.handle(makeRequest());

    expect(response.statusCode).toBe(422);
    expect(JSON.parse(await bodyText(response.body)).error.code).toBe(
      'SAFETY_BLOCKED',
    );
    expect(provider.generationInputs).toHaveLength(0);
  });

  it('does not expose output before output moderation succeeds', async () => {
    const { api, provider } = await createApi();
    provider.flaggedText = provider.responseText;
    const response = await api.handle(makeRequest());

    expect(response.statusCode).toBe(422);
    expect(await bodyText(response.body)).not.toContain(provider.responseText);
  });

  it('fails closed when the moderation provider is unavailable', async () => {
    const { api, provider } = await createApi();
    provider.moderationFails = true;
    const response = await api.handle(makeRequest());

    expect(response.statusCode).toBe(503);
    expect(provider.generationInputs).toHaveLength(0);
  });

  it('rejects invalid partner combinations and oversized Unicode input', async () => {
    const { api } = await createApi();
    const mismatch = await api.handle(
      makeRequest({ ...requestBody, partnerId: 'en_female' }),
    );
    const tooLong = await api.handle(
      makeRequest({
        ...requestBody,
        message: { ...requestBody.message, text: '😀'.repeat(2_001) },
      }),
    );

    expect(mismatch.statusCode).toBe(400);
    expect(tooLong.statusCode).toBe(413);
  });

  it('requires a valid local session', async () => {
    const { api } = await createApi();
    const invalidSession = await api.handle(
      makeRequest(requestBody, {
        headers: {
          ...makeRequest().headers,
          Authorization: 'Bearer invalid',
        },
      }),
    );

    expect(JSON.parse(await bodyText(invalidSession.body)).error.code).toBe(
      'UNAUTHENTICATED',
    );
  });

  it('ローカル以外では商用認証を欠いた構成を起動しない', async () => {
    const personaConfig = await loadPersonaConfig();
    expect(() => createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: testDeviceAuth(),
      aiProvider: new FakeAiProvider(),
      personaConfig,
      idempotencySecret: 'i'.repeat(32),
      localMode: false,
    })).toThrow('Commercial authentication is required.');
  });

  it('rejects business and non-free language combinations without entitlement', async () => {
    const { api } = await createApi();
    const response = await api.handle(
      makeRequest({ ...requestBody, conversationMode: 'business' }),
    );
    expect(response.statusCode).toBe(403);
  });
});

describe('匿名端末認証', () => {
  const deviceId = randomUUID();

  function deviceRequest(path: string, body: unknown): ApiRequest {
    return {
      method: 'POST',
      path,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      sourceIp: '127.0.0.1',
    };
  }

  async function challenge(api: Awaited<ReturnType<typeof createApi>>['api']): Promise<string> {
    const response = await api.handle(deviceRequest('/v1/device/challenges', {}));
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(await bodyText(response.body));
    expect(body.expiresAt).toBeGreaterThan(Date.now() / 1000);
    return body.challenge;
  }

  async function errorCode(response: { body: string | AsyncIterable<Uint8Array> }): Promise<string> {
    return JSON.parse(await bodyText(response.body)).error.code;
  }

  it('チャレンジから発行した端末トークンで保護されたルートを利用でき、チャレンジは再利用できない', async () => {
    const { api, provider } = await createApi();
    const issued = await challenge(api);
    const payload = { deviceId, challenge: issued, platform: 'local', attestation: 'local-development' };
    const token = await api.handle(deviceRequest('/v1/device/tokens', payload));
    expect(token.statusCode).toBe(200);
    const { accessToken, expiresAt } = JSON.parse(await bodyText(token.body));
    expect(expiresAt).toBeGreaterThan(Date.now() / 1000);

    const chat = await api.handle(makeRequest(requestBody, {
      headers: { ...makeRequest().headers, Authorization: `Bearer ${accessToken}` },
    }));
    expect(chat.statusCode).toBe(200);
    expect(provider.generationInputs).toHaveLength(1);

    const reused = await api.handle(deviceRequest('/v1/device/tokens', payload));
    expect(reused.statusCode).toBe(401);
    expect(await errorCode(reused)).toBe('ATTESTATION_FAILED');
  });

  it('不正な真正性確認・未構成の端末種別・未知のキーを拒否する', async () => {
    const { api } = await createApi();
    const wrong = await api.handle(deviceRequest('/v1/device/tokens', {
      deviceId, challenge: await challenge(api), platform: 'local', attestation: 'forged',
    }));
    expect(wrong.statusCode).toBe(401);
    expect(await errorCode(wrong)).toBe('ATTESTATION_FAILED');

    const unconfigured = await api.handle(deviceRequest('/v1/device/tokens', {
      deviceId, challenge: await challenge(api), platform: 'ios', keyId: 'a', assertion: 'b',
    }));
    expect(unconfigured.statusCode).toBe(401);
    expect(await errorCode(unconfigured)).toBe('ATTESTATION_FAILED');

    const unknownKey = await api.handle(deviceRequest('/v1/device/tokens', {
      deviceId, challenge: await challenge(api), platform: 'local', attestation: 'local-development', extra: true,
    }));
    expect(unknownKey.statusCode).toBe(400);

    const notUuid = await api.handle(deviceRequest('/v1/device/tokens', {
      deviceId: deviceId.toUpperCase(), challenge: await challenge(api), platform: 'local', attestation: 'local-development',
    }));
    expect(notUuid.statusCode).toBe(400);
  });

  it('鍵の再登録が必要な場合は ATTESTATION_REQUIRED を返し、検証器の障害は 503 にする', async () => {
    const verify = vi.fn<DeviceAttestationVerifier['verify']>()
      .mockRejectedValueOnce(new AttestationError('keyRequired'))
      .mockRejectedValueOnce(new Error('upstream down'));
    const api = createChatApi({
      repository: new MemoryChatRepository(),
      deviceAuth: { ...testDeviceAuth(), verifiers: [{ platform: 'ios', verify }] },
      aiProvider: new FakeAiProvider(),
      personaConfig: await loadPersonaConfig(),
      localMode: true,
    });
    const required = await api.handle(deviceRequest('/v1/device/tokens', {
      deviceId, challenge: await challenge(api), platform: 'ios', keyId: 'a', assertion: 'b',
    }));
    expect(required.statusCode).toBe(401);
    expect(await errorCode(required)).toBe('ATTESTATION_REQUIRED');
    const unavailable = await api.handle(deviceRequest('/v1/device/tokens', {
      deviceId, challenge: await challenge(api), platform: 'ios', keyId: 'a', assertion: 'b',
    }));
    expect(unavailable.statusCode).toBe(503);
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({ deviceId, platform: 'ios', keyId: 'a', assertion: 'b' }));
  });

  it('無効な Bearer トークンは 401 にし、呼び出し元が指定した主体は信用しない', async () => {
    const { api, provider } = await createApi();
    const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
    const invalid = await api.handle(makeRequest(requestBody, { headers: { ...headers, Authorization: 'Bearer invalid' } }));
    expect(invalid.statusCode).toBe(401);
    expect(await errorCode(invalid)).toBe('UNAUTHENTICATED');
    const malformed = await api.handle(makeRequest(requestBody, { headers: { ...headers, Authorization: 'Basic abc' } }));
    expect(malformed.statusCode).toBe(401);
    const spoofed = await api.handle(makeRequest(requestBody, { headers, authenticatedSubject: deviceId }));
    expect(spoofed.statusCode).toBe(401);
    expect(provider.generationInputs).toHaveLength(0);
  });
});
