import { beforeEach, expect, it, vi } from 'vitest';
import { createValidationCallApi } from '../src/handlers/validation-call-api.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import type { ValidationCall } from '../src/repositories/validation-call-repository.js';

const owner = '57f26d92-1b14-4c80-a591-d085c7d26629';
const id = 'a'.repeat(32);
const offer = {
  learningLanguage: 'en', conversationMode: 'daily', voiceType: 'male', offerSdp: 'v=0\r\n',
};
const request = {
  method: 'POST', path: '/v1/calls/sessions', subject: owner,
  headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '1'.repeat(48) },
  body: JSON.stringify(offer),
};
let call: ValidationCall;
const repo = {
  reserve: vi.fn(),
  get: vi.fn(),
  isBlocked: vi.fn(),
  attachProvider: vi.fn(),
  requestStop: vi.fn(),
  recordStopTarget: vi.fn(),
  markStopAccepted: vi.fn(),
  markUncertain: vi.fn(),
};
const provider = { createCall: vi.fn(), hangup: vi.fn() };
const startMonitor = vi.fn();
const wait = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  call = {
    id, owner, phase: 'creating',
    expiresAt: Math.floor(Date.now() / 1000) + 120,
    updatedAt: Math.floor(Date.now() / 1000),
  };
  repo.reserve.mockResolvedValue(call);
  repo.get.mockImplementation(async () => call);
  repo.isBlocked.mockResolvedValue(false);
  repo.attachProvider.mockResolvedValue(undefined);
  repo.requestStop.mockResolvedValue(undefined);
  repo.recordStopTarget.mockResolvedValue(undefined);
  repo.markStopAccepted.mockResolvedValue(undefined);
  repo.markUncertain.mockResolvedValue(undefined);
  provider.createCall.mockResolvedValue({ answer: 'v=0\r\nanswer', callId: 'rtc_test' });
  provider.hangup.mockResolvedValue(undefined);
  startMonitor.mockImplementation(async () => { call = { ...call, phase: 'monitoring' }; });
  wait.mockResolvedValue(undefined);
});

async function api(startEnabled = true) {
  return createValidationCallApi({
    allowedSubject: owner, repository: repo, provider,
    config: await loadPersonaConfig(), startMonitor, wait, startEnabled,
  });
}

it('開始無効時は予約・上流開始せず既存通話の停止は許可する', async () => {
  const handler = await api(false);
  expect((await handler.handle(request)).statusCode).toBe(403);
  expect((await handler.handle({ ...request, method: 'GET', path: '/v1/validation/call-access' })).statusCode).toBe(403);
  expect(repo.reserve).not.toHaveBeenCalled();
  expect(provider.createCall).not.toHaveBeenCalled();
  call = { ...call, phase: 'monitoring', providerCallId: 'rtc_test' };
  expect((await handler.handle({ ...request, path: `/v1/calls/sessions/${id}/end` })).statusCode).toBe(202);
  expect(provider.hangup).toHaveBeenCalledWith('rtc_test');
});

it('開始設定が未指定なら新規通話を拒否する', async () => {
  const handler = createValidationCallApi({
    allowedSubject: owner, repository: repo, provider,
    config: await loadPersonaConfig(), startMonitor, wait,
  });
  expect((await handler.handle(request)).statusCode).toBe(403);
  expect(repo.reserve).not.toHaveBeenCalled();
  expect(provider.createCall).not.toHaveBeenCalled();
});

it('認可された利用者には監視確立後にだけSDPを返す', async () => {
  const result = await (await api()).handle(request);
  expect(result.statusCode).toBe(201);
  expect(JSON.parse(result.body)).toMatchObject({ sessionId: id, answerSdp: 'v=0\r\nanswer' });
  expect(repo.attachProvider).toHaveBeenCalledWith(id, 'rtc_test');
  expect(startMonitor).toHaveBeenCalledWith(id);
});

it('認証なし・対象外の利用者には通話を作らない', async () => {
  const handler = await api();
  expect((await handler.handle({ ...request, subject: undefined })).statusCode).toBe(401);
  expect((await handler.handle({ ...request, subject: 'another' })).statusCode).toBe(403);
  expect(repo.reserve).not.toHaveBeenCalled();
});

it('削除済みの利用者は通話できない', async () => {
  repo.isBlocked.mockResolvedValue(true);
  expect((await (await api()).handle(request)).statusCode).toBe(403);
  expect(repo.reserve).not.toHaveBeenCalled();
});

it('監視開始が失敗したらSDPを返さず通話停止を要求する', async () => {
  startMonitor.mockRejectedValue(new Error('unavailable'));
  const result = await (await api()).handle(request);
  expect(result.statusCode).toBe(503);
  expect(result.body).not.toContain('answer');
  expect(repo.recordStopTarget).toHaveBeenCalledWith(id, 'rtc_test');
  expect(provider.hangup).toHaveBeenCalledWith('rtc_test');
});

it('停止記録の失敗時もプロバイダーへ停止を要求する', async () => {
  startMonitor.mockRejectedValue(new Error('unavailable'));
  repo.recordStopTarget.mockRejectedValue(new Error('unavailable'));
  const result = await (await api()).handle(request);
  expect(result.statusCode).toBe(503);
  expect(provider.hangup).toHaveBeenCalledWith('rtc_test');
});

it('通話作成の応答喪失時は不確実な状態を記録する', async () => {
  provider.createCall.mockRejectedValue(new Error('timeout'));
  const result = await (await api()).handle(request);
  expect(result.statusCode).toBe(503);
  expect(repo.markUncertain).toHaveBeenCalledWith(id);
});

it('他人の通話を照会・終了できない', async () => {
  call = { ...call, owner: 'another', phase: 'monitoring', providerCallId: 'rtc_test' };
  const handler = await api();
  expect((await handler.handle({ ...request, method: 'GET', path: `/v1/calls/sessions/${id}` })).statusCode).toBe(404);
  expect((await handler.handle({ ...request, path: `/v1/calls/sessions/${id}/end` })).statusCode).toBe(404);
  expect(provider.hangup).not.toHaveBeenCalled();
});

it('停止受付だけでは終了確認を返さない', async () => {
  call = { ...call, phase: 'monitoring', providerCallId: 'rtc_test' };
  const result = await (await api()).handle({ ...request, path: `/v1/calls/sessions/${id}/end` });
  expect(result.statusCode).toBe(202);
  expect(JSON.parse(result.body)).toEqual({ state: 'stopping' });
  expect(provider.hangup).toHaveBeenCalledWith('rtc_test');
  expect(repo.markStopAccepted).toHaveBeenCalledWith(id);
});
