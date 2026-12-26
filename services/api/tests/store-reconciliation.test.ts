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

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';
const other = 'a4d25b7b-8fde-4dd7-bb5e-afd8a6e20531';
const cipher = {
  encrypt: vi.fn(async (value: string) => Buffer.from(`enc:${value}`)),
  decrypt: vi.fn(async (value: Uint8Array) => Buffer.from(value).toString().slice(4)),
};

function message(index: number): unknown {
  const command: unknown = send.mock.calls[index]?.[0];
  if (!(command instanceof SendMessageCommand) || !command.input.MessageBody) {
    throw new Error('Expected queue message');
  }
  return JSON.parse(command.input.MessageBody);
}

it('全ページの購入を照合し終えるまで完了を記録しない', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    scan.mockReset().mockResolvedValueOnce({
      Items: [{ pk: `OWNER#device:${subject}` }, { pk: `OWNER#device:${subject}` },
        { pk: `OWNER#device:${other}` }],
      LastEvaluatedKey: { pk: 'cursor-pk', sk: 'cursor-sk' },
    }).mockResolvedValueOnce({ Items: [] });
    send.mockReset().mockResolvedValue({});
    const plan = vi.fn().mockResolvedValue('standard');
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan });
    await reconciliation.process({ kind: 'scan' });
    expect(JSON.stringify(message(0))).not.toContain(subject);
    expect(log).not.toHaveBeenCalled();
    await reconciliation.process(message(0));
    expect(plan).toHaveBeenNthCalledWith(1, subject, 'apple');
    expect(plan).toHaveBeenNthCalledWith(2, subject, 'google');
    expect(log).not.toHaveBeenCalled();
    await reconciliation.process(message(1));
    expect(plan).toHaveBeenNthCalledWith(3, other, 'apple');
    expect(plan).toHaveBeenNthCalledWith(4, other, 'google');
    expect(plan).toHaveBeenCalledTimes(4);
    expect(log).not.toHaveBeenCalled();
    await reconciliation.process(message(2));
    const command: unknown = scan.mock.calls[1]?.[0];
    if (!(command instanceof ScanCommand)) throw new Error('Expected scan');
    expect(command.input.ExclusiveStartKey).toEqual({ pk: 'cursor-pk', sk: 'cursor-sk' });
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
  } finally {
    log.mockRestore();
  }
});

it('継続キーの復号結果が欠落した場合は先頭から走査せず再送する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const decrypt = vi.fn().mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(JSON.stringify({ pk: 'p', sk: 's' }));
    scan.mockReset().mockResolvedValue({ Items: [] });
    send.mockReset();
    const reconciliation = new StoreReconciliation('table', 'queue', {
      encrypt: cipher.encrypt, decrypt,
    }, { plan: vi.fn() });
    const worker = createNotificationWorker(cipher, { applyNotification: vi.fn() }, reconciliation);
    const encrypted = Buffer.from('encrypted').toString('base64');
    const event = { Records: [{ messageId: 'message', body: JSON.stringify({ kind: 'scan', encrypted }) }] };

    await expect(worker(event)).resolves.toEqual({ batchItemFailures: [{ itemIdentifier: 'message' }] });
    expect(scan).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    await expect(worker(event)).resolves.toEqual({ batchItemFailures: [] });
    const command: unknown = scan.mock.calls[0]?.[0];
    if (!(command instanceof ScanCommand)) throw new Error('Expected scan');
    expect(command.input.ExclusiveStartKey).toEqual({ pk: 'p', sk: 's' });
    expect(log).toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
  } finally {
    log.mockRestore();
  }
});

it('カーソルや対象の暗号化結果が不正なら次のメッセージを送らず再試行する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    for (const invalid of [undefined, new Uint8Array(), new Uint8Array(9001)]) {
      for (const failureIndex of [0, 1]) {
        scan.mockReset().mockResolvedValue({
          Items: [{ pk: `OWNER#device:${subject}` }],
          LastEvaluatedKey: { pk: 'p', sk: 's' },
        });
        send.mockReset().mockResolvedValue({});
        let calls = 0;
        const encrypt = vi.fn().mockImplementation(async (value: string) =>
          calls++ === failureIndex ? invalid : Buffer.from(`enc:${value}`));
        const reconciliation = new StoreReconciliation('table', 'queue', {
          encrypt, decrypt: cipher.decrypt,
        }, { plan: vi.fn() });
        await expect(reconciliation.process({ kind: 'scan' })).rejects.toMatchObject({ statusCode: 503 });
        expect(send).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
        await expect(reconciliation.process({ kind: 'scan' })).resolves.toBe(true);
        expect(send).toHaveBeenCalledOnce();
      }
    }
  } finally {
    log.mockRestore();
  }
});

