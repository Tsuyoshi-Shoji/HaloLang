import { describe, expect, it, vi } from 'vitest';
import {
  ContactMaintenanceCheckpointRunner,
  type ContactMaintenanceStateProvider,
  type ContactMaintenanceStoredState,
} from '../src/integrations/contact-maintenance-checkpoint-runner.js';

const initialRevision = 'd570796b-92c7-41e6-bf13-386ad481278e';
const caseId = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const cursor = {
  pk: `CASE#${caseId}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
  workOrder: `000000000100#${caseId}`,
};

class FakeState implements ContactMaintenanceStateProvider {
  value: unknown = { revision: initialRevision, phase: 'idle' };
  read = vi.fn(async (): Promise<unknown> => structuredClone(this.value));
  compareAndSwap = vi.fn(async (revision: string, next: ContactMaintenanceStoredState) => {
    const current = this.value as ContactMaintenanceStoredState | undefined;
    if (current?.revision !== revision) return false;
    this.value = structuredClone(next);
    return true;
  });
}

function inputs(state: ContactMaintenanceStateProvider, clock: () => number = () => 1_000_000) {
  return {
    state,
    reminder: { schedulePage: vi.fn().mockResolvedValue({ scheduled: 0, notDue: 0, unresolved: 0, failed: 0 }) },
    notifier: { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) },
    monitor: vi.fn().mockResolvedValue(undefined),
    maxPages: 1,
    clock,
    leaseMs: 60_000,
  };
}

