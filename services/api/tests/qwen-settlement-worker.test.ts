import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { QwenSettlementJob } from '../src/integrations/qwen-settlement-job.js';
import { createQwenSettlementWorker } from '../src/integrations/qwen-settlement-worker.js';

it('精算・配送完了のみ受領し、障害・手動照合・未確定の後も後続予約を処理する', async () => {
  const run = vi.fn<QwenSettlementJob['run']>()
    .mockRejectedValueOnce(new Error('配送失敗'))
    .mockResolvedValueOnce('manual')
    .mockResolvedValueOnce('pending')
    .mockResolvedValueOnce('settled');
  const deviceId = randomUUID();
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const Records = ids.map((reservationId, i) => ({
    messageId: String(i), body: JSON.stringify({ reservationId, deviceId }),
  }));
  expect(await createQwenSettlementWorker({ run })({ Records })).toEqual({
    batchItemFailures: ['0', '1', '2'].map(itemIdentifier => ({ itemIdentifier })),
  });
  expect(run).toHaveBeenLastCalledWith({ platform: 'android', deviceId }, ids[3]);
});

it('不正な識別子、原価の混入、超過サイズ、壊れた本文はジョブに渡さず保持する', async () => {
  const run = vi.fn<QwenSettlementJob['run']>();
  const valid = { deviceId: randomUUID(), reservationId: randomUUID() };
  const Records = [
    JSON.stringify({ ...valid, deviceId: 'x' }),
    JSON.stringify({ ...valid, reservationId: 'x' }),
    JSON.stringify({ ...valid, actualMicroyen: 0 }),
    JSON.stringify(valid) + ' '.repeat(512),
    '{',
  ].map((body, i) => ({ messageId: String(i), body }));
  expect(await createQwenSettlementWorker({ run })({ Records })).toEqual({
    batchItemFailures: Records.map(({ messageId }) => ({ itemIdentifier: messageId })),
  });
  expect(run).not.toHaveBeenCalled();
});
