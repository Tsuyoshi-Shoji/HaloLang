import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { beforeEach, expect, it, vi } from 'vitest';
import { ValidationCallRepository } from '../src/repositories/validation-call-repository.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const owner = '57f26d92-1b14-4c80-a591-d085c7d26629';
const request = {
  learningLanguage: 'en', voiceType: 'male', conversationMode: 'daily', offerSdp: 'v=0\r\n',
} as const;
const repository = () => new ValidationCallRepository('table', 'a'.repeat(32));

beforeEach(() => { send.mockReset(); });

it('単一通話ロックと冪等印を同一トランザクションで予約する', async () => {
  send.mockResolvedValueOnce({});
  const result = await repository().reserve(owner, 'b'.repeat(48), request);
  expect(result.expiresAt - result.updatedAt).toBe(120);
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('トランザクションがありません。');
  const items = command.input.TransactItems;
  expect(items).toHaveLength(4);
  expect(items?.[2]?.Put).toMatchObject({
    Item: { pk: 'VALIDATION_CALL', sk: 'LOCK', id: result.id },
    ConditionExpression: 'attribute_not_exists(pk)',
  });
  expect(JSON.stringify(items)).not.toContain(request.offerSdp);
  expect(JSON.stringify(items)).not.toContain('b'.repeat(48));
});

it('別通話がロックを保持しているときは予約を拒否する', async () => {
  send.mockRejectedValueOnce(Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' }))
    .mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({ Item: { id: 'existing' } });
  await expect(repository().reserve(owner, 'b'.repeat(48), request)).rejects.toMatchObject({ statusCode: 429 });
  expect(send.mock.calls[1]?.[0]).toBeInstanceOf(GetCommand);
});

it('同一キーの再送は二重開始せず拒否する', async () => {
  send.mockRejectedValueOnce(Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' }))
    .mockResolvedValueOnce({ Item: { fingerprint: 'different' } });
  await expect(repository().reserve(owner, 'b'.repeat(48), request))
    .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
});
