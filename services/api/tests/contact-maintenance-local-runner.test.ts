import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { LocalContactMaintenanceRunner } from '../src/integrations/contact-maintenance-local-runner.js';
import { DynamoContactNotifier } from '../src/integrations/contact-notifier.js';
import { DynamoContactReminder } from '../src/integrations/contact-reminders.js';

beforeEach(() => dbSend.mockReset());

describe('問い合わせメンテナンスのローカル実行', () => {
  it('既存通知処理を模擬配送へ接続する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const now = 1_800_000_000;
    dbSend.mockResolvedValueOnce({ Items: [{ pk: `NOTICE#${caseNumber}`, sk: 'PENDING' }] })
      .mockResolvedValueOnce({ Item: { caseNumber, category: 'privacy_request', ttlAt: now + 3600 } })
      .mockImplementationOnce(async (command: TransactWriteCommand) => {
        const values = command.input.TransactItems?.[1]?.Update?.ExpressionAttributeValues;
        dbSend.mockResolvedValueOnce({ Item: {
          deliveryState: 'sending', deliveryToken: values?.[':token'],
          deliveryAttempts: 1, nextAttemptAt: now + 300,
        } }).mockResolvedValueOnce({ Item: { caseNumber, category: 'privacy_request', ttlAt: now + 3600 } })
          .mockResolvedValueOnce({}).mockResolvedValueOnce({});
        return {};
      });
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const monitor = vi.fn();
    const runner = new LocalContactMaintenanceRunner({
      reminder: { schedulePage: vi.fn().mockResolvedValue({ scheduled: 0, notDue: 0, unresolved: 0, failed: 0 }) },
      notifier: new DynamoContactNotifier('contacts', sender, () => now * 1000),
      monitor, maxPages: 1,
    });
    expect(await runner.run()).toMatchObject({ monitorRecorded: true, summary: { pending: 0, notificationFailed: 0 } });
    expect(sender.send).toHaveBeenCalledOnce();
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(caseNumber);
  });

  it('既存リマインダーをページ継続し、失敗分を先頭から再走査する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const revision = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
    const createdAt = Date.parse('2026-12-01T03:00:00Z') / 1000;
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `${String(createdAt).padStart(12, '0')}#${caseNumber}`,
    };
    const key = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    dbSend.mockResolvedValueOnce({ Items: [key], LastEvaluatedKey: cursor })
      .mockResolvedValueOnce({ Item: { caseNumber, revision: 'invalid' } })
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce({ Items: [key] })
      .mockResolvedValueOnce({
        Item: { caseNumber, revision, category: 'privacy_request', status: 'in_progress', createdAt, ttlAt: createdAt + 30 * 86_400 },
      }).mockResolvedValueOnce({});
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn();
    const runner = new LocalContactMaintenanceRunner({
      reminder: new DynamoContactReminder('contacts', () => false, () => (createdAt + 10 * 86_400) * 1000),
      notifier, monitor, maxPages: 1,
    });

    expect((await runner.run()).summary).toMatchObject({ reminderFailed: 1, reminderComplete: false });
    expect((await runner.run()).summary).toMatchObject({ reminderComplete: true, reminderRetryRequired: true });
    expect((await runner.run()).summary).toMatchObject({ scheduled: 1, reminderRetryRequired: false });
    const queries = dbSend.mock.calls.map(([command]) => command).filter((command) => command instanceof QueryCommand);
    expect(queries[1]?.input.ExclusiveStartKey).toEqual(cursor);
    expect(queries[2]?.input.ExclusiveStartKey).toBeUndefined();
    expect(dbSend.mock.calls.at(-1)?.[0]).toBeInstanceOf(TransactWriteCommand);
    expect(notifier.sendPage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(caseNumber);
  });

  it('監視失敗後は走査を繰り返さず集計を再報告し、例外内容を返さない', async () => {
    const reminder = { schedulePage: vi.fn().mockResolvedValue({ scheduled: 1, notDue: 0, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn().mockRejectedValueOnce(new Error('secret')).mockResolvedValue(undefined);
    const runner = new LocalContactMaintenanceRunner({ reminder, notifier, monitor, maxPages: 1 });
    const first = await runner.run();
    expect(first.monitorRecorded).toBe(false);
    expect(JSON.stringify(first)).not.toContain('secret');
    const second = await runner.run();
    expect(second).toEqual({ summary: first.summary, monitorRecorded: true });
    expect(reminder.schedulePage).toHaveBeenCalledTimes(1);
    expect(notifier.sendPage).toHaveBeenCalledTimes(1);
    await runner.run();
    expect(reminder.schedulePage).toHaveBeenCalledTimes(2);
  });

  it('同一インスタンスの競合を拒否し、失敗後も実行中状態を解除する', async () => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const reminder = { schedulePage: vi.fn().mockImplementationOnce(async () => {
      await wait;
      throw new Error('secret');
    }).mockResolvedValue({ scheduled: 0, notDue: 1, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) };
    const runner = new LocalContactMaintenanceRunner({ reminder, notifier, monitor: vi.fn(), maxPages: 1 });
    const first = runner.run();
    await expect(runner.run()).rejects.toThrow('実行中');
    release();
    expect((await first).summary).toMatchObject({ reminderScanFailed: true, reminderComplete: false });
    expect((await runner.run()).summary).toMatchObject({ reminderComplete: true, reminderRetryRequired: true });
    expect((await runner.run()).summary).toMatchObject({ reminderComplete: true, reminderRetryRequired: false });
  });

  it('予期しない実行例外後も排他状態を戻す', async () => {
    const runner = new LocalContactMaintenanceRunner({
      reminder: { schedulePage: vi.fn() }, notifier: { sendPage: vi.fn() },
      monitor: vi.fn(), maxPages: 0,
    });
    await expect(runner.run()).rejects.toThrow('ページ数が不正');
    await expect(runner.run()).rejects.toThrow('ページ数が不正');
  });
});
