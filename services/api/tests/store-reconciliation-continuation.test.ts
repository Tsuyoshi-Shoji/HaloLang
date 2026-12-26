import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { expect, it, vi } from 'vitest';
import { StoreReconciliation } from '../src/integrations/store-reconciliation.js';
import { createNotificationWorker } from '../src/store-notification-worker.js';

const { scan, send } = vi.hoisted(() => ({ scan: vi.fn(), send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: scan }) },
}));
vi.mock('@aws-sdk/client-sqs', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/client-sqs')>(),
  SQSClient: class { send = send; },
}));

const cipher = {
  encrypt: vi.fn(async (value: string) => Buffer.from(`enc:${value}`)),
  decrypt: vi.fn(async (value: Uint8Array) => Buffer.from(value).toString().slice(4)),
};

function sentBody(index: number): string {
  const command: unknown = send.mock.calls[index]?.[0];
  if (!(command instanceof SendMessageCommand) || !command.input.MessageBody) {
    throw new Error('Expected queue message');
  }
  return command.input.MessageBody;
}

function event(body: string) {
  return { Records: [{ messageId: 'message', body }] };
}

it('暗号化カーソルを介した A→B→A→B の循環を拒否し、再走査成功後に完了する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const a = { pk: 'cursor-a', sk: 's' };
    const b = { pk: 'cursor-b', sk: 's' };
    scan.mockReset().mockResolvedValueOnce({ Items: [], LastEvaluatedKey: a })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: b })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: a })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: b })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: {} });
    send.mockReset().mockResolvedValue({});
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    const worker = createNotificationWorker(cipher, { applyNotification: vi.fn() }, reconciliation);
    await expect(worker(event('{"kind":"scan"}'))).resolves.toEqual({ batchItemFailures: [] });
    const first = sentBody(0);
    expect(first).not.toContain('cursor-a');
    await expect(worker(event(first))).resolves.toEqual({ batchItemFailures: [] });
    const second = sentBody(1);
    expect(second).not.toContain('cursor-b');
    await expect(worker(event(second))).resolves.toEqual({ batchItemFailures: [] });
    const third = sentBody(2);
    await expect(worker(event(third))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: 'message' }],
    });
    expect(send).toHaveBeenCalledTimes(3);
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    await expect(worker(event(third))).resolves.toEqual({ batchItemFailures: [] });
    expect(log).toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    const thirdScan: unknown = scan.mock.calls[2]?.[0];
    if (!(thirdScan instanceof ScanCommand)) throw new Error('Expected scan');
    expect(thirdScan.input.ExclusiveStartKey).toEqual(b);
    expect(thirdScan.input.Limit).toBe(25);
  } finally {
    log.mockRestore();
  }
});

it('破損した復号結果は DB に渡さず、同じ旧形式カーソルを再試行できる', async () => {
  const decrypt = vi.fn().mockResolvedValueOnce('{')
    .mockResolvedValueOnce(JSON.stringify({ pk: 'old', sk: 'key' }));
  scan.mockReset().mockResolvedValue({ Items: [], LastEvaluatedKey: {} });
  send.mockReset();
  const localCipher = { encrypt: cipher.encrypt, decrypt };
  const reconciliation = new StoreReconciliation('table', 'queue', localCipher, { plan: vi.fn() });
  const worker = createNotificationWorker(localCipher, { applyNotification: vi.fn() }, reconciliation);
  const body = JSON.stringify({ kind: 'scan', encrypted: Buffer.from('encrypted').toString('base64') });
  await expect(worker(event(body))).resolves.toEqual({
    batchItemFailures: [{ itemIdentifier: 'message' }],
  });
  expect(scan).not.toHaveBeenCalled();
  await expect(worker(event(body))).resolves.toEqual({ batchItemFailures: [] });
  const command: unknown = scan.mock.calls[0]?.[0];
  if (!(command instanceof ScanCommand)) throw new Error('Expected scan');
  expect(command.input.ExclusiveStartKey).toEqual({ pk: 'old', sk: 'key' });
  expect(send).not.toHaveBeenCalled();
});

it('カーソル上限超過時はページを完了させず、復旧した同じページを再試行する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const firstKey = { pk: 'a'.repeat(2048), sk: 'x'.repeat(1024) };
    const secondKey = { pk: '\u0001'.repeat(2048), sk: 'y'.repeat(1024) };
    scan.mockReset().mockResolvedValueOnce({ Items: [], LastEvaluatedKey: firstKey })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: secondKey })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: {} });
    send.mockReset().mockResolvedValue({});
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    const worker = createNotificationWorker(cipher, { applyNotification: vi.fn() }, reconciliation);
    await expect(worker(event('{"kind":"scan"}'))).resolves.toEqual({ batchItemFailures: [] });
    const next = sentBody(0);
    await expect(worker(event(next))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: 'message' }],
    });
    expect(send).toHaveBeenCalledOnce();
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    await expect(worker(event(next))).resolves.toEqual({ batchItemFailures: [] });
    expect(log).toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
  } finally {
    log.mockRestore();
  }
});

it('次ページの保存失敗後は同じページから安全に再試行する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const next = { pk: 'cursor', sk: 'key' };
    scan.mockReset().mockResolvedValue({ Items: [], LastEvaluatedKey: next });
    send.mockReset().mockRejectedValueOnce(new Error('queue unavailable')).mockResolvedValue({});
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    const worker = createNotificationWorker(cipher, { applyNotification: vi.fn() }, reconciliation);
    const body = '{"kind":"scan"}';
    await expect(worker(event(body))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: 'message' }],
    });
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    await expect(worker(event(body))).resolves.toEqual({ batchItemFailures: [] });
    expect(send).toHaveBeenCalledTimes(2);
    expect(sentBody(1)).toBe(sentBody(0));
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
  } finally {
    log.mockRestore();
  }
});
