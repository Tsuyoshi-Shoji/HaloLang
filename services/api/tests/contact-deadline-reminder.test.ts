import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { DynamoContactExpiration } from '../src/integrations/contact-expiration.js';
import { contactReminderDue, DynamoContactReminder } from '../src/integrations/contact-reminders.js';

const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const secondCase = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const revision = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const createdAt = Date.parse('2026-12-01T03:00:00Z') / 1000;
const ttlAt = createdAt + 30 * 86_400;
const pending = {
  caseNumber, category: 'privacy_request' as const, status: 'in_progress' as const,
  revision, createdAt, ttlAt, purchaseDeletionState: 'pending_review', replyTo: undefined,
};

function cancelled(reasons: string[]) {
  return Object.assign(new Error('transaction cancelled'), {
    name: 'TransactionCanceledException', CancellationReasons: reasons.map((Code) => ({ Code })),
  });
}

beforeEach(() => { dbSend.mockReset(); });

describe('購入削除保留中の既存リマインダーと受付期限', () => {
  it('返信先がなくても期限直前まで内部リマインダーを作り、完了・本人案内とは扱わない', async () => {
    const now = ttlAt - 1;
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    dbSend.mockResolvedValueOnce({});
    expect(await reminder.schedule(pending)).toBe('scheduled');
    const transaction = dbSend.mock.calls[0]?.[0] as TransactWriteCommand;
    const [update, notice] = transaction.input.TransactItems!;
    expect(update?.Update?.UpdateExpression).toBe('SET reminderDay = :day');
    expect(update?.Update?.ConditionExpression).toContain('revision = :revision AND ttlAt = :ttl AND ttlAt > :now AND #status <> :completed');
    expect(notice?.Put?.Item).toMatchObject({ caseNumber, category: 'privacy_request', ttlAt });
    expect(notice?.Put?.Item?.workQueue).toBe('CONTACT_NOTICE');
    expect(JSON.stringify(transaction.input)).not.toContain('replyTo');
    expect(JSON.stringify(transaction.input)).not.toContain('PROOF#');
    expect(transaction.input.TransactItems).toHaveLength(2);
  });

  it('受付期限に達した保留を再通知せず、期限延長も完了処理もしない', async () => {
    expect(contactReminderDue(pending, ttlAt - 1, () => false)).toBe(true);
    expect(contactReminderDue(pending, ttlAt, () => false)).toBe(false);
    const reminder = new DynamoContactReminder('contacts', () => false, () => ttlAt * 1000);
    expect(await reminder.schedule(pending)).toBe('not_due');
    expect(dbSend).not.toHaveBeenCalled();
  });

  it('保留・完了などとの条件競合は飛ばし、同じページの後続通知を継続する', async () => {
    const now = createdAt + 10 * 86_400;
    const cursor = { pk: 'cursor', sk: 'CASE', workQueue: 'CONTACT_CASE', workOrder: 'cursor' };
    dbSend.mockResolvedValueOnce({
      Items: [{ pk: `CASE#${caseNumber}`, sk: 'CASE' }, { pk: `CASE#${secondCase}`, sk: 'CASE' }],
      LastEvaluatedKey: cursor,
    }).mockResolvedValueOnce({ Item: pending })
      .mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'None']))
      .mockResolvedValueOnce({ Item: { ...pending, status: 'completed' } })
      .mockResolvedValueOnce({ Item: { ...pending, caseNumber: secondCase } })
      .mockResolvedValueOnce({});
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    expect(await reminder.schedulePage()).toEqual({ scheduled: 1, notDue: 1, unresolved: 0, failed: 0, cursor });
    expect(dbSend.mock.calls[0]?.[0]).toBeInstanceOf(QueryCommand);
    expect(dbSend.mock.calls[1]?.[0]).toBeInstanceOf(GetCommand);
    const transactions = dbSend.mock.calls.map(([command]) => command)
      .filter((command) => command instanceof TransactWriteCommand) as TransactWriteCommand[];
    expect(transactions).toHaveLength(2);
    expect(transactions[1]?.input.TransactItems?.[1]?.Put?.Item?.caseNumber).toBe(secondCase);
    expect(JSON.stringify(transactions[1]?.input)).not.toContain('PROOF#');
  });

  it('競合後の再読込で当日の通知登録済み・完了済みと確認できれば再登録しない', async () => {
    const now = createdAt + 10 * 86_400;
    const today = new Date((now + 9 * 3600) * 1000).toISOString().slice(0, 10);
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    dbSend.mockRejectedValueOnce(cancelled(['None', 'ConditionalCheckFailed']))
      .mockResolvedValueOnce({ Item: { ...pending, reminderDay: today } });
    expect(await reminder.schedule(pending)).toBe('not_due');
    dbSend.mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'None']))
      .mockResolvedValueOnce({ Item: { ...pending, status: 'completed' } });
    expect(await reminder.schedule(pending)).toBe('not_due');
    expect(dbSend.mock.calls.filter(([command]) => command instanceof TransactWriteCommand)).toHaveLength(2);
    expect(dbSend.mock.calls.filter(([command]) => command instanceof GetCommand)
      .every(([command]) => command.input.ConsistentRead === true)).toBe(true);
  });

  it('競合後も未完なら新しいrevisionで再判定して登録する', async () => {
    const now = createdAt + 10 * 86_400;
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    dbSend.mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'None']))
      .mockResolvedValueOnce({ Item: { ...pending, revision: secondCase } })
      .mockResolvedValueOnce({});
    expect(await reminder.schedule(pending)).toBe('scheduled');
    const second = dbSend.mock.calls[2]?.[0] as TransactWriteCommand;
    expect(second.input.TransactItems?.[0]?.Update?.ExpressionAttributeValues?.[':revision']).toBe(secondCase);
  });

  it('再競合しても未完なら未処理として集計し、後続ケースと次ページを処理する', async () => {
    const now = createdAt + 10 * 86_400;
    const cursor = { pk: 'cursor', sk: 'CASE', workQueue: 'CONTACT_CASE', workOrder: 'cursor' };
    dbSend.mockResolvedValueOnce({
      Items: [{ pk: `CASE#${caseNumber}`, sk: 'CASE' }, { pk: `CASE#${secondCase}`, sk: 'CASE' }],
      LastEvaluatedKey: cursor,
    }).mockResolvedValueOnce({ Item: pending })
      .mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'None']))
      .mockResolvedValueOnce({ Item: { ...pending, revision: secondCase } })
      .mockRejectedValueOnce(cancelled(['None', 'ConditionalCheckFailed']))
      .mockResolvedValueOnce({ Item: pending })
      .mockResolvedValueOnce({ Item: { ...pending, caseNumber: secondCase } })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Items: [] });
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    const first = await reminder.schedulePage();
    expect(first).toEqual({ scheduled: 1, notDue: 0, unresolved: 1, failed: 0, cursor });
    expect(await reminder.schedulePage(first.cursor)).toEqual({ scheduled: 0, notDue: 0, unresolved: 0, failed: 0 });
    const query = dbSend.mock.calls.at(-1)?.[0] as QueryCommand;
    expect(query.input.ExclusiveStartKey).toEqual(cursor);
    expect(dbSend.mock.calls.filter(([command]) => command instanceof TransactWriteCommand)).toHaveLength(3);
  });

  it('欠落・不正状態・保管障害を未処理や障害として集計し、内容を結果へ出さない', async () => {
    const now = createdAt + 10 * 86_400;
    const third = 'd359ad8b-987a-4816-bb70-537df9cbe852';
    dbSend.mockResolvedValueOnce({
      Items: [
        { pk: `CASE#${caseNumber}`, sk: 'CASE' }, { pk: `CASE#${secondCase}`, sk: 'CASE' },
        { pk: `CASE#${third}`, sk: 'CASE' },
      ],
    }).mockRejectedValueOnce(new Error('private@example.com 本文'))
      .mockResolvedValueOnce({ Item: { ...pending, caseNumber: secondCase, revision: 'invalid' } })
      .mockResolvedValueOnce({});
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    const page = await reminder.schedulePage();
    expect(page).toEqual({ scheduled: 0, notDue: 0, unresolved: 1, failed: 2 });
    expect(JSON.stringify(page)).not.toContain('private@example.com');
    dbSend.mockRejectedValueOnce(new Error('private@example.com 本文'));
    await expect(reminder.schedule(pending)).rejects.toThrow('通知予定を処理できませんでした。');
  });

  it('条件競合以外の障害や複合障害は正常な見送りと区別して返す', async () => {
    const now = createdAt + 10 * 86_400;
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    dbSend.mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'ProvisionedThroughputExceeded']));
    await expect(reminder.schedule(pending)).rejects.toThrow();
    dbSend.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(reminder.schedule(pending)).rejects.toThrow();
  });

  it('期限到来時は保留のケースを削除し匿名未完件数を計上するが、完了証跡にはしない', async () => {
    dbSend.mockResolvedValueOnce({ Items: [{ pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt, purchaseDeletionState: 'pending_review' }] })
      .mockResolvedValueOnce({});
    const expiration = new DynamoContactExpiration('contacts', () => ttlAt * 1000);
    expect(await expiration.deletePage()).toEqual({ deleted: 1, changed: 0 });
    expect(dbSend.mock.calls[0]?.[0]).toBeInstanceOf(ScanCommand);
    const transaction = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(transaction.input.TransactItems?.[0]?.Delete?.ConditionExpression).toContain('ttlAt = :ttl AND ttlAt <= :now');
    expect(transaction.input.TransactItems?.[1]?.Update?.Key).toEqual({ pk: 'CONTACT_METRICS', sk: 'UNFINISHED' });
    expect(dbSend.mock.calls).toHaveLength(2);
    expect(JSON.stringify(transaction.input)).not.toContain('PROOF#');
  });
});