describe('問い合わせcheckpointの耐久 runner', () => {
  it('新しいrunnerでcursorを再開し、監視失敗後は同じreportIdを再送する', async () => {
    const state = new FakeState();
    const input = inputs(state);
    input.reminder.schedulePage
      .mockResolvedValueOnce({ scheduled: 0, notDue: 0, unresolved: 0, failed: 1, cursor })
      .mockResolvedValueOnce({ scheduled: 1, notDue: 0, unresolved: 0, failed: 0 });
    input.monitor.mockRejectedValueOnce(new Error('private error'));

    const first = await new ContactMaintenanceCheckpointRunner(input).run();
    const stored = state.value as ContactMaintenanceStoredState;
    const reportId = stored.pendingReportId;
    expect(first.monitorRecorded).toBe(false);
    expect(reportId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(stored.phase).toBe('idle');
    expect(stored.checkpoint?.reminder.cursor).toEqual(cursor);
    expect(JSON.stringify(input.monitor.mock.calls)).not.toContain(caseId);

    const second = await new ContactMaintenanceCheckpointRunner(input).run();
    expect(second.monitorRecorded).toBe(true);
    expect(input.reminder.schedulePage).toHaveBeenCalledTimes(1);
    expect(input.monitor.mock.calls[0]?.[1]).toBe(reportId);
    expect(input.monitor.mock.calls[1]?.[1]).toBe(reportId);
    expect((state.value as ContactMaintenanceStoredState).pendingReportId).toBeUndefined();

    const third = await new ContactMaintenanceCheckpointRunner(input).run();
    expect(third.summary.scheduled).toBe(1);
    expect(input.reminder.schedulePage).toHaveBeenNthCalledWith(2, cursor);
  });

  it('期限切れleaseはCAS後に復旧し、未期限切れのleaseは並行実行を拒否する', async () => {
    const state = new FakeState();
    state.value = { revision: initialRevision, phase: 'running', leaseUntilMs: 999_999 };
    const input = inputs(state);
    await expect(new ContactMaintenanceCheckpointRunner(input).run()).resolves.toMatchObject({
      monitorRecorded: true,
    });
    expect(state.compareAndSwap).toHaveBeenCalledTimes(6);

    const active = new FakeState();
    active.value = { revision: initialRevision, phase: 'running', leaseUntilMs: 1_000_001 };
    const activeInput = inputs(active);
    await expect(new ContactMaintenanceCheckpointRunner(activeInput).run()).rejects.toThrow('実行中');
    expect(activeInput.reminder.schedulePage).not.toHaveBeenCalled();
    expect(activeInput.monitor).not.toHaveBeenCalled();
  });

  it('ページごとのcheckpointと累積集計を再起動後に再開する', async () => {
    const state = new FakeState();
    const input = inputs(state);
    input.reminder.schedulePage
      .mockResolvedValueOnce({ scheduled: 2, notDue: 0, unresolved: 0, failed: 0, cursor })
      .mockResolvedValueOnce({ scheduled: 3, notDue: 0, unresolved: 0, failed: 0 });

    await new ContactMaintenanceCheckpointRunner(input).run();
    const afterFirst = state.value as ContactMaintenanceStoredState;
    expect(afterFirst.partialSummary?.scheduled).toBe(2);
    expect(afterFirst.checkpoint?.reminder.cursor).toEqual(cursor);

    const resumed = await new ContactMaintenanceCheckpointRunner(input).run();
    expect(resumed.summary.scheduled).toBe(5);
    expect(input.reminder.schedulePage).toHaveBeenNthCalledWith(2, cursor);
    expect(input.notifier.sendPage).toHaveBeenCalledTimes(1);
  });

  it('複数runnerのCAS競合では片方だけが走査する', async () => {
    const state = new FakeState();
    const input = inputs(state);
    const settled = await Promise.allSettled([
      new ContactMaintenanceCheckpointRunner(input).run(),
      new ContactMaintenanceCheckpointRunner(input).run(),
    ]);
    expect(settled.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(settled.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(input.reminder.schedulePage).toHaveBeenCalledTimes(1);
    expect(input.notifier.sendPage).toHaveBeenCalledTimes(1);
  });

  it('欠落・破損状態と保存競合を初期状態として扱わない', async () => {
    for (const invalid of [
      undefined,
      { revision: 'bad', phase: 'idle' },
      { revision: initialRevision, phase: 'running', leaseUntilMs: 'later' },
      {
        revision: initialRevision, phase: 'idle',
        checkpoint: { reminder: { complete: true, retryRequired: false, cursor: { pk: 'secret' } },
          notification: { complete: true, retryRequired: false } },
      },
    ]) {
      const state = new FakeState();
      state.value = invalid;
      const input = inputs(state);
      await expect(new ContactMaintenanceCheckpointRunner(input).run()).rejects.toThrow();
      expect(input.reminder.schedulePage).not.toHaveBeenCalled();
      expect(state.compareAndSwap).not.toHaveBeenCalled();
    }

    const conflict = new FakeState();
    conflict.compareAndSwap.mockResolvedValueOnce(false);
    const input = inputs(conflict);
    await expect(new ContactMaintenanceCheckpointRunner(input).run()).rejects.toThrow('競合');
    expect(input.reminder.schedulePage).not.toHaveBeenCalled();
  });

  it('monitorの例外内容を返さず、未知の保存結果はlease付き復旧待ちにする', async () => {
    const state = new FakeState();
    const input = inputs(state);
    input.monitor.mockRejectedValueOnce(new Error('private error'));
    const result = await new ContactMaintenanceCheckpointRunner(input).run();
    expect(result.monitorRecorded).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private error');
    expect((state.value as ContactMaintenanceStoredState).pendingReportId).toBeDefined();

    const uncertain = new FakeState();
    const save = uncertain.compareAndSwap.getMockImplementation()!;
    uncertain.compareAndSwap.mockImplementationOnce(save).mockImplementationOnce(async (revision, next) => {
      await save(revision, next);
      throw new Error('private storage detail');
    });
    const uncertainInput = inputs(uncertain);
    await expect(new ContactMaintenanceCheckpointRunner(uncertainInput).run()).rejects.toThrow('保存結果が不明');
    expect(uncertainInput.monitor).not.toHaveBeenCalled();
    expect((uncertain.value as ContactMaintenanceStoredState).phase).toBe('running');
  });
});
