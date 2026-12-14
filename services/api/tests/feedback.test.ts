import { expect, it, vi } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { LocalMockAiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import { MemoryChatRepository, type SavedConversation } from '../src/repositories/chat-repository.js';
import type { ConversationMode } from '../src/domain/chat-request.js';
import { bearer, testDeviceAuth } from './support/device-auth.js';

const subject = '5b7c9d1e-2f3a-4b5c-8d6e-7f8091a2b3c4';
const anotherSubject = 'c4b3a291-80f7-4e6d-a5c4-b3a2918070f6';
const id = '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570';
const scores = { vocabulary: 3, structure: null, clarity: 4, grammar: 3, naturalness: 2 };
const hints = ['addReason'];

async function setup(conversationMode: ConversationMode = 'daily') {
  let plan: Plan = 'free';
  let saved: SavedConversation = {
    partnerId: 'en_male', conversationMode, revision: 'revision',
    history: [
      { role: 'user', text: 'I went to a music festival.' },
      { role: 'assistant', text: 'This assistant turn must not be sent to the model.' },
      { role: 'user', text: 'I enjoyed the evening concert.' },
    ],
  };
  const provider = new LocalMockAiProvider();
  const generate = vi.spyOn(provider, 'generate').mockResolvedValue(JSON.stringify({ scores, hints }));
  const api = createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    localMode: false,
    commercial: {
      subscriptions: {
        billing: new StoreBilling('test-binding-key'),
        register: vi.fn(),
        plan: async () => plan,
      },
      conversations: {
        load: async (owner, conversationId) => owner === `device:${subject}` && conversationId === id
          ? saved : undefined,
        save: vi.fn(),
      },
      feedback: {
        dailyLimit: 2,
        repository: {
          updateFeedback: async (_owner, _id, _revision, feedback) => {
            const { feedback: old, ...conversation } = saved;
            void old;
            saved = { ...conversation, ...(feedback ? { feedback } : {}) };
          },
          loadDaily: async () => undefined,
          listDaily: async () => [],
          saveDaily: async () => {},
          deleteDaily: async () => {},
        },
      },
    },
  });
  const request = (method: string, deviceId = subject): ApiRequest => ({
    method, path: `/v1/feedback/${id}`, sourceIp: '127.0.0.1',
    headers: { 'Content-Type': 'application/json', Authorization: bearer(deviceId) },
    body: method === 'POST' ? JSON.stringify({ confirmation: 'GENERATE_FEEDBACK' }) : '',
  });
  return { api, request, generate, setPlan: (value: Plan) => { plan = value; } };
}

it.each([
  ['daily', 'gpt-6-luna'],
  ['business', 'gpt-6.2-sol'],
] as const)('チャットモデルの変更後も%sのフィードバックモデルを維持する', async (mode, model) => {
  const { api, request, generate, setPlan } = await setup(mode);
  setPlan('standard');
  expect((await api.handle(request('POST'))).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model }));
});

it('gates generation by verified plan and reads and deletes the result only for its owner', async () => {
  const { api, request, generate, setPlan } = await setup();
  expect((await api.handle(request('POST'))).statusCode).toBe(403);
  expect(generate).not.toHaveBeenCalled();
  setPlan('standard');
  const generated = await api.handle(request('POST'));
  expect(generated.statusCode).toBe(200);
  expect(JSON.parse(String(generated.body))).toMatchObject({ feedback: { scores, hints } });
  const call = generate.mock.calls[0]?.[0];
  expect(call?.messages).toEqual([{ role: 'user', content: '["I went to a music festival.","I enjoyed the evening concert."]' }]);
  expect((await api.handle(request('POST'))).body).toBe(generated.body);
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await api.handle(request('GET', anotherSubject))).statusCode).toBe(404);
  setPlan('free');
  expect((await api.handle(request('GET'))).body).toBe(generated.body);
  expect((await api.handle(request('DELETE'))).statusCode).toBe(204);
  expect((await api.handle(request('GET'))).body).toBe('{"feedback":null}');
});

it('never saves a result containing unapproved free-form advice', async () => {
  const { api, request, generate, setPlan } = await setup();
  setPlan('premium');
  generate.mockResolvedValueOnce(JSON.stringify({ scores, hints: ['not a permitted cue'] }));
  expect((await api.handle(request('POST'))).statusCode).toBe(503);
  expect((await api.handle(request('GET'))).body).toBe('{"feedback":null}');
});
