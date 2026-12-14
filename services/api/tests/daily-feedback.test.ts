import { expect, it, vi } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { LocalMockAiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import type {
  ChatFeedbackRepository,
  DailyFeedbackRecord,
  SavedConversation,
} from '../src/repositories/chat-repository.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';
import { bearer, testDeviceAuth } from './support/device-auth.js';

const subject = '0d6f8a3e-5c1b-4f2a-9e7d-3b4c5d6e7f80';
const date = '2026-03-10';
const startAt = Date.UTC(2026, 2, 10);
const endAt = Date.UTC(2026, 2, 11);
const scores = {
  vocabulary: 3,
  structure: 4,
  clarity: 3,
  grammar: null,
  naturalness: 2,
};

async function setup() {
  let plan: Plan = 'standard';
  const stored = new Map<string, DailyFeedbackRecord>();
  const conversations = new Map<string, SavedConversation>([
    ['chat', {
      partnerId: 'en_male',
      conversationMode: 'daily',
      revision: 'r1',
      history: [
        { role: 'user', text: 'Today I talked about my weekend.', sentAt: startAt + 1_000 },
        { role: 'assistant', text: 'This assistant message is excluded.', sentAt: startAt + 2_000 },
        { role: 'user', text: 'I went hiking with my friends.', sentAt: startAt + 3_000 },
        { role: 'user', text: 'A later day message.', sentAt: endAt + 1_000 },
      ],
    }],
  ]);
  const provider = new LocalMockAiProvider();
  const generate = vi.spyOn(provider, 'generate').mockResolvedValue(
    JSON.stringify({ scores, hints: ['addReason'] }),
  );
  const feedbackRepository: ChatFeedbackRepository = {
    updateFeedback: async () => {},
    loadDaily: async (_owner, key) => stored.get(key),
    listDaily: async (_owner, month) => [...stored.values()].filter((item) =>
      item.date.startsWith(month)),
    saveDaily: async (_owner, record) => {
      stored.set(record.date, record);
    },
    deleteDaily: async (_owner, key, kind) => {
      const current = stored.get(key);
      if (!current) return;
      const { chat, call, callAggregate } = current;
      const next = {
        date: key,
        ...(kind === 'call' && chat ? { chat } : {}),
        ...(kind === 'chat' && call ? { call } : {}),
        ...(kind === 'chat' && callAggregate ? { callAggregate } : {}),
      };
      if (!next.chat && !next.call) stored.delete(key);
      else stored.set(key, next);
    },
  };
  const api = createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    localMode: false,
    commercial: {
      subscriptions: {
        billing: new StoreBilling('daily-feedback-test-binding'),
        register: vi.fn(),
        plan: async () => plan,
      },
      conversations: {
        load: async (_owner, id) => conversations.get(id),
        save: vi.fn(),
      },
      history: {
        list: async () => ({
          conversations: [{
            id: 'chat',
            partnerId: 'en_male',
            conversationMode: 'daily',
            updatedAt: endAt,
          }],
        }),
        remove: vi.fn(),
      },
      feedback: { repository: feedbackRepository, dailyLimit: 10 },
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
    stored,
    generate,
    setPlan: (value: Plan) => { plan = value; },
  };
}

it('日付内のチャット発話を一括評価し、本文を日別フィードバックへ保存しない', async () => {
  const { api, request, stored, generate } = await setup();
  const response = await api.handle(request('POST', '/v1/feedback/daily/chat', {
    date, startAt, endAt, confirmation: 'GENERATE_DAILY_FEEDBACK',
  }));
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(String(response.body))).toMatchObject({ feedback: { scores } });
  expect(generate).toHaveBeenCalledOnce();
  const input = generate.mock.calls[0]?.[0];
  expect(input?.messages[0]?.content).toContain('Today I talked about my weekend.');
  expect(input?.messages[0]?.content).not.toContain('This assistant message is excluded.');
  expect(input?.messages[0]?.content).not.toContain('A later day message.');
  expect(stored.get(date)).toMatchObject({ date, chat: { scores } });
  expect(JSON.stringify(stored.get(date))).not.toContain('Today I talked about my weekend.');
});

it('複数通話のフィードバックを日単位で集約し、同じ通話の再送は二重計上しない', async () => {
  const { api, request, stored, generate, setPlan } = await setup();
  setPlan('premium');
  const send = (sessionId: string, value: number) => {
    generate.mockResolvedValueOnce(JSON.stringify({
      scores: { ...scores, vocabulary: value },
      hints: ['addReason'],
    }));
    return api.handle(request('POST', '/v1/feedback/daily/call', {
      date,
      sessionId,
      confirmation: 'CALL_FEEDBACK',
      language: 'en',
      mode: 'daily',
      messages: ['I want to talk about my plans.', 'I will visit a museum this weekend.'],
    }));
  };

  expect((await send('session-1', 2)).statusCode).toBe(200);
  expect((await send('session-2', 4)).statusCode).toBe(200);
  expect((await send('session-2', 4)).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(stored.get(date)?.call?.scores.vocabulary).toBe(3);
  expect(stored.get(date)?.callAggregate?.sessionCount).toBe(2);
  expect(JSON.stringify(stored.get(date))).not.toContain('I want to talk about my plans.');
});

it('無料プランでは日別フィードバックを生成しない', async () => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('free');
  const response = await api.handle(request('POST', '/v1/feedback/daily/chat', {
    date, startAt, endAt, confirmation: 'GENERATE_DAILY_FEEDBACK',
  }));
  expect(response.statusCode).toBe(403);
  expect(generate).not.toHaveBeenCalled();
});
