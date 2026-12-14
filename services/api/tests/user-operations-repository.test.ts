import { createHash } from 'node:crypto';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { DynamoUserOperations } from '../src/repositories/user-operations-repository.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';
const requestId = '4E1B4B12-7D7F-4F4A-AE06-9B012F4E3D82';
const table = 'operations';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const blockedKey = { pk: `BLOCKED_DEVICE#${sha(subject)}`, sk: 'DEVICE' };

it('利用停止の判定は端末 ID のハッシュだけで記録を引く', async () => {
  send.mockReset().mockResolvedValueOnce({ Item: blockedKey }).mockResolvedValueOnce({});
  const operations = new DynamoUserOperations(table);
  await expect(operations.isBlocked(subject)).resolves.toBe(true);
  await expect(operations.isBlocked(subject)).resolves.toBe(false);
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof GetCommand)) throw new Error('Expected get');
  expect(command.input.Key).toEqual(blockedKey);
  expect(JSON.stringify(command.input)).not.toContain(subject);
});

it('報告は端末所有の応答記録と利用停止の不在を条件に1件だけ登録する', async () => {
  send.mockReset().mockResolvedValueOnce({});
  const operations = new DynamoUserOperations(table);
  await operations.report(subject, requestId, 'harmful');
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const owner = `OWNER#device:${subject}`;
  const id = requestId.toLowerCase();
  expect(command.input.TransactItems).toMatchObject([
    { ConditionCheck: { Key: blockedKey, ConditionExpression: 'attribute_not_exists(pk)' } },
    { ConditionCheck: { Key: { pk: owner, sk: `RESPONSE#${id}` } } },
    { Put: { Item: { pk: owner, sk: `REPORT#${id}`, requestId: id, reason: 'harmful', workQueue: 'AI_REPORTS' } } },
  ]);
});

it('利用停止済みの端末による報告の競合は利用不可として扱う', async () => {
  const conflict = Object.assign(new Error('Conflict'), { name: 'TransactionCanceledException' });
  send.mockReset().mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Item: blockedKey });
  const operations = new DynamoUserOperations(table);
  await expect(operations.report(subject, requestId, 'other')).rejects.toMatchObject({ statusCode: 403 });
});
