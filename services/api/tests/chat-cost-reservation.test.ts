import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { DynamoChatRepository } from '../src/repositories/chat-repository.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

it('要求の重複防止と月別の加算を同じ条件付きトランザクションに含める', async () => {
  const repo = new DynamoChatRepository('test');
  send.mockReset().mockResolvedValue({});
  await expect(repo.reserveFreeChatCost('device:owner', 'id', '2028-02', 143, 12345)).resolves.toBe(true);
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems).toMatchObject([
    { Update: {
      Key: { pk: 'SESSION#device:owner', sk: 'REQUEST#id' },
      ConditionExpression: '#status = :active AND attribute_not_exists(reservedMicroyen)',
    } },
    { Update: {
      Key: { pk: 'SESSION#device:owner', sk: 'FREE_CHAT_COST#2028-02' },
      ConditionExpression: 'attribute_not_exists(pk) OR reservedMicroyen <= :remaining',
      ExpressionAttributeValues: { ':remaining': 15_000_000 - 143, ':amount': 143, ':reset': 12345 },
    } },
  ]);
});

it('月別の残額不足だけを利用枠超過として扱い、DynamoDB障害と区別する', async () => {
  const repo = new DynamoChatRepository('test');
  const failure = (reason: string) => new TransactionCanceledException({
    message: 'test', $metadata: {}, CancellationReasons: [{ Code: 'None' }, { Code: reason }],
  });
  const reserve = () => repo.reserveFreeChatCost('owner', 'id', '2028-02', 1, 12345);
  send.mockReset().mockRejectedValueOnce(failure('ConditionalCheckFailed')).mockRejectedValueOnce(failure('TransactionConflict'));
  await expect(reserve()).resolves.toBe(false);
  await expect(reserve()).rejects.toBeInstanceOf(TransactionCanceledException);
});
