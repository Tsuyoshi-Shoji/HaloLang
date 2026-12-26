import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { prepareContactMaintenanceRetry, runContactMaintenanceCycle } from '../src/integrations/contact-maintenance.js';
import { DynamoContactReminder } from '../src/integrations/contact-reminders.js';

beforeEach(() => dbSend.mockReset());

describe('問い合わせリマインダーの再走査接続', () => {
  it('ページ内障害を後続ページ後に先頭から再走査し、修復済み対象を登録する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const revision = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
    const createdAt = Date.parse('2026-12-01T03:00:00Z') / 1000;
    const now = createdAt + 10 * 86_400;
    const cursorCase = 'eeb9b89e-6259-4344-892c-8059e2b0106d';
    const cursor = {
      pk: `CASE#${cursorCase}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `${String(createdAt).padStart(12, '0')}#${cursorCase}`,
    };
    const key = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    dbSend.mockResolvedValueOnce({ Items: [key], LastEvaluatedKey: cursor })
      .mockResolvedValueOnce({ Item: { caseNumber, revision: 'invalid' } })
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce({ Items: [key] })
      .mockResolvedValueOnce({
        Item: { caseNumber, revision, category: 'privacy_request', status: 'in_progress', createdAt, ttlAt: createdAt + 30 * 86_400 },
      }).mockResolvedValueOnce({});
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn();
    const first = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1 });
    expect(first.summary).toMatchObject({ reminderFailed: 1, reminderRetryRequired: true, reminderComplete: false });
    const second = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1, checkpoint: first.checkpoint });
    expect(second.summary).toMatchObject({ reminderComplete: true, reminderRetryRequired: true });
    const retry = prepareContactMaintenanceRetry(second.checkpoint);
    const recovered = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1, checkpoint: retry });
    expect(recovered.summary).toMatchObject({ scheduled: 1, reminderComplete: true, reminderRetryRequired: false });
    const queries = dbSend.mock.calls.map(([command]) => command).filter((command) => command instanceof QueryCommand);
    expect(queries[1]?.input.ExclusiveStartKey).toEqual(cursor);
    expect(queries[2]?.input.ExclusiveStartKey).toBeUndefined();
    expect(dbSend.mock.calls.at(-1)?.[0]).toBeInstanceOf(TransactWriteCommand);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
  });
});