it('照合か次メッセージの送信が失敗した場合は完了とせず、再試行できる', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const plan = vi.fn().mockRejectedValueOnce(new Error('store unavailable')).mockResolvedValue('standard');
    send.mockReset().mockRejectedValueOnce(new Error('queue unavailable')).mockResolvedValue({});
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan });
    const encrypted = Buffer.from(`enc:${subject}`).toString('base64');
    const cursor = Buffer.from('enc:{"pk":"p","sk":"s"}').toString('base64');
    const batch = { kind: 'batch', subjects: [encrypted], cursor };
    await expect(reconciliation.process(batch)).rejects.toThrow('store unavailable');
    await expect(reconciliation.process(batch)).rejects.toThrow('queue unavailable');
    expect(log).not.toHaveBeenCalled();
    await expect(reconciliation.process(batch)).resolves.toBe(true);
    expect(plan).toHaveBeenCalledTimes(5);
    expect(message(1)).toEqual({ kind: 'scan', encrypted: cursor });
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it('不正な照合メッセージを拒否する', async () => {
  const plan = vi.fn();
  const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan });
  const encrypted = Buffer.from(`enc:${subject}`).toString('base64');
  await expect(reconciliation.process({ kind: 'batch', subjects: ['bad!'] })).rejects.toThrow();
  await expect(reconciliation.process({ kind: 'batch', subjects: [encrypted], extra: true })).rejects.toThrow();
  await expect(reconciliation.process({ store: 'apple', id: 'notice' })).resolves.toBe(false);
  expect(plan).not.toHaveBeenCalled();
});

it('走査や暗号化に失敗したページは完了させず、同じページを再試行できる', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const encrypt = vi.fn()
      .mockRejectedValueOnce(new Error('kms unavailable'))
      .mockImplementation(async (value: string) => Buffer.from(`enc:${value}`));
    const page = { Items: [{ pk: `OWNER#device:${subject}` }] };
    scan.mockReset().mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValue(page);
    send.mockReset().mockResolvedValue({});
    const plan = vi.fn().mockResolvedValue('standard');
    const reconciliation = new StoreReconciliation('table', 'queue', {
      encrypt, decrypt: cipher.decrypt,
    }, { plan });

    await expect(reconciliation.process({ kind: 'scan' })).rejects.toThrow('database unavailable');
    await expect(reconciliation.process({ kind: 'scan' })).rejects.toThrow('kms unavailable');
    expect(send).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    await expect(reconciliation.process({ kind: 'scan' })).resolves.toBe(true);
    await reconciliation.process(message(0));
    expect(plan).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(subject);
  } finally {
    log.mockRestore();
  }
});

it('走査カーソルが進まない場合は次ページも完了も記録せず再試行する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const key = { pk: 'cursor-pk', sk: 'cursor-sk' };
    scan.mockReset().mockResolvedValueOnce({
      Items: [{ pk: `OWNER#device:${subject}` }],
      LastEvaluatedKey: key,
    }).mockResolvedValueOnce({ Items: [] });
    send.mockReset().mockResolvedValue({});
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    const input = {
      kind: 'scan',
      encrypted: Buffer.from(`enc:${JSON.stringify(key)}`).toString('base64'),
    };
    await expect(reconciliation.process(input)).rejects.toMatchObject({ statusCode: 503 });
    expect(send).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    await expect(reconciliation.process(input)).resolves.toBe(true);
    expect(log).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
  }
});

