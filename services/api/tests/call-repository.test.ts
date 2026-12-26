import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { DynamoCallRepository, MemoryCallRepository } from '../src/repositories/call-repository.js';
import { DynamoChatConversations } from '../src/repositories/chat-repository.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

describe('通話の原価・状態管理', () => {
  it('無操作30分で失効し、同じ開始 ID の再利用を拒否する', async () => {
    const calls = new MemoryCallRepository();
    expect(await calls.start('owner', 'call', 'settings', 100)).toBe(1900);
    expect(await calls.isActive('owner', 'call', 'settings', 1899)).toBe(true);
    expect(await calls.isActive('owner', 'call', 'settings', 1900)).toBe(false);
    await expect(calls.start('owner', 'call', 'settings', 1900)).rejects.toMatchObject({ code: 'CALL_ENDED' });
    expect(await calls.start('owner', 'next', 'settings', 1900)).toBe(3700);
  });

  it('プラン変更後も同月累計を維持し、上限ちょうどを許可する', async () => {
    const calls = new MemoryCallRepository();
    await calls.start('owner', 'call', 'settings', 100);
    const reserve = (id: string, amount: number, limit: number) =>
      calls.reserve('owner', 'call', id, '2026-12', amount, limit, 10_000, 101);
    expect(await reserve('one', 200_000_000, 200_000_000)).toBe(true);
    expect(await reserve('two', 1, 200_000_000)).toBe(false);
    expect(await reserve('two', 180_000_000, 380_000_000)).toBe(true);
    expect(await reserve('three', 1, 200_000_000)).toBe(false);
    expect(await calls.reserve('owner', 'call', 'three', '2027-01', 1, 200_000_000, 20_000, 102)).toBe(true);
    await expect(reserve('one', 1, 380_000_000)).rejects.toMatchObject({ code: 'REQUEST_ALREADY_PROCESSED' });
  });

  it('予約失敗やキャンセルによって原価を返還しない', async () => {
    const calls = new MemoryCallRepository();
    await calls.start('owner', 'call', 'settings', 100);
    expect(await calls.reserve('owner', 'call', 'turn', '2026-12', 200_000_000, 200_000_000, 10_000, 101)).toBe(true);
    await calls.cancel('owner', 'call', 'turn', 102);
    expect(await calls.reserve('owner', 'call', 'next', '2026-12', 1, 200_000_000, 10_000, 103)).toBe(false);
  });

  it('DynamoDB 予約は削除ガード・有効通話・キャンセル・重複・月間原価を原子的に確認する', async () => {
    const calls = new DynamoCallRepository('test');
    send.mockReset().mockResolvedValue({});
    expect(await calls.reserve('owner', 'call', 'turn', '2026-12', 100, 200_000_000, 10_000, 100)).toBe(true);
    const command: unknown = send.mock.calls[0]?.[0];
    if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
    expect(command.input.TransactItems).toMatchObject([
      { ConditionCheck: { ConditionExpression: 'attribute_not_exists(pk)' } },
      { Update: { Key: { pk: 'SESSION#device:owner', sk: 'VOICE_CALL' }, ConditionExpression: 'callId = :callId AND #status = :active AND expiresAt > :now' } },
      { ConditionCheck: { Key: { pk: 'SESSION#device:owner', sk: 'VOICE_CANCEL#call#turn' } } },
      { Update: { Key: { pk: 'SESSION#device:owner', sk: 'REQUEST#turn' }, ConditionExpression: '#status = :active AND attribute_not_exists(reservedMicroyen)' } },
      { Update: { Key: { pk: 'SESSION#device:owner', sk: 'VOICE_COST#2026-12' }, ExpressionAttributeValues: { ':remaining': 199_999_900, ':amount': 100, ':reset': 10_000 } } },
    ]);
  });

  it('83日削除ゲートが存在すると新規開始と原価予約を別テーブル条件で拒否する', async () => {
    const calls = new DynamoCallRepository('chat-state', 'feature-switches');
    const gateCondition = {
      ConditionCheck: {
        TableName: 'feature-switches',
        Key: { pk: 'COST_GUARD#CALL_RETENTION_GATE', sk: 'STATE' },
        ConditionExpression: 'attribute_not_exists(pk)',
      },
    };

    send.mockReset().mockResolvedValue({});
    await calls.start('owner', 'call', 'settings', 100);
    let command: unknown = send.mock.calls[0]?.[0];
    if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
    expect(command.input.TransactItems?.[1]).toMatchObject(gateCondition);

    send.mockReset().mockResolvedValue({});
    await calls.reserve('owner', 'call', 'turn', '2026-12', 100, 200_000_000, 10_000, 100);
    command = send.mock.calls[0]?.[0];
    if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
    expect(command.input.TransactItems?.[1]).toMatchObject(gateCondition);

    const gateClosed = new TransactionCanceledException({
      message: 'test',
      $metadata: {},
      CancellationReasons: [
        { Code: 'None' },
        { Code: 'ConditionalCheckFailed' },
        { Code: 'None' },
        { Code: 'None' },
      ],
    });
    send.mockReset().mockRejectedValueOnce(gateClosed).mockRejectedValueOnce(gateClosed);
    await expect(calls.start('owner', 'next-call', 'settings', 100))
      .rejects.toMatchObject({ code: 'FEATURE_NOT_AVAILABLE' });
    await expect(calls.reserve('owner', 'call', 'next-turn', '2026-12', 100, 200_000_000, 10_000, 100))
      .rejects.toMatchObject({ code: 'FEATURE_NOT_AVAILABLE' });
  });

  it('DynamoDB の競合を枠超過と誤認せず、枠超過のみ拒否する', async () => {
    const calls = new DynamoCallRepository('test');
    const failure = (reason: string) => new TransactionCanceledException({
      message: 'test', $metadata: {}, CancellationReasons: [
        { Code: 'None' }, { Code: 'None' }, { Code: 'None' }, { Code: 'None' }, { Code: reason },
      ],
    });
    send.mockReset().mockRejectedValueOnce(failure('ConditionalCheckFailed')).mockRejectedValueOnce(failure('TransactionConflict'));
    const reserve = () => calls.reserve('owner', 'call', 'turn', '2026-12', 1, 200_000_000, 10_000, 100);
    await expect(reserve()).resolves.toBe(false);
    await expect(reserve()).rejects.toBeInstanceOf(TransactionCanceledException);
  });

  it('通話キャンセルを先に受け付けたターンは予約できない', async () => {
    const calls = new MemoryCallRepository();
    await calls.start('owner', 'call', 'settings', 100);
    await calls.cancel('owner', 'call', 'turn', 101);
    await expect(calls.reserve('owner', 'call', 'turn', '2026-12', 1, 200_000_000, 10_000, 102))
      .rejects.toMatchObject({ code: 'TURN_CANCELLED' });
  });

  it('履歴保存と通話終了・キャンセル・削除の競合をトランザクションで防ぐ', async () => {
    const conversations = new DynamoChatConversations('test');
    send.mockReset().mockResolvedValue({});
    await conversations.save('device:owner', 'conversation', {
      partnerId: 'en_male', conversationMode: 'daily', revision: 'turn', history: [],
    }, undefined, { subject: 'owner', callId: 'call', fingerprint: 'settings', requestId: 'turn' });
    const command: unknown = send.mock.calls[0]?.[0];
    if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
    expect(command.input.TransactItems).toMatchObject([
      { ConditionCheck: { ConditionExpression: 'attribute_not_exists(pk)' } },
      { ConditionCheck: { Key: { pk: 'SESSION#device:owner', sk: 'VOICE_CALL' }, ConditionExpression: 'callId = :callId AND fingerprint = :fingerprint AND #status = :active AND expiresAt > :now' } },
      { ConditionCheck: { Key: { pk: 'SESSION#device:owner', sk: 'VOICE_CANCEL#call#turn' }, ConditionExpression: 'attribute_not_exists(pk) OR ttlAt <= :now' } },
      { Put: { Item: { pk: 'OWNER#device:owner', sk: 'CONVERSATION#conversation' } } },
      { Put: { Item: { sk: 'RESPONSE#turn' } } },
    ]);
  });
});
