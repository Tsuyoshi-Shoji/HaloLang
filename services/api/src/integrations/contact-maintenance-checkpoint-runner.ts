import { randomUUID } from 'node:crypto';
import {
  runContactMaintenanceCycle,
  validateContactMaintenanceCheckpoint,
  type ContactMaintenanceCheckpoint,
  type ContactMaintenanceCycleSummary,
} from './contact-maintenance-cycle.js';
import type { ContactNotificationPageResult } from './contact-notifier.js';
import type { ContactReminderPageResult } from './contact-reminders.js';

type Cursor = Record<string, unknown>;

export interface ContactMaintenanceStoredState {
  readonly revision: string;
  readonly phase: 'idle' | 'running';
  readonly leaseUntilMs?: number;
  readonly checkpoint?: ContactMaintenanceCheckpoint;
  readonly partialSummary?: ContactMaintenanceCycleSummary;
  readonly pendingReport?: ContactMaintenanceCycleSummary;
  readonly pendingReportId?: string;
}

export interface ContactMaintenanceStateProvider {
  read(): Promise<unknown>;
  compareAndSwap(expectedRevision: string, next: ContactMaintenanceStoredState): Promise<boolean>;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const counts = [
  'scheduled', 'notDue', 'unresolved', 'reminderFailed', 'pending', 'exhausted', 'notificationFailed',
] as const;
const flags = [
  'reminderScanFailed', 'notificationScanFailed', 'reminderComplete', 'notificationComplete',
  'reminderRetryRequired', 'notificationRetryRequired',
] as const;

function validSummary(value: unknown): value is ContactMaintenanceCycleSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const summary = value as ContactMaintenanceCycleSummary;
  return Object.keys(summary).length === counts.length + flags.length &&
    Object.keys(summary).every((key) => [...counts, ...flags].includes(key as never)) &&
    counts.every((key) => Number.isSafeInteger(summary[key]) && summary[key] >= 0) &&
    flags.every((key) => typeof summary[key] === 'boolean');
}

function validateState(value: unknown): ContactMaintenanceStoredState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('問い合わせ処理の保存状態が不正です。');
  }
  const state = value as ContactMaintenanceStoredState;
  if (Object.keys(state).some((key) =>
    !['revision', 'phase', 'leaseUntilMs', 'checkpoint', 'partialSummary', 'pendingReport', 'pendingReportId'].includes(key)) ||
      typeof state.revision !== 'string' || !uuidPattern.test(state.revision) ||
      (state.phase !== 'idle' && state.phase !== 'running') ||
      (state.phase === 'idle' && state.leaseUntilMs !== undefined) ||
      (state.phase === 'running' &&
        (!Number.isSafeInteger(state.leaseUntilMs) || (state.leaseUntilMs ?? 0) < 1)) ||
      ((state.pendingReport === undefined) !== (state.pendingReportId === undefined)) ||
      (state.pendingReportId !== undefined && !uuidPattern.test(state.pendingReportId)) ||
      (state.pendingReport !== undefined && (state.checkpoint === undefined || state.partialSummary !== undefined)) ||
      (state.partialSummary !== undefined && state.checkpoint === undefined)) {
    throw new Error('問い合わせ処理の保存状態が不正です。');
  }
  if (state.checkpoint !== undefined) validateContactMaintenanceCheckpoint(state.checkpoint);
  if (state.checkpoint && state.pendingReport === undefined && state.partialSummary === undefined &&
      (state.checkpoint.reminder.complete || state.checkpoint.notification.complete ||
        state.checkpoint.reminder.retryRequired || state.checkpoint.notification.retryRequired ||
        state.checkpoint.reminder.cursor !== undefined || state.checkpoint.notification.cursor !== undefined)) {
    throw new Error('問い合わせ処理の保存状態が不正です。');
  }
  if (state.pendingReport !== undefined) {
    const report = state.pendingReport;
    if (!validSummary(report) ||
        report.reminderComplete !== state.checkpoint?.reminder.complete ||
        report.notificationComplete !== state.checkpoint?.notification.complete ||
        report.reminderRetryRequired !== state.checkpoint?.reminder.retryRequired ||
        report.notificationRetryRequired !== state.checkpoint?.notification.retryRequired) {
      throw new Error('問い合わせ処理の保存状態が不正です。');
    }
  }
  if (state.partialSummary !== undefined) {
    const summary = state.partialSummary;
    if (!validSummary(summary) ||
        summary.reminderComplete !== state.checkpoint?.reminder.complete ||
        summary.notificationComplete !== state.checkpoint?.notification.complete ||
        summary.reminderRetryRequired !== state.checkpoint?.reminder.retryRequired ||
        summary.notificationRetryRequired !== state.checkpoint?.notification.retryRequired) {
      throw new Error('問い合わせ処理の保存状態が不正です。');
    }
  }
  return state;
}