it('走査の不正な継続キーは完了にせず、同じページを再試行する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const invalid = [
      null, false, [], { pk: 'p' }, { pk: '', sk: 's' },
      { pk: 'p', sk: 's', extra: 'x' }, { pk: 'x'.repeat(2049), sk: 's' },
      { pk: 'p', sk: '\ud800' },
    ];
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    for (const key of invalid) {
      scan.mockReset().mockResolvedValueOnce({ Items: [], LastEvaluatedKey: key })
        .mockResolvedValueOnce({ Items: [] });
      send.mockReset();
      log.mockClear();
      await expect(reconciliation.process({ kind: 'scan' })).rejects.toMatchObject({ statusCode: 503 });
      expect(send).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      await expect(reconciliation.process({ kind: 'scan' })).resolves.toBe(true);
      expect(log).toHaveBeenCalledOnce();
    }
  } finally {
    log.mockRestore();
  }
});

it('空の継続キーは最終ページとして扱い、対象の照合後にだけ完了する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    scan.mockReset().mockResolvedValueOnce({
      Items: [{ pk: `OWNER#device:${subject}` }], LastEvaluatedKey: {},
    });
    send.mockReset().mockResolvedValue({});
    const plan = vi.fn().mockResolvedValue('standard');
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan });
    await expect(reconciliation.process({ kind: 'scan' })).resolves.toBe(true);
    expect(log).not.toHaveBeenCalled();
    await expect(reconciliation.process(message(0))).resolves.toBe(true);
    expect(plan).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
  }
});

it('復号した不正な継続キーは DB 走査を開始しない', async () => {
  const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
  for (const key of [
    { pk: '', sk: 's' }, { pk: 'p', sk: '' },
    { pk: 'x'.repeat(2049), sk: 's' }, { pk: 'p', sk: '\ud800' },
  ]) {
    scan.mockReset();
    const encrypted = Buffer.from(`enc:${JSON.stringify(key)}`).toString('base64');
    await expect(reconciliation.process({ kind: 'scan', encrypted })).rejects.toMatchObject({ statusCode: 400 });
    expect(scan).not.toHaveBeenCalled();
  }
});

it('走査の項目一覧が不正なら完了せず同じメッセージを再送する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    scan.mockReset().mockResolvedValueOnce({ Items: null })
      .mockResolvedValueOnce({ Items: {} })
      .mockResolvedValueOnce({ Items: [{ pk: `OWNER#device:${subject}` }] });
    send.mockReset().mockResolvedValue({});
    const repository = { applyNotification: vi.fn() };
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    const worker = createNotificationWorker(cipher, repository, reconciliation);
    const event = { Records: [{ messageId: 'message', body: '{"kind":"scan"}' }] };
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(worker(event)).resolves.toEqual({ batchItemFailures: [{ itemIdentifier: 'message' }] });
      expect(send).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    }
    await expect(worker(event)).resolves.toEqual({ batchItemFailures: [] });
    expect(message(0)).toMatchObject({ kind: 'batch' });
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    expect(repository.applyNotification).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it('ワーカーは不正ページを再送対象にし、正常な再試行後にだけ完了する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    scan.mockReset().mockResolvedValueOnce({ Items: [], LastEvaluatedKey: null })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: {} });
    send.mockReset();
    const repository = { applyNotification: vi.fn() };
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    const worker = createNotificationWorker(cipher, repository, reconciliation);
    const event = { Records: [{ messageId: 'message', body: '{"kind":"scan"}' }] };
    await expect(worker(event)).resolves.toEqual({ batchItemFailures: [{ itemIdentifier: 'message' }] });
    expect(log).not.toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    await expect(worker(event)).resolves.toEqual({ batchItemFailures: [] });
    expect(log).toHaveBeenCalledWith('{"event":"store_reconciliation_completed"}');
    expect(repository.applyNotification).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it('継続キーが A→B→A→B と循環した場合は照合完了せず再試行する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const keys = [
      { pk: 'cursor-a', sk: 'subscription-a' },
      { pk: 'cursor-b', sk: 'subscription-b' },
      { pk: 'cursor-a', sk: 'subscription-a' },
      { pk: 'cursor-b', sk: 'subscription-b' },
    ];
    scan.mockReset();
    for (const key of keys) {
      scan.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: key });
    }
    send.mockReset().mockResolvedValue({});
    const reconciliation = new StoreReconciliation('table', 'queue', cipher, { plan: vi.fn() });
    await reconciliation.process({ kind: 'scan' });
    await reconciliation.process(message(0));
    await reconciliation.process(message(1));
    await expect(reconciliation.process(message(2)))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledTimes(3);
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
