import { describe, expect, it, vi } from 'vitest';
import { createChatApi as createRawChatApi, type ApiRequest, type ChatApiDependencies } from '../src/handlers/chat-api.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import type { AiProvider } from '../src/integrations/openai-client.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import { MemoryCallRepository } from '../src/repositories/call-repository.js';
import { MemoryChatRepository, type SavedConversation } from '../src/repositories/chat-repository.js';
import { testDeviceAuth, withBearerSubjects } from './support/device-auth.js';

const createChatApi = (dependencies: ChatApiDependencies) => withBearerSubjects(createRawChatApi(dependencies));

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';
const other = 'a4d25b7b-8fde-4dd7-bb5e-afd8a6e20531';
const callId = 'a4d25b7b-8fde-4dd7-bb5e-afd8a6e20532';
const conversationId = '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570';
const requestId = '4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d82';
const settings = { conversationId, partnerId: 'en_male', learningLanguage: 'en', voiceType: 'male', conversationMode: 'daily' };
const turn = {
  ...settings,
  requestId,
  message: { id: requestId, text: 'Hello' },
  history: [] as { role: 'user' | 'assistant'; text: string }[],
};
const now = () => Math.floor(Date.now() / 1000);

function request(path: string, body: unknown, user = subject): ApiRequest {
  return {
    method: 'POST', path, body: JSON.stringify(body),
    sourceIp: '127.0.0.1', authenticatedSubject: user,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
  };
}

async function setup(options: { plan?: Plan; cost?: number | null; flagged?: string } = {}) {
  const calls = new MemoryCallRepository();
  const repository = new MemoryChatRepository();
  const saved = new Map<string, SavedConversation>();
  const provider = {
    isFlagged: vi.fn(async (texts: readonly string[]) => texts.includes(options.flagged ?? 'never')),
    generate: vi.fn<AiProvider['generate']>(async () => 'Safe answer'),
  };
  let plan: Plan = options.plan ?? 'premium';
  const dependencies: ChatApiDependencies & { commercial: NonNullable<ChatApiDependencies['commercial']> } = {
    repository,
    deviceAuth: testDeviceAuth(),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    localMode: false,
    idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
    commercial: {
      calls,
      ...(options.cost !== null ? {
        callCost: { model: 'gpt-6.2-sol', inputMicroyenPerByte: 1, outputMicroyenPerToken: 1, overheadMicroyen: options.cost ?? 0 },
      } : {}),
      subscriptions: {
        billing: new StoreBilling('test-only-binding-key'.repeat(2), {
          appId: 'test.app', issuer: 'test', keyId: 'test', privateKey: 'unused',
          sandbox: true, products: { standard: 'standard-id', premium: 'premium-id' },
        }),
        plan: async () => plan,
        register: async () => { throw new Error('Unexpected registration'); },
      },
      userOperations: {
        isBlocked: async () => false,
        report: async () => {},
      },
      conversations: {
        load: async (owner, id) => saved.get(`${owner}:${id}`),
        save: async (owner, id, conversation, _revision, guard) => {
          if (guard && !await calls.isActive(guard.subject, guard.callId, guard.fingerprint, now(), guard.requestId)) {
            throw new Error('Call no longer active');
          }
          saved.set(`${owner}:${id}`, conversation);
        },
      },
    },
  };
  const api = createChatApi(dependencies);
  const start = (value = settings, user = subject) => api.handle(request('/v1/calls', { callId, ...value }, user));
  const generate = (value = turn, user = subject) => api.handle(request(`/v1/calls/${callId}/turns`, value, user));
  return { api, calls, provider, saved, start, generate, dependencies, setPlan: (value: Plan) => { plan = value; } };
}

