import { expect, it, vi } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { LocalMockAiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';
import type { ConversationMode } from '../src/domain/chat-request.js';
import { feedbackInstructions, parseFeedback } from '../src/domain/feedback.js';
import { bearer, testDeviceAuth } from './support/device-auth.js';

const subject = '5b7c9d1e-2f3a-4b5c-8d6e-7f8091a2b3c4';
const anotherSubject = 'c4b3a291-80f7-4e6d-a5c4-b3a2918070f6';
const messages = [
  'I went to a music festival.',
  'I enjoyed the evening concert with my friends.',
  'The lively band played several jazz standards.',
];
const scores = {
  vocabulary: 3,
  structure: null,
  clarity: 4,
  grammar: 3,
  naturalness: 2,
};
const hints = ['addReason'];
const feedback = {
  scores,
  reasons: {
    vocabulary: 'Uses several topic-specific words.',
    structure: 'Not enough evidence from the samples.',
    clarity: 'Most ideas are easy to follow.',
    grammar: 'Sentence forms are generally consistent.',
    naturalness: 'Some common expressions are used.',
  },
  evidenceMessageIndices: {
    vocabulary: [0],
    structure: [],
    clarity: [0, 1],
    grammar: [0],
    naturalness: [1],
  },
  strength: 'You describe an experience with clear details.',
  strengthEvidenceMessageIndices: [0, 1],
  nextStep: 'Try adding a reason when sharing an opinion.',
  nextStepEvidenceMessageIndices: [1],
  hints,
};

it.each(['ja', 'en', 'zh-Hans', 'ko'] as const)(
  'ローカルモックは%sの詳細フィードバック形式を返す',
  async (learningLanguage) => {
    const provider = new LocalMockAiProvider();
    const result = await provider.generate({
      instructions: feedbackInstructions,
      learningLanguage,
      messages: [{ content: JSON.stringify({ messages: [0, 1, 2] }) }],
    });
    expect(() => parseFeedback(result, 3)).not.toThrow();
  },
);

async function setup(conversationMode: ConversationMode = 'daily') {
  let plan: Plan = 'free';
  const provider = new LocalMockAiProvider();
  const generate = vi.spyOn(provider, 'generate').mockResolvedValue(
    JSON.stringify(feedback),
  );
  const api = createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    localMode: false,
    commercial: {
      costGuardSwitches: { assertAllowed: async () => {} },
      subscriptions: {
        billing: new StoreBilling('test-binding-key'),
        register: vi.fn(),
        plan: async () => plan,
      },
      feedback: {
        dailyLimit: 2,
      },
    },
  });
  const request = (method: string, deviceId = subject): ApiRequest => ({
    method,
    path: '/v1/feedback/generate',
    sourceIp: '127.0.0.1',
    headers: {
      'Content-Type': 'application/json',
      Authorization: bearer(deviceId),
    },
    body: method === 'POST'
      ? JSON.stringify({
          confirmation: 'GENERATE_FEEDBACK',
          language: 'en',
          mode: conversationMode,
          messages,
        })
      : '',
  });
  return {
    api,
    request,
    generate,
    setPlan: (value: Plan) => {
      plan = value;
    },
  };
}

it.each([
  ['daily', 'gpt-6-luna'],
  ['business', 'gpt-6.2-sol'],
] as const)('チャットモデルの変更後も%sのフィードバックモデルを維持する', async (mode, model) => {
  const { api, request, generate, setPlan } = await setup(mode);
  setPlan('standard');
  expect((await api.handle(request('POST'))).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledWith(
    expect.objectContaining({ model }),
  );
  expect(generate.mock.calls[0]?.[0].messages).toEqual([
    {
      role: 'user',
      content: JSON.stringify({
        language: 'en',
        mode,
        messages: messages.map((text, index) => ({ index, text })),
      }),
    },
  ]);
  expect(generate.mock.calls[0]?.[0].instructions).toContain('English');
});

it('利用権を確認し、受け取った発話だけを評価してサーバーに保存しない', async () => {
  const { api, request, generate, setPlan } = await setup();
  expect((await api.handle(request('POST'))).statusCode).toBe(403);
  expect(generate).not.toHaveBeenCalled();

  setPlan('standard');
  const generated = await api.handle(request('POST'));
  expect(generated.statusCode).toBe(200);
  expect(JSON.parse(String(generated.body))).toMatchObject({
    feedback: { ...feedback, createdAt: expect.any(Number) },
  });
  expect((await api.handle(request('GET'))).statusCode).toBe(404);
  expect((await api.handle(request('POST', anotherSubject))).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledTimes(2);
});

it('許可されていない自由形式のヒントを返さない', async () => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('premium');
  generate.mockResolvedValueOnce(
    JSON.stringify({ ...feedback, hints: ['not a permitted cue'] }),
  );
  expect((await api.handle(request('POST'))).statusCode).toBe(503);
  expect((await api.handle(request('GET'))).statusCode).toBe(404);
});

it('発話が3件未満なら評価を生成しない', async () => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('premium');
  const payload = JSON.parse(request('POST').body) as Record<string, unknown>;
  payload.messages = messages.slice(0, 2);
  const response = await api.handle({
    ...request('POST'),
    body: JSON.stringify(payload),
  });
  expect(response.statusCode).toBe(409);
  expect(generate).not.toHaveBeenCalled();
});

it.each([
  {
    ...feedback,
    evidenceMessageIndices: {
      ...feedback.evidenceMessageIndices,
      vocabulary: [3],
    },
  },
  {
    ...feedback,
    scores: { ...scores, vocabulary: 5 },
    evidenceMessageIndices: {
      ...feedback.evidenceMessageIndices,
      vocabulary: [0, 1],
    },
  },
])('根拠番号または高得点の根拠が不正な出力を拒否する', async (invalidFeedback) => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('premium');
  generate.mockResolvedValueOnce(JSON.stringify(invalidFeedback));
  expect((await api.handle(request('POST'))).statusCode).toBe(503);
});
