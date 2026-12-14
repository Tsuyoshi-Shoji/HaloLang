import { expect, it, vi } from 'vitest';
import { errors } from '../src/domain/api-error.js';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import { LocalMockAiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';
import type { UserOperationsRepository } from '../src/repositories/user-operations-repository.js';
import { testDeviceAuth, withBearerSubjects } from './support/device-auth.js';

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';
const requestId = '4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d82';

function request(path: string, body: unknown, authenticated = true): ApiRequest {
  return {
    method: 'POST',
    path,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    sourceIp: '127.0.0.1',
    ...(authenticated ? { authenticatedSubject: subject } : {}),
  };
}

async function setup() {
  let blocked = false;
  const operations = {
    isBlocked: vi.fn(async () => blocked),
    report: vi.fn<UserOperationsRepository['report']>(async () => undefined),
  } satisfies UserOperationsRepository;
  const provider = new LocalMockAiProvider();
  const generate = vi.spyOn(provider, 'generate');
  const api = withBearerSubjects(createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    idempotencySecret: 'test-key-for-fingerprint'.repeat(2),
    localMode: false,
    commercial: {
      conversations: { load: async () => undefined, save: async () => undefined },
      userOperations: operations,
    },
  }));
  return { api, operations, generate, block: () => { blocked = true; } };
}

it('利用停止した端末からのチャット生成と報告を拒否する', async () => {
  const { api, operations, generate, block } = await setup();
  block();
  expect((await api.handle(request('/v1/chat/responses', {}))).statusCode).toBe(403);
  expect((await api.handle(request('/v1/ai-reports', { requestId, reason: 'hate' }))).statusCode).toBe(403);
  expect(operations.isBlocked).toHaveBeenCalledWith(subject);
  expect(operations.report).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it('accepts only authenticated metadata reports and does not expose another user’s response', async () => {
  const { api, operations } = await setup();
  const body = { requestId, reason: 'harmful' };
  expect((await api.handle(request('/v1/ai-reports', body, false))).statusCode).toBe(401);
  expect((await api.handle(request('/v1/ai-reports', { ...body, text: 'not sent' }))).statusCode)
    .toBe(400);
  expect(operations.report).not.toHaveBeenCalled();

  operations.report.mockRejectedValueOnce(errors.notFound());
  expect((await api.handle(request('/v1/ai-reports', body))).statusCode).toBe(404);
  expect((await api.handle(request('/v1/ai-reports', body))).statusCode).toBe(202);
  expect(operations.report).toHaveBeenLastCalledWith(subject, requestId, 'harmful');
});
