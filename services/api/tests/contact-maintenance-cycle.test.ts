import { describe, expect, it, vi } from 'vitest';
import { prepareContactMaintenanceRetry, runContactMaintenance, runContactMaintenanceCycle } from '../src/integrations/contact-maintenance.js';

describe('問い合わせ定期走査のチェックポイント', () => {
  it('ページ内障害を後続ページに持ち越し、完了済みの配送走査を再開しない', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const reminder = { schedulePage: vi.fn().mockResolvedValueOnce({
      scheduled: 1, notDue: 0, unresolved: 1, failed: 1, cursor,
    }).mockResolvedValueOnce({ scheduled: 1, notDue: 0, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 1, failed: 0 }) };
    const monitor = vi.fn();
    const first = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1 });
    expect(first.checkpoint.reminder).toEqual({ complete: false, retryRequired: true, cursor });
    expect(first.checkpoint.notification).toEqual({ complete: true, retryRequired: false });
    const second = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1, checkpoint: first.checkpoint });
    expect(second.checkpoint.reminder).toEqual({ complete: true, retryRequired: true });
    expect(reminder.schedulePage).toHaveBeenNthCalledWith(2, cursor);
    expect(notifier.sendPage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
    expect(() => prepareContactMaintenanceRetry(first.checkpoint)).toThrow('走査完了前');
    const retry = prepareContactMaintenanceRetry(second.checkpoint);
    expect(retry).toEqual({
      reminder: { complete: false, retryRequired: false },
      notification: { complete: true, retryRequired: false },
    });
    reminder.schedulePage.mockResolvedValueOnce({ scheduled: 1, notDue: 1, unresolved: 0, failed: 0 });
    const recovered = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1, checkpoint: retry });
    expect(reminder.schedulePage).toHaveBeenNthCalledWith(3, undefined);
    expect(recovered.checkpoint.reminder).toEqual({ complete: true, retryRequired: false });
  });

  it('走査障害の位置を保ち、他方は継続し、配送保留は再走査を必要とする', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `NOTICE#${caseNumber}`, sk: 'PENDING', workQueue: 'CONTACT_NOTICE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const reminder = { schedulePage: vi.fn().mockRejectedValueOnce(new Error('secret'))
      .mockResolvedValueOnce({ scheduled: 0, notDue: 1, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValueOnce({ pending: 1, exhausted: 0, failed: 0, cursor })
      .mockResolvedValueOnce({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn();
    const first = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1 });
    expect(first.summary).toMatchObject({ reminderScanFailed: true, reminderRetryRequired: true, notificationRetryRequired: true });
    const second = await runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1, checkpoint: first.checkpoint });
    expect(second.checkpoint).toEqual({
      reminder: { complete: true, retryRequired: true },
      notification: { complete: true, retryRequired: true },
    });
    expect(notifier.sendPage).toHaveBeenNthCalledWith(2, cursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
  });

  it('監視不能を成功とせず、元の障害内容を漏らさない', async () => {
    const reminder = { schedulePage: vi.fn().mockResolvedValue({ scheduled: 0, notDue: 0, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn().mockRejectedValue(new Error('secret'));
    await expect(runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1 }))
      .rejects.toThrow('問い合わせ処理の監視を記録できませんでした。');
  });

  it('破損した保存状態を走査済みとして扱わない', async () => {
    const reminder = { schedulePage: vi.fn() };
    const notifier = { sendPage: vi.fn() };
    const monitor = vi.fn();
    const checkpoint = {
      reminder: { complete: true, retryRequired: false, cursor: { pk: 'secret' } },
      notification: { complete: true, retryRequired: false },
    };
    await expect(runContactMaintenanceCycle({ reminder, notifier, monitor, maxPages: 1, checkpoint }))
      .rejects.toThrow('走査状態が不正です。');
    expect(() => prepareContactMaintenanceRetry(checkpoint)).toThrow('走査状態が不正です。');
    expect(reminder.schedulePage).not.toHaveBeenCalled();
    expect(notifier.sendPage).not.toHaveBeenCalled();
    await expect(runContactMaintenanceCycle({
      reminder, notifier, monitor, maxPages: 1,
      checkpoint: {
        reminder: { complete: true, retryRequired: false, extra: true } as never,
        notification: { complete: true, retryRequired: false },
      },
    })).rejects.toThrow('走査状態が不正です。');
  });

  it('不正なページ結果を失敗として保持し、もう一方の走査は継続する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const reminder = { schedulePage: vi.fn().mockResolvedValueOnce({
      scheduled: -1, notDue: 0, unresolved: 0, failed: 0,
    }).mockResolvedValueOnce({ scheduled: 1, notDue: 0, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValueOnce({
      pending: 0, exhausted: 0, failed: 0, cursor: [],
    }).mockResolvedValueOnce({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn();
    const checkpoint = {
      reminder: { complete: false, retryRequired: false, cursor },
      notification: { complete: false, retryRequired: false },
    };
    const input = { reminder, notifier, monitor, maxPages: 1, checkpoint };
    const first = await runContactMaintenanceCycle(input);
    expect(first.summary).toMatchObject({ reminderScanFailed: true, notificationScanFailed: true });
    expect(first.checkpoint.reminder).toEqual({ ...checkpoint.reminder, retryRequired: true });
    expect(first.checkpoint.notification).toEqual({ complete: false, retryRequired: true });
    const second = await runContactMaintenanceCycle({ ...input, checkpoint: first.checkpoint });
    expect(second.checkpoint.reminder).toEqual({ complete: true, retryRequired: true });
    expect(second.checkpoint.notification).toEqual({ complete: true, retryRequired: true });
    expect(reminder.schedulePage).toHaveBeenLastCalledWith(cursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
  });

  it('未知キーや停滞カーソルを終端とせず再試行対象にする', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const monitor = vi.fn();
    const malformed = await runContactMaintenanceCycle({
      reminder: { schedulePage: vi.fn().mockResolvedValue({
        scheduled: 1, notDue: 0, unresolved: 0, failed: 0, cursor: { ...cursor, extra: 'unknown' },
      }) },
      notifier: { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) },
      monitor, maxPages: 1,
    });
    expect(malformed.summary).toMatchObject({
      reminderScanFailed: true, reminderComplete: false, reminderRetryRequired: true,
    });

    const stalled = await runContactMaintenanceCycle({
      reminder: { schedulePage: vi.fn().mockResolvedValue({ scheduled: 0, notDue: 0, unresolved: 0, failed: 0, cursor }) },
      notifier: { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) },
      monitor, maxPages: 2,
      checkpoint: {
        reminder: { complete: false, retryRequired: false, cursor },
        notification: { complete: true, retryRequired: false },
      },
    });
    expect(stalled.summary).toMatchObject({
      reminderScanFailed: true, reminderComplete: false, reminderRetryRequired: true,
    });
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(caseNumber);
  });

  it('既存 API は旧形式の結果と監視内容を保ち、入力カーソルから再開する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const reminder = { schedulePage: vi.fn().mockRejectedValue(new Error('secret')) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 1, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn();
    const result = await runContactMaintenance({ reminder, notifier, monitor, maxPages: 1, reminderCursor: cursor });
    const summary = {
      scheduled: 0, notDue: 0, unresolved: 0, reminderFailed: 0, pending: 1, exhausted: 0,
      notificationFailed: 0, reminderScanFailed: true, notificationScanFailed: false,
      reminderIncomplete: true, notificationIncomplete: false,
    };
    expect(result).toEqual({ summary, reminderCursor: cursor });
    expect(reminder.schedulePage).toHaveBeenCalledWith(cursor);
    expect(monitor).toHaveBeenCalledExactlyOnceWith(summary);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
  });
});
