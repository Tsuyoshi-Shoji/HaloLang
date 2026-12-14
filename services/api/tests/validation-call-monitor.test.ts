import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DYNAMODB_TABLE = 'test';
  process.env.IDEMPOTENCY_HMAC_SECRET = 'a'.repeat(32);
  process.env.OPENAI_CALL_API_KEY = 'test-only';
  return {
    get: vi.fn(),
    markMonitoring: vi.fn(),
    heartbeat: vi.fn(),
    isBlocked: vi.fn(),
    requestStop: vi.fn(),
    markStopAccepted: vi.fn(),
    open: vi.fn(),
    stop: vi.fn(),
  };
});

vi.mock('../src/repositories/validation-call-repository.js', () => ({
  ValidationCallRepository: class {
    get = mocks.get;
    markMonitoring = mocks.markMonitoring;
    heartbeat = mocks.heartbeat;
    isBlocked = mocks.isBlocked;
    requestStop = mocks.requestStop;
    markStopAccepted = mocks.markStopAccepted;
  },
}));
vi.mock('../src/integrations/realtime-call-control.js', () => ({
  RealtimeCallControl: class { hangup = vi.fn(); },
}));
vi.mock('../src/integrations/openai-client.js', () => ({
  OpenAiClient: class { isFlagged = vi.fn(); },
}));
vi.mock('../src/integrations/realtime-sideband.js', () => ({
  RealtimeSideband: class { open = mocks.open; },
}));

import { handler } from '../src/validation-call-monitor.js';
const id = 'a'.repeat(32);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue({
    id, phase: 'creating', providerCallId: 'rtc_test', expiresAt: Math.floor(Date.now() / 1000) + 60,
  });
  mocks.markMonitoring.mockResolvedValue(undefined);
  mocks.requestStop.mockResolvedValue(undefined);
  mocks.markStopAccepted.mockResolvedValue(undefined);
  mocks.open.mockResolvedValue({
    stop: mocks.stop,
    finished: Promise.resolve({ reason: 'moderation', stopAccepted: true }),
  });
});

it('監視接続を開いた後に監視中と記録し、検知時は停止を記録する', async () => {
  await handler({ id });
  expect(mocks.open).toHaveBeenCalledWith('rtc_test', expect.any(Number));
  expect(mocks.markMonitoring).toHaveBeenCalledWith(id);
  expect(mocks.requestStop).toHaveBeenCalledWith(id, 'moderation');
  expect(mocks.markStopAccepted).toHaveBeenCalledWith(id);
});

it('監視中の記録に失敗したら監視を停止し回収を要求する', async () => {
  mocks.markMonitoring.mockRejectedValue(new Error('unavailable'));
  await expect(handler({ id })).rejects.toThrow('監視');
  expect(mocks.stop).toHaveBeenCalledOnce();
  expect(mocks.requestStop).toHaveBeenCalledWith(id, 'monitoring');
});

it('開始前に終了要求された通話に監視を接続しない', async () => {
  mocks.get.mockResolvedValue({ id, phase: 'stopping', providerCallId: 'rtc_test' });
  await handler({ id });
  expect(mocks.open).not.toHaveBeenCalled();
});
