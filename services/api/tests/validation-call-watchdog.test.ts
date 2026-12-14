import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DYNAMODB_TABLE = 'test';
  process.env.IDEMPOTENCY_HMAC_SECRET = 'a'.repeat(32);
  process.env.OPENAI_CALL_API_KEY = 'test-only';
  return {
    getLocked: vi.fn(),
    requestStop: vi.fn(),
    markUncertain: vi.fn(),
    markStopAccepted: vi.fn(),
    hangup: vi.fn(),
  };
});

vi.mock('../src/repositories/validation-call-repository.js', () => ({
  ValidationCallRepository: class {
    getLocked = mocks.getLocked;
    requestStop = mocks.requestStop;
    markUncertain = mocks.markUncertain;
    markStopAccepted = mocks.markStopAccepted;
  },
}));
vi.mock('../src/integrations/realtime-call-control.js', () => ({
  RealtimeCallControl: class { hangup = mocks.hangup; },
}));

import { handler } from '../src/validation-call-watchdog.js';
const id = 'a'.repeat(32);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requestStop.mockResolvedValue(undefined);
  mocks.markStopAccepted.mockResolvedValue(undefined);
  mocks.markUncertain.mockResolvedValue(undefined);
  mocks.hangup.mockResolvedValue(undefined);
});

it('監視が失われたとき停止を要求し受付を記録する', async () => {
  const now = Math.floor(Date.now() / 1000);
  mocks.getLocked.mockResolvedValue({
    id, phase: 'monitoring', updatedAt: now - 20, expiresAt: now + 60,
    providerCallId: 'rtc_test',
  });
  await handler();
  expect(mocks.requestStop).toHaveBeenCalledWith(id, 'monitoring');
  expect(mocks.hangup).toHaveBeenCalledWith('rtc_test');
  expect(mocks.markStopAccepted).toHaveBeenCalledWith(id);
});

it('開始応答喪失時は不確実な状態を保持し新規通話を許可しない', async () => {
  const now = Math.floor(Date.now() / 1000);
  mocks.getLocked.mockResolvedValue({ id, phase: 'creating', updatedAt: now - 31, expiresAt: now + 60 });
  await handler();
  expect(mocks.markUncertain).toHaveBeenCalledWith(id);
  expect(mocks.hangup).not.toHaveBeenCalled();
});

it('停止受付が失敗した場合、成功として記録しない', async () => {
  mocks.getLocked.mockResolvedValue({
    id, phase: 'stopping', providerCallId: 'rtc_test', stopAccepted: false,
  });
  mocks.hangup.mockRejectedValue(new Error('sensitive provider detail'));
  await expect(handler()).rejects.toThrow('停止');
  expect(mocks.markStopAccepted).not.toHaveBeenCalled();
});

it('監視が正常で期限前なら通話を停止しない', async () => {
  const now = Math.floor(Date.now() / 1000);
  mocks.getLocked.mockResolvedValue({
    id, phase: 'monitoring', updatedAt: now, expiresAt: now + 60,
    providerCallId: 'rtc_test',
  });
  await handler();
  expect(mocks.requestStop).not.toHaveBeenCalled();
  expect(mocks.hangup).not.toHaveBeenCalled();
});
