import { expect, it, vi } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { LocalMockAiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';
import { bearer, testDeviceAuth } from './support/device-auth.js';

const subject = '0d6f8a3e-5c1b-4f2a-9e7d-3b4c5d6e7f80';
const date = '2026-03-10';
const scores = {
  vocabulary: 3,
  structure: 4,
  clarity: 3,
  grammar: null,
  naturalness: 2,
};
const messages = [
  'Today I talked about my weekend.',
  'I went hiking with my friends.',
  'We found a quiet path beside the river.',
];
const feedback = {
  scores,
  reasons: {
    vocabulary: 'Uses varied words to describe the outing.',
    structure: 'Connects events with clear sequencing.',
    clarity: 'The main ideas are easy to understand.',
    grammar: 'Not enough evidence from the samples.',
    naturalness: 'Uses a common expression in context.',
  },
  evidenceMessageIndices: {
    vocabulary: [1, 2],
    structure: [0, 1],
    clarity: [0],
    grammar: [],
    naturalness: [1],
  },
  strength: 'You make the weekend story easy to follow.',
  strengthEvidenceMessageIndices: [0, 1],
  nextStep: 'Try using a wider range of descriptive phrases.',
  nextStepEvidenceMessageIndices: [1, 2],
  hints: ['addReason'],
};

async function setup() {
  let plan: Plan = 'standard';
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
        billing: new StoreBilling('daily-feedback-test-binding'),
        register: vi.fn(),
        plan: async () => plan,
      },
      feedback: { dailyLimit: 10 },
    },
  });
  const request = (
    method: string,
    path: string,
    payload?: unknown,
    query?: ApiRequest['query'],
  ): ApiRequest => ({
    method,
    path,
    query,
    body: payload === undefined ? '' : JSON.stringify(payload),
    sourceIp: '127.0.0.1',
    headers: { 'Content-Type': 'application/json', Authorization: bearer(subject) },
  });
  return {
    api,
    request,
    generate,
    setPlan: (value: Plan) => { plan = value; },
  };
}

it('クライアントから受け取った日次チャット発話を評価する', async () => {
  const { api, request, generate } = await setup();
  const response = await api.handle(request('POST', '/v1/feedback/daily/chat', {
    date,
    confirmation: 'GENERATE_DAILY_FEEDBACK',
    language: 'en',
    mode: 'daily',
    messages,
  }));
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(String(response.body))).toMatchObject({ feedback: { scores } });
  expect(generate).toHaveBeenCalledOnce();
  const input = generate.mock.calls[0]?.[0];
  expect(input?.messages[0]?.content).toContain('"index":0');
  expect(input?.messages[0]?.content).toContain('Today I talked about my weekend.');
  expect(input?.messages[0]?.content).not.toContain('assistant');
});

it('通話フィードバックを生成する', async () => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('premium');
  const send = () => api.handle(request('POST', '/v1/feedback/daily/call', {
      date,
      confirmation: 'CALL_FEEDBACK',
      language: 'en',
      mode: 'daily',
      messages: [
        'I want to talk about my plans.',
        'I will visit a museum this weekend.',
        'We may also explore the botanical garden.',
      ],
    }));

  expect((await send()).statusCode).toBe(200);
  expect((await send()).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledTimes(2);
});

it('無料プランでは日別フィードバックを生成しない', async () => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('free');
  const response = await api.handle(request('POST', '/v1/feedback/daily/chat', {
    date,
    confirmation: 'GENERATE_DAILY_FEEDBACK',
    language: 'en',
    mode: 'daily',
    messages,
  }));
  expect(response.statusCode).toBe(403);
  expect(generate).not.toHaveBeenCalled();
});

it('ローカル検証では指定端末のチャット振り返りだけを許可する', async () => {
  const provider = new LocalMockAiProvider();
  const generate = vi.spyOn(provider, 'generate').mockResolvedValue(
    JSON.stringify(feedback),
  );
  const api = createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    localMode: true,
    localValidationFeedbackSubject: subject,
  });

  const request = (method: string, path: string, device = subject, body?: object): ApiRequest => ({
    method, path, sourceIp: '127.0.0.1',
    headers: { 'Content-Type': 'application/json', Authorization: bearer(device) },
    body: body ? JSON.stringify(body) : '',
  });
  const payload = {
    date, confirmation: 'GENERATE_DAILY_FEEDBACK', language: 'en', mode: 'daily',
    messages,
  };
  const other = '57f26d92-1b14-4c80-a591-d085c7d26629';
  expect((await api.handle(request('GET', '/v1/validation/chat-feedback-access'))).statusCode).toBe(200);
  expect((await api.handle(request('GET', '/v1/validation/chat-feedback-access', other))).statusCode).toBe(403);
  const anonymous = request('GET', '/v1/validation/chat-feedback-access');
  expect((await api.handle({ ...anonymous, headers: {} })).statusCode).toBe(401);
  expect((await api.handle(request('POST', '/v1/feedback/daily/chat', other, payload))).statusCode).toBe(403);
  expect((await api.handle(request('POST', '/v1/feedback/daily/call', subject, payload))).statusCode).toBe(404);
  expect(generate).not.toHaveBeenCalled();
  expect((await api.handle(request('POST', '/v1/feedback/daily/chat', subject, payload))).statusCode).toBe(200);
  expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({ maxOutputTokens: 1536 }));
  expect((await api.handle(request('POST', '/v1/feedback/generate', subject, {
    confirmation: 'GENERATE_FEEDBACK',
    language: payload.language,
    mode: payload.mode,
    messages: payload.messages,
  }))).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledTimes(2);
  for (let index = 0; index < 8; index += 1) {
    expect((await api.handle(request('POST', '/v1/feedback/daily/chat', subject, payload))).statusCode).toBe(200);
  }
  expect((await api.handle(request('POST', '/v1/feedback/daily/chat', subject, payload))).statusCode).toBe(429);
  expect(generate).toHaveBeenCalledTimes(10);
});

it('ローカル通話振り返りは通話と振り返りの両方に指定された端末だけに許可する', async () => {
  const provider = new LocalMockAiProvider();
  const generate = vi.spyOn(provider, 'generate').mockResolvedValue(
    JSON.stringify(feedback),
  );
  const personaConfig = await loadPersonaConfig();
  const makeApi = (callSubject: string, localMode = true) => createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    aiProvider: provider,
    personaConfig,
    localMode,
    localValidationFeedbackSubject: subject,
    localValidationCallSubject: callSubject,
  });
  const request = (device: string): ApiRequest => ({
    method: 'POST', path: '/v1/feedback/daily/call', sourceIp: '127.0.0.1',
    headers: { 'Content-Type': 'application/json', Authorization: bearer(device) },
    body: JSON.stringify({
      date, confirmation: 'CALL_FEEDBACK', language: 'en', mode: 'daily',
      messages,
    }),
  });
  const other = '57f26d92-1b14-4c80-a591-d085c7d26629';
  expect((await makeApi(other).handle(request(subject))).statusCode).toBe(403);
  expect((await makeApi(subject).handle(request(other))).statusCode).toBe(403);
  expect(() => makeApi(subject, false)).toThrow('Commercial authentication is required.');
  const api = makeApi(subject);
  for (let index = 0; index < 10; index += 1) {
    expect((await api.handle(request(subject))).statusCode).toBe(200);
  }
  expect((await api.handle(request(subject))).statusCode).toBe(429);
  expect(generate).toHaveBeenCalledTimes(10);
});
