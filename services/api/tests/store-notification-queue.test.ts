import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { expect, it, vi } from 'vitest';
import { StoreNotificationQueue, decodeStoreNotification } from '../src/integrations/store-notification-queue.js';
import { createNotificationWorker } from '../src/store-notification-worker.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/client-sqs', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/client-sqs')>(),
  SQSClient: class { send = send; },
}));

const cipher = {
  encrypt: vi.fn(async () => Buffer.from('encrypted-data')),
  decrypt: vi.fn(async () => 'sensitive-purchase-token'),
};

it('検証済み通知を購入参照の平文なしで永続キューへ送り、復号できる', async () => {
  send.mockReset().mockResolvedValueOnce({});
  const queue = new StoreNotificationQueue('https://queue.example', cipher);
  const notification = { store: 'google', id: 'notice-1', reference: 'sensitive-purchase-token' } as const;
  await queue.enqueue(notification);
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof SendMessageCommand)) throw new Error('Expected queue message');
  const body = command.input.MessageBody;
  if (!body) throw new Error('Expected body');
  expect(body).not.toContain(notification.reference);
  expect(await decodeStoreNotification(body, cipher)).toEqual(notification);
});

it('キュー保存失敗は受付成功にせず、破損したメッセージを拒否する', async () => {
  send.mockReset().mockRejectedValueOnce(new Error('queue unavailable'));
  const queue = new StoreNotificationQueue('https://queue.example', cipher);
  await expect(queue.enqueue({ store: 'apple', id: 'notice-1', reference: '12345' })).rejects.toThrow();
  await expect(decodeStoreNotification('{"store":"apple","id":"n","referenceCiphertext":"bad!"}', cipher))
    .rejects.toThrow();
  await expect(decodeStoreNotification('{"store":"apple","id":"n","reference":"12345"}', cipher))
    .rejects.toThrow();
});

it('暗号化結果の欠落やメッセージ上限超過時は受付を失敗させ、再試行できる', async () => {
  send.mockReset().mockResolvedValue({});
  const encrypt = vi.fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(new Uint8Array())
    .mockResolvedValueOnce(new Uint8Array(16 * 1024))
    .mockResolvedValueOnce(Buffer.from('encrypted-data'));
  const queue = new StoreNotificationQueue('queue', { encrypt, decrypt: cipher.decrypt });
  const notification = { store: 'google', id: 'notice-1', reference: 'sensitive-purchase-token' } as const;
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(queue.enqueue(notification)).rejects.toMatchObject({ statusCode: 503 });
    expect(send).not.toHaveBeenCalled();
  }
  await expect(queue.enqueue(notification)).resolves.toBeUndefined();
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof SendMessageCommand) || !command.input.MessageBody) {
    throw new Error('Expected queue message');
  }
  const repository = { applyNotification: vi.fn().mockResolvedValue(undefined) };
  await expect(createNotificationWorker(cipher, repository)({
    Records: [{ messageId: 'message', body: command.input.MessageBody }],
  })).resolves.toEqual({ batchItemFailures: [] });
  expect(repository.applyNotification).toHaveBeenCalledWith(notification);
});

it('購入参照のない検証用通知は従来どおり暗号化せず受け付ける', async () => {
  send.mockReset().mockResolvedValue({});
  const encrypt = vi.fn();
  const queue = new StoreNotificationQueue('queue', { encrypt, decrypt: cipher.decrypt });
  const notification = { store: 'apple', id: 'test-notice' } as const;
  await queue.enqueue(notification);
  expect(encrypt).not.toHaveBeenCalled();
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof SendMessageCommand) || !command.input.MessageBody) {
    throw new Error('Expected queue message');
  }
  await expect(decodeStoreNotification(command.input.MessageBody, cipher)).resolves.toEqual(notification);
});

