import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { recordSettlement, settlementPartition } from '../src/integrations/qwen-settlement-outbox.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';
import { dispatchSettlements } from '../src/qwen-settlement-scheduler.js';
import { createQwenSettlementWorker } from '../src/integrations/qwen-settlement-worker.js';

const row = () => ({ pk: settlementPartition, sk: randomUUID(), deviceId: randomUUID(), revision: randomUUID() });

it('切断記録の取引失敗時は投入対象を残さず、再登録でも同じ版を維持する', async () => {
  const store = new MemoryCostGuardStore();
  const call = {
    reservationId: randomUUID(), device: { platform: 'android', deviceId: randomUUID() },
    phase: 'pendingSettlement',
  } as const;
  const key = { pk: settlementPartition, sk: call.reservationId };
  await expect(store.transact(async tx => {
    await recordSettlement(tx, call);
    throw new Error('中断');
  })).rejects.toThrow('中断');
  expect(await store.read(key)).toBeUndefined();
  await store.transact(tx => recordSettlement(tx, call));
  const saved = await store.read(key);
  expect(saved).toMatchObject({ deviceId: call.device.deviceId, enqueuedAtMs: expect.any(Number) });
  await store.transact(tx => recordSettlement(tx, call));
  expect(await store.read(key)).toEqual(saved);
});

it('空の先頭ページの後も走査し、受領済みの同じ版だけを削除する', async () => {
  const item = row();
  const cursor = { pk: settlementPartition, sk: randomUUID() };
  const db = { send: vi.fn().mockResolvedValueOnce({ LastEvaluatedKey: cursor })
    .mockResolvedValueOnce({ Items: [item] }).mockResolvedValueOnce({}) };
  const queue = { send: vi.fn().mockResolvedValue({ MessageId: 'accepted' }) };
  expect(await dispatchSettlements('test', 'mock', db, queue)).toBe(1);
  expect(db.send.mock.calls[1]![0].input.ExclusiveStartKey).toEqual(cursor);
  expect(db.send.mock.calls[2]![0].input).toMatchObject({
    Key: { pk: settlementPartition, sk: item.sk }, ConditionExpression: '#rev = :rev',
    ExpressionAttributeValues: { ':rev': item.revision },
  });
  const run = vi.fn().mockResolvedValue('settled');
  const body = queue.send.mock.calls[0]![0].input.MessageBody;
  expect(await createQwenSettlementWorker({ run })({ Records: [{ messageId: 'accepted', body }] }))
    .toEqual({ batchItemFailures: [] });
  expect(run).toHaveBeenCalledWith({ platform: 'android', deviceId: item.deviceId }, item.sk);
});

it('壊れた記録、送信失敗、応答喪失は保持し、後続の成功分だけを削除する', async () => {
  const last = row();
  const db = { send: vi.fn().mockResolvedValueOnce({
    Items: [{ ...row(), deviceId: 'invalid' }, row(), row(), last],
  }).mockResolvedValueOnce({}) };
  const queue = { send: vi.fn().mockRejectedValueOnce(new Error('failure'))
    .mockResolvedValueOnce({}).mockResolvedValueOnce({ MessageId: 'done' }) };
  await expect(dispatchSettlements('test', 'mock', db, queue)).rejects.toThrow('投入未確認 3 件');
  expect(queue.send).toHaveBeenCalledTimes(3);
  expect(db.send).toHaveBeenCalledTimes(2);
  expect(db.send.mock.calls[1]![0].input.Key.sk).toBe(last.sk);
});

it('削除時の版競合は成功扱いせず次の照合に残す', async () => {
  const db = { send: vi.fn().mockResolvedValueOnce({ Items: [row()] }).mockRejectedValueOnce(new Error()) };
  const queue = { send: vi.fn().mockResolvedValue({ MessageId: 'accepted' }) };
  await expect(dispatchSettlements('test', 'mock', db, queue)).rejects.toThrow('投入未確認 1 件');
});
