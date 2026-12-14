import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { ApiError } from '../src/domain/api-error.js';
import { AttestationError, type DeviceAttestationVerifier } from '../src/security/device-attestation.js';
import type { AiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig, resolveCallConversation, resolveConversation } from '../src/integrations/persona-config.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import { MemoryChatRepository, type SavedConversation } from '../src/repositories/chat-repository.js';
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
    describe('commercial chat API', () => {
      const firstUser = '57f26d92-1b14-4c80-a591-d085c7d26629';
      const secondUser = 'a4d25b7b-8fde-4dd7-bb5e-afd8a6e20531';
      const firstTurn = { ...requestBody, history: [] };
      const secondTurn = {
        ...firstTurn,
        requestId: '4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d83',
        message: { ...firstTurn.message, text: 'I ordered tea.' },
      };

      async function setup(testOverhead: number | null = 0, planFor?: (subject: string) => Plan, validationUnlimitedChatSubject?: string) {
        const saved = new Map<string, SavedConversation>();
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
                register: async () => { throw new Error('Unexpected purchase registration'); },
              },
            }),
            conversations: {
              load: async (owner, id) => saved.get(`${owner}:${id}`),
              save: async (owner, id, conversation) => {
                saved.set(`${owner}:${id}`, conversation);
              },
            },
          },
        }));
        return { api, provider, saved, repository };
      }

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
        expect(JSON.parse(await bodyText(entitlement.body))).toEqual({ plan: 'standard' });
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

      it('端末トークンのない要求、クライアント履歴、廃止したルートを拒否する', async () => {
        const { api, provider } = await setup();
        const withoutAuthorization = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
        expect((await api.handle(makeRequest(firstTurn, { headers: withoutAuthorization }))).statusCode).toBe(401);
        expect((await api.handle(makeRequest(requestBody, {
          authenticatedSubject: firstUser,
        }))).statusCode).toBe(400);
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
        expect(provider.generationInputs).toHaveLength(0);
      });

      it('reuses saved context only for the same authenticated user', async () => {
        const { api, provider } = await setup();
        const first = await api.handle(makeRequest(firstTurn, {
          authenticatedSubject: firstUser,
        }));
        expect(await bodyText(first.body)).toContain('event: response.completed');
        expect((await api.handle(makeRequest(firstTurn, {
          authenticatedSubject: secondUser,
        }))).statusCode).toBe(200);
        expect((await api.handle(makeRequest(secondTurn, {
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
        const { api, provider, saved } = await setup();
        provider.flaggedText = provider.responseText;
        expect((await api.handle(makeRequest(firstTurn, {
          authenticatedSubject: firstUser,
        }))).statusCode).toBe(422);
        expect(saved.size).toBe(0);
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
      commercial: { conversations: { load: async () => undefined, save: async () => undefined } },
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