it('再照会の失敗だけ再試行対象として返し、ログに購入参照を含めない', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const repository = { applyNotification: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('private-details')) };
    const worker = createNotificationWorker(cipher, repository);
    const body = JSON.stringify({ store: 'google', id: 'notice', referenceCiphertext: Buffer.from('encrypted-data').toString('base64') });
    const result = await worker({ Records: [{ messageId: 'one', body }, { messageId: 'two', body }] });
    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'two' }] });
    expect(repository.applyNotification).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-details');
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive-purchase-token');
  } finally {
    log.mockRestore();
  }
});

it('定期照合メッセージは通知として扱わず、照合処理へ渡す', async () => {
  const repository = { applyNotification: vi.fn() };
  const reconciliation = { process: vi.fn().mockResolvedValue(true) };
  const worker = createNotificationWorker(cipher, repository, reconciliation);
  const result = await worker({ Records: [{ messageId: 'scan', body: '{"kind":"scan"}' }] });
  expect(result.batchItemFailures).toEqual([]);
  expect(reconciliation.process).toHaveBeenCalledWith({ kind: 'scan' });
  expect(repository.applyNotification).not.toHaveBeenCalled();
});

it('キューに保存した通知をワーカーが復号し、購入再照会へ渡す', async () => {
  send.mockReset().mockResolvedValueOnce({});
  const queue = new StoreNotificationQueue('queue', cipher);
  const notification = { store: 'google', id: 'notice-1', reference: 'sensitive-purchase-token' } as const;
  await queue.enqueue(notification);
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof SendMessageCommand) || !command.input.MessageBody) {
    throw new Error('Expected queue message');
  }
  const repository = { applyNotification: vi.fn().mockResolvedValue(undefined) };
  const result = await createNotificationWorker(cipher, repository)({
    Records: [{ messageId: 'message', body: command.input.MessageBody }],
  });
  expect(result.batchItemFailures).toEqual([]);
  expect(repository.applyNotification).toHaveBeenCalledWith(notification);
});

it('破損通知と復号障害だけを再送対象にし、正常通知の処理を継続する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const decrypt = vi.fn()
      .mockRejectedValueOnce(new Error('sensitive-decryption-error'))
      .mockResolvedValueOnce('sensitive-purchase-token');
    const repository = { applyNotification: vi.fn().mockResolvedValue(undefined) };
    const worker = createNotificationWorker({ decrypt }, repository);
    const body = JSON.stringify({
      store: 'google', id: 'notice',
      referenceCiphertext: Buffer.from('encrypted-data').toString('base64'),
    });
    const result = await worker({ Records: [
      { messageId: 'invalid', body: '{' },
      { messageId: 'decrypt', body },
      { messageId: 'success', body },
    ] });
    expect(result.batchItemFailures).toEqual([
      { itemIdentifier: 'invalid' }, { itemIdentifier: 'decrypt' },
    ]);
    expect(repository.applyNotification).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive-decryption-error');
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive-purchase-token');
  } finally {
    log.mockRestore();
  }
});

it('参照の復号結果が欠落した通知は参照なし通知として完了せず再送する', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const decrypt = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('sensitive-purchase-token');
    const repository = { applyNotification: vi.fn().mockResolvedValue(undefined) };
    const worker = createNotificationWorker({ decrypt }, repository);
    const body = JSON.stringify({
      store: 'google',
      id: 'notice',
      referenceCiphertext: Buffer.from('encrypted-data').toString('base64'),
    });
    const event = { Records: [{ messageId: 'message', body }] };

    await expect(worker(event)).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: 'message' }],
    });
    expect(repository.applyNotification).not.toHaveBeenCalled();

    await expect(worker(event)).resolves.toEqual({ batchItemFailures: [] });
    expect(repository.applyNotification).toHaveBeenCalledWith({
      store: 'google',
      id: 'notice',
      reference: 'sensitive-purchase-token',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive-purchase-token');
  } finally {
    log.mockRestore();
  }
});