describe('通話テキスト API', () => {
  it('通話ターンの履歴をチャット会話として保存しない', async () => {
    const { saved, start, generate } = await setup();
    expect((await start()).statusCode).toBe(201);
    expect((await generate()).statusCode).toBe(200);
    expect(saved.size).toBe(0);
  });

  it('通話の診断では本文や識別子を含めず処理時間だけを記録する', async () => {
    const { dependencies } = await setup();
    const onCallTiming = vi.fn<NonNullable<ChatApiDependencies['onCallTiming']>>();
    const api = createChatApi({ ...dependencies, onCallTiming });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    expect((await api.handle(request(`/v1/calls/${callId}/turns`, turn))).statusCode).toBe(200);
    expect(onCallTiming).toHaveBeenCalledOnce();
    const timing = onCallTiming.mock.calls[0]?.[0];
    if (!timing) throw new Error('通話の診断結果がありません。');
    expect(Object.keys(timing).sort()).toEqual([
      'afterModerationMs',
      'beforeModerationMs',
      'generationMs',
      'inputModerationMs',
      'outputModerationMs',
    ]);
    expect(Object.values(timing).every((value) => typeof value === 'number' && value >= 0)).toBe(true);
    expect(JSON.stringify(timing)).not.toContain('Hello');
    expect(JSON.stringify(timing)).not.toContain(subject);
  });

  it('安全性検査で拒否された通話を成功した診断結果として記録しない', async () => {
    const { dependencies } = await setup({ flagged: 'Safe answer' });
    const onCallTiming = vi.fn<NonNullable<ChatApiDependencies['onCallTiming']>>();
    const api = createChatApi({ ...dependencies, onCallTiming });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    expect((await api.handle(request(`/v1/calls/${callId}/turns`, turn))).statusCode).not.toBe(200);
    expect(onCallTiming).not.toHaveBeenCalled();
  });

  it('低推論の検証指定は対象ユーザーの通話だけに適用する', async () => {
    const { dependencies, provider } = await setup();
    const api = createChatApi({
      ...dependencies,
      validationCallLowReasoning: true,
      commercial: { ...dependencies.commercial, validationUnlimitedChatSubject: subject },
    });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    expect((await api.handle(request(`/v1/calls/${callId}/turns`, turn))).statusCode).toBe(200);
    expect(provider.generate).toHaveBeenLastCalledWith(expect.objectContaining({ reasoningEffort: 'low' }));
    expect(provider.isFlagged).toHaveBeenCalledTimes(2);
    expect((await api.handle(request('/v1/chat/responses', { ...turn, requestId: other }))).statusCode).toBe(200);
    expect(provider.generate.mock.lastCall?.[0]).not.toHaveProperty('reasoningEffort');
  });

  it('低推論の検証は無効時と対象外ユーザーには適用しない', async () => {
    for (const [enabled, validationSubject] of [[false, subject], [true, other]] as const) {
      const { dependencies, provider } = await setup();
      const api = createChatApi({
        ...dependencies,
        validationCallLowReasoning: enabled,
        commercial: { ...dependencies.commercial, validationUnlimitedChatSubject: validationSubject },
      });
      expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
      expect((await api.handle(request(`/v1/calls/${callId}/turns`, turn))).statusCode).toBe(200);
      expect(provider.generate.mock.lastCall?.[0]).not.toHaveProperty('reasoningEffort');
    }
  });

  it('通話はチャット履歴を読み込まず、利用権確認後に生成する', async () => {
    const { dependencies, provider } = await setup();
    const load = vi.fn(async () => undefined);
    const callPlan = vi.fn(async (): Promise<Plan> => 'premium');
    const api = createChatApi({
      ...dependencies,
      commercial: {
        ...dependencies.commercial,
        callPlan,
        conversations: { ...dependencies.commercial.conversations, load },
      },
    });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    callPlan.mockClear();
    expect((await api.handle(request(`/v1/calls/${callId}/turns`, turn))).statusCode).toBe(200);
    expect(load).not.toHaveBeenCalled();
    expect(callPlan).toHaveBeenCalledTimes(2);
    expect(provider.generate).toHaveBeenCalledOnce();
  });

  it.each(['load', 'plan'] as const)('通話の%s取得に失敗した場合はモデルを呼ばない', async (failure) => {
    const { dependencies, provider } = await setup();
    let fail = false;
    const callPlan = async (): Promise<Plan> => {
      if (fail && failure === 'plan') throw new Error('test failure');
      return 'premium';
    };
    const load = async () => {
      if (failure === 'load') throw new Error('test failure');
      return undefined;
    };
    const api = createChatApi({
      ...dependencies,
      commercial: {
        ...dependencies.commercial,
        callPlan,
        conversations: { ...dependencies.commercial.conversations, load },
      },
    });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    fail = true;
    const response = await api.handle(request(`/v1/calls/${callId}/turns`, turn));
    if (failure === 'load') {
      expect(response.statusCode).toBe(200);
      expect(provider.generate).toHaveBeenCalledOnce();
    } else {
      expect(response.statusCode).not.toBe(200);
      expect(provider.generate).not.toHaveBeenCalled();
    }
  });

  it('生成後の利用権と通話状態を並行確認し、確認中に終了した通話の応答を返さない', async () => {
    const { dependencies, calls, saved } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const callPlan = vi.fn(async (): Promise<Plan> => {
      if (callPlan.mock.calls.length === 2) await gate;
      return 'premium';
    });
    const originalIsActive = calls.isActive.bind(calls);
    const isActive = vi.spyOn(calls, 'isActive').mockImplementation(async (...args) => {
      if (isActive.mock.calls.length === 2) await gate;
      return originalIsActive(...args);
    });
    const api = createChatApi({
      ...dependencies,
      commercial: { ...dependencies.commercial, callPlan },
    });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    callPlan.mockClear();
    isActive.mockClear();
    const pending = api.handle(request(`/v1/calls/${callId}/turns`, turn));
    try {
      await vi.waitFor(() => {
        expect(callPlan).toHaveBeenCalledTimes(2);
        expect(isActive).toHaveBeenCalledTimes(2);
      });
      await calls.end(subject, callId);
    } finally {
      release();
    }
    expect((await pending).statusCode).toBe(403);
    expect(saved.size).toBe(0);
  });

  it.each(['daily', 'business'] as const)('%s は通話高モデルと端末内の一時履歴を使用する', async (mode) => {
    const { start, generate, provider, saved } = await setup();
    expect((await start({ ...settings, conversationMode: mode })).statusCode).toBe(201);
    const response = await generate({
      ...turn,
      conversationMode: mode,
      history: [
        { role: 'user', text: 'Earlier user message' },
        { role: 'assistant', text: 'Earlier assistant reply' },
      ],
    });
    expect(response.statusCode).toBe(200);
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.2-sol' }));
    expect(provider.isFlagged).toHaveBeenCalledTimes(2);
    expect(provider.generate.mock.lastCall?.[0].messages.map(({ content }) => content)).toEqual([
      'Earlier user message',
      'Earlier assistant reply',
      'Hello',
    ]);
    expect(saved.size).toBe(0);
  });

  it('認可・校正・所有者・通話設定を検証する', async () => {
    const free = await setup({ plan: 'free' });
    expect((await free.start()).statusCode).toBe(403);
    const standard = await setup({ plan: 'standard' });
    expect((await standard.start()).statusCode).toBe(403);
    const disabled = await setup({ cost: null });
    expect((await disabled.start()).statusCode).toBe(503);
    const { api, start, generate, provider } = await setup();
    const unauthenticated = { ...request('/v1/calls', { callId, ...settings }), authenticatedSubject: undefined };
    expect((await api.handle(unauthenticated)).statusCode).toBe(401);
    expect((await start()).statusCode).toBe(201);
    expect((await generate(turn, other)).statusCode).toBe(404);
    expect((await generate({ ...turn, conversationMode: 'business' })).statusCode).toBe(404);
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('通話モデルと原価校正が一致しなければ通話を開始しない', async () => {
    const { dependencies, provider } = await setup();
    const api = createChatApi({
      ...dependencies,
      commercial: {
        ...dependencies.commercial,
        callCost: { model: 'gpt-6.1-terra', inputMicroyenPerByte: 1, outputMicroyenPerToken: 1, overheadMicroyen: 0 },
      },
    });
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(503);
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('チャット API 統合時は課金未導入でも検証ユーザーだけ通話でき、月間上限を受けない', async () => {
    const { dependencies } = await setup({ cost: 200_000_000 });
    const api = createChatApi({
      ...dependencies,
      commercial: {
        ...dependencies.commercial,
        subscriptions: undefined,
        validationUnlimitedChatSubject: subject,
        callPlan: async (user) => user === subject ? 'premium' : 'free',
      },
    });
    const access = { ...request('/v1/validation/call-access', {}), method: 'GET' };
    expect((await api.handle(access)).statusCode).toBe(200);
    expect((await api.handle({ ...access, authenticatedSubject: other })).statusCode).toBe(403);
    expect((await api.handle({ ...access, authenticatedSubject: undefined })).statusCode).toBe(401);
    expect((await api.handle(request('/v1/calls', { callId, ...settings }, other))).statusCode).toBe(403);
    expect((await api.handle(request('/v1/calls', { callId, ...settings }))).statusCode).toBe(201);
    expect((await api.handle(request(`/v1/calls/${callId}/turns`, turn))).statusCode).toBe(200);
    const unconfigured = await setup();
    expect((await unconfigured.api.handle(access)).statusCode).toBe(404);
  });

  it('同一開始は冪等、同じ通話 ID の設定変更と別の同時開始を拒否する', async () => {
    const { api, start } = await setup();
    expect((await start()).statusCode).toBe(201);
    expect((await start()).statusCode).toBe(201);
    expect((await start({ ...settings, conversationMode: 'business' })).statusCode).toBe(409);
    expect((await api.handle(request('/v1/calls', { ...settings, callId: other }))).statusCode).toBe(409);
  });

  it('通話開始の短時間制限に達しても終了できる', async () => {
    const { api, start } = await setup();
    for (let count = 0; count < 5; count++) {
      expect((await start()).statusCode).toBe(201);
    }
    expect((await start()).statusCode).toBe(429);
    expect((await api.handle(request(`/v1/calls/${callId}/end`, {}))).statusCode).toBe(204);
  });

  it('通話ターンはチャットとは別の分間上限を使い、6 往復以上続けられる', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
      const { start, generate } = await setup();
      expect((await start()).statusCode).toBe(201);
      for (let count = 0; count < 6; count++) {
        vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 0, 0, count * 5)));
        const id = `4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d9${count}`;
        const response = await generate({ ...turn, requestId: id, message: { id, text: 'Hello' } });
        expect(response.statusCode).toBe(200);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('出力検査で拒否された応答は保存・配信しない', async () => {
    const { start, generate, saved } = await setup({ flagged: 'Safe answer' });
    await start();
    expect((await generate()).statusCode).toBe(422);
    expect(saved.size).toBe(0);
  });

  it('キャンセル済みターンと終了済み通話は生成を開始しない', async () => {
    const { api, start, generate, provider } = await setup();
    await start();
    expect((await api.handle(request(`/v1/calls/${callId}/turns/${requestId}/cancel`, {}))).statusCode).toBe(204);
    expect((await generate()).statusCode).toBe(404);
    expect((await api.handle(request(`/v1/calls/${callId}/end`, {}))).statusCode).toBe(204);
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('生成中のキャンセルは回答の保存と配信を拒否し、再送もしない', async () => {
    const { api, start, generate, provider, saved } = await setup();
    let resume: (value: string) => void = () => {};
    let started: () => void = () => {};
    const generating = new Promise<void>((resolve) => { started = resolve; });
    provider.generate.mockImplementation(async () => {
      started();
      return new Promise<string>((resolve) => { resume = resolve; });
    });
    await start();
    const pending = generate();
    await generating;
    expect((await api.handle(request(`/v1/calls/${callId}/turns/${requestId}/cancel`, {}))).statusCode).toBe(204);
    resume('Safe answer');
    expect((await pending).statusCode).toBe(403);
    expect(saved.size).toBe(0);
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it('生成中に通話が終了した場合は回答を保存・配信しない', async () => {
    const { api, start, generate, provider, saved } = await setup();
    let resume: (value: string) => void = () => {};
    let started: () => void = () => {};
    const generating = new Promise<void>((resolve) => { started = resolve; });
    provider.generate.mockImplementation(async () => {
      started();
      return new Promise<string>((resolve) => { resume = resolve; });
    });
    await start();
    const pending = generate();
    await generating;
    expect((await api.handle(request(`/v1/calls/${callId}/end`, {}))).statusCode).toBe(204);
    resume('Safe answer');
    expect((await pending).statusCode).toBe(403);
    expect(saved.size).toBe(0);
  });

  it('同じターンの再送で二重に生成・保存しない', async () => {
    const { start, generate, provider, saved } = await setup();
    await start();
    expect((await generate()).statusCode).toBe(200);
    expect((await generate()).statusCode).toBe(409);
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(saved.size).toBe(0);
  });

  it('月額推定原価が上限を超えると外部 AI を呼ばず、既存チャットは止めない', async () => {
    const { api, start, generate, provider } = await setup({ cost: 800_000_000 });
    await start();
    const response = await generate();
    expect(response.statusCode).toBe(429);
    expect(JSON.parse(response.body as string).error.code).toBe('CALL_MONTHLY_COST_LIMIT');
    expect(provider.generate).not.toHaveBeenCalled();
    expect((await api.handle(request('/v1/chat/responses', { ...turn, requestId: other }))).statusCode).toBe(200);
  });

  it('生成前に権利が失効した場合はモデルを呼ばない', async () => {
    const { start, generate, setPlan, provider } = await setup();
    await start();
    setPlan('free');
    expect((await generate()).statusCode).toBe(403);
    expect(provider.generate).not.toHaveBeenCalled();
  });
});