function safeNow(clock: () => number): number {
  const now = clock();
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('問い合わせ処理の時刻が不正です。');
  return now;
}

export class ContactMaintenanceCheckpointRunner {
  constructor(private readonly input: {
    readonly state: ContactMaintenanceStateProvider;
    readonly reminder: { schedulePage(cursor?: Cursor): Promise<ContactReminderPageResult> };
    readonly notifier: { sendPage(cursor?: Cursor): Promise<ContactNotificationPageResult> };
    readonly monitor: (summary: ContactMaintenanceCycleSummary, reportId: string) => Promise<void>;
    readonly maxPages: number;
    readonly clock?: () => number;
    readonly leaseMs?: number;
  }) {}

  async run(): Promise<{ summary: ContactMaintenanceCycleSummary; monitorRecorded: boolean }> {
    const clock = this.input.clock ?? Date.now;
    const now = safeNow(clock);
    const leaseMs = this.input.leaseMs ?? 10 * 60_000;
    if (!Number.isSafeInteger(this.input.maxPages) || this.input.maxPages < 1 ||
        !Number.isSafeInteger(leaseMs) || leaseMs < 60_000 ||
        !Number.isSafeInteger(now + leaseMs)) {
      throw new Error('問い合わせ処理の実行設定が不正です。');
    }
    let state: ContactMaintenanceStoredState;
    try {
      state = validateState(await this.input.state.read());
    } catch {
      throw new Error('問い合わせ処理の保存状態を読み取れないか、不正です。');
    }
    if (state.phase === 'running') {
      if ((state.leaseUntilMs ?? Number.MAX_SAFE_INTEGER) > now) {
        throw new Error('問い合わせ処理は実行中です。');
      }
      state = await this.replace(state, {
        revision: randomUUID(), phase: 'idle', checkpoint: state.checkpoint,
        ...(state.partialSummary ? { partialSummary: state.partialSummary } : {}),
        ...(state.pendingReport ? { pendingReport: state.pendingReport, pendingReportId: state.pendingReportId } : {}),
      });
    }

    state = await this.replace(state, {
      ...state, revision: randomUUID(), phase: 'running', leaseUntilMs: now + leaseMs,
    });
    if (!state.pendingReport || !state.pendingReportId) {
      let checkpoint = state.checkpoint;
      let initialSummary = state.partialSummary;
      if (checkpoint?.reminder.complete && checkpoint.notification.complete) {
        checkpoint = undefined;
        initialSummary = undefined;
      }
      const result = await runContactMaintenanceCycle({
        reminder: this.input.reminder,
        notifier: this.input.notifier,
        maxPages: this.input.maxPages,
        checkpoint,
        initialSummary,
        onProgress: async (progress) => {
          const progressNow = safeNow(clock);
          if (!Number.isSafeInteger(progressNow + leaseMs)) {
            throw new Error('問い合わせ処理の実行設定が不正です。');
          }
          state = await this.replace(state, {
            revision: randomUUID(),
            phase: 'running',
            leaseUntilMs: progressNow + leaseMs,
            checkpoint: progress.checkpoint,
            partialSummary: progress.summary,
          });
        },
        monitor: async () => {},
      });
      state = await this.replace(state, {
        revision: randomUUID(),
        phase: 'running',
        leaseUntilMs: state.leaseUntilMs,
        checkpoint: result.checkpoint,
        pendingReport: result.summary,
        pendingReportId: randomUUID(),
      });
    }

    if (!state.pendingReport || !state.pendingReportId) {
      throw new Error('問い合わせ処理の通知集計を保存できませんでした。');
    }
    const summary = { ...state.pendingReport };
    const reportId = state.pendingReportId;
    let monitorRecorded = false;
    try {
      await this.input.monitor({ ...summary }, reportId);
      monitorRecorded = true;
    } catch {
      // 集計だけを同じreportIdで再送する。監視先はreportIdで重複排除する。
    }
    await this.replace(state, {
      revision: randomUUID(),
      phase: 'idle',
      checkpoint: state.checkpoint,
      ...(!monitorRecorded ? { pendingReport: summary, pendingReportId: reportId } : {}),
      ...(monitorRecorded && state.checkpoint &&
        (!state.checkpoint.reminder.complete || !state.checkpoint.notification.complete)
        ? { partialSummary: summary }
        : {}),
    });
    return { summary, monitorRecorded };
  }

  private async replace(
    previous: ContactMaintenanceStoredState,
    next: ContactMaintenanceStoredState,
  ): Promise<ContactMaintenanceStoredState> {
    let replaced: boolean;
    try {
      replaced = await this.input.state.compareAndSwap(previous.revision, next);
    } catch {
      throw new Error('問い合わせ処理の保存結果が不明です。');
    }
    if (replaced !== true) throw new Error('問い合わせ処理の保存状態が競合しました。');
    return next;
  }
}
