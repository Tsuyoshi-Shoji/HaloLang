import type { ContactNotificationPageResult } from './contact-notifier.js';
import type { ContactReminderPageResult } from './contact-reminders.js';

type Cursor = Record<string, unknown>;

const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

function validPageCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validDate(value: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validCursor(value: unknown, queue: 'CONTACT_CASE' | 'CONTACT_NOTICE'): value is Cursor | undefined {
  if (value === undefined) return true;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const cursor = value as Record<string, unknown>;
  if (Object.keys(cursor).length !== 4 ||
      Object.keys(cursor).some((key) => !['pk', 'sk', 'workQueue', 'workOrder'].includes(key)) ||
      typeof cursor.pk !== 'string' || typeof cursor.sk !== 'string' ||
      cursor.workQueue !== queue || typeof cursor.workOrder !== 'string') return false;
  const caseMatch = new RegExp(`^CASE#(${uuidPattern})$`, 'i').exec(cursor.pk);
  if (queue === 'CONTACT_CASE') {
    return !!caseMatch && cursor.sk === 'CASE' &&
      new RegExp(`^[0-9]{12,}#${caseMatch[1]}$`, 'i').test(cursor.workOrder);
  }
  const noticeMatch = new RegExp(`^NOTICE#(${uuidPattern})$`, 'i').exec(cursor.pk);
  if (!noticeMatch) return false;
  const reminder = /^REMINDER#([0-9]{4}-[0-9]{2}-[0-9]{2})$/.exec(cursor.sk);
  if (cursor.sk !== 'PENDING' && (!reminder?.[1] || !validDate(reminder[1]))) return false;
  const suffix = reminder ? `#${reminder[1]}` : '';
  return new RegExp(`^[0-9]{12,}#${noticeMatch[1]}${suffix}$`, 'i').test(cursor.workOrder);
}

function cursorKey(cursor: Cursor): string {
  return JSON.stringify(Object.keys(cursor).sort().map((key) => [key, cursor[key]]));
}

export interface ContactMaintenanceScan {
  readonly complete: boolean;
  readonly retryRequired: boolean;
  readonly cursor?: Cursor;
}

export interface ContactMaintenanceCheckpoint {
  readonly reminder: ContactMaintenanceScan;
  readonly notification: ContactMaintenanceScan;
}

export interface ContactMaintenanceCycleSummary {
  readonly scheduled: number;
  readonly notDue: number;
  readonly unresolved: number;
  readonly reminderFailed: number;
  readonly pending: number;
  readonly exhausted: number;
  readonly notificationFailed: number;
  readonly reminderScanFailed: boolean;
  readonly notificationScanFailed: boolean;
  readonly reminderComplete: boolean;
  readonly notificationComplete: boolean;
  readonly reminderRetryRequired: boolean;
  readonly notificationRetryRequired: boolean;
}

export interface ContactMaintenanceCycleProgress {
  readonly checkpoint: ContactMaintenanceCheckpoint;
  readonly summary: ContactMaintenanceCycleSummary;
}

export function validateContactMaintenanceCheckpoint(checkpoint: ContactMaintenanceCheckpoint): void {
  if (!checkpoint || Object.keys(checkpoint).length !== 2 ||
      Object.keys(checkpoint).some((key) => key !== 'reminder' && key !== 'notification')) {
    throw new Error('走査状態が不正です。');
  }
  for (const [scan, queue] of [
    [checkpoint.reminder, 'CONTACT_CASE'],
    [checkpoint.notification, 'CONTACT_NOTICE'],
  ] as const) {
    if (!scan || typeof scan.complete !== 'boolean' || typeof scan.retryRequired !== 'boolean' ||
        Object.keys(scan).some((key) => !['complete', 'retryRequired', 'cursor'].includes(key)) ||
        (scan.cursor !== undefined && (!scan.cursor || typeof scan.cursor !== 'object' ||
          Array.isArray(scan.cursor) || scan.complete || !validCursor(scan.cursor, queue)))) {
      throw new Error('走査状態が不正です。');
    }
  }
}

export function prepareContactMaintenanceRetry(checkpoint: ContactMaintenanceCheckpoint): ContactMaintenanceCheckpoint {
  validateContactMaintenanceCheckpoint(checkpoint);
  if (!checkpoint.reminder.complete || !checkpoint.notification.complete) {
    throw new Error('走査完了前には再走査できません。');
  }
  const restart = (scan: ContactMaintenanceScan): ContactMaintenanceScan =>
    scan.retryRequired ? { complete: false, retryRequired: false } : scan;
  return { reminder: restart(checkpoint.reminder), notification: restart(checkpoint.notification) };
}

// カーソルは識別子を含むため、呼び出し側はログや監視に出さず安全に保管する。
export async function runContactMaintenanceCycle(input: {
  readonly reminder: { schedulePage(cursor?: Cursor): Promise<ContactReminderPageResult> };
  readonly notifier: { sendPage(cursor?: Cursor): Promise<ContactNotificationPageResult> };
  readonly monitor: (summary: ContactMaintenanceCycleSummary) => Promise<void>;
  readonly maxPages: number;
  readonly checkpoint?: ContactMaintenanceCheckpoint;
  readonly initialSummary?: ContactMaintenanceCycleSummary;
  readonly onProgress?: (progress: ContactMaintenanceCycleProgress) => Promise<void>;
}): Promise<{ summary: ContactMaintenanceCycleSummary; checkpoint: ContactMaintenanceCheckpoint }> {
  if (!Number.isSafeInteger(input.maxPages) || input.maxPages < 1) throw new Error('ページ数が不正です。');
  if (input.checkpoint !== undefined) validateContactMaintenanceCheckpoint(input.checkpoint);
  const prior = input.initialSummary ?? {
    scheduled: 0, notDue: 0, unresolved: 0, reminderFailed: 0, pending: 0, exhausted: 0,
    notificationFailed: 0, reminderScanFailed: false, notificationScanFailed: false,
    reminderComplete: false, notificationComplete: false,
    reminderRetryRequired: false, notificationRetryRequired: false,
  };
  if (![prior.scheduled, prior.notDue, prior.unresolved, prior.reminderFailed, prior.pending,
    prior.exhausted, prior.notificationFailed].every(validPageCount) ||
      typeof prior.reminderScanFailed !== 'boolean' || typeof prior.notificationScanFailed !== 'boolean') {
    throw new Error('累積走査結果が不正です。');
  }
  const initial = (): ContactMaintenanceScan => ({ complete: false, retryRequired: false });
  let reminder = input.checkpoint?.reminder ?? initial();
  let notification = input.checkpoint?.notification ?? initial();
  let scheduled = prior.scheduled, notDue = prior.notDue, unresolved = prior.unresolved, reminderFailed = prior.reminderFailed;
  let pending = prior.pending, exhausted = prior.exhausted, notificationFailed = prior.notificationFailed;
  let reminderScanFailed = false, notificationScanFailed = false;
  const reminderCursors = new Set<string>();
  const notificationCursors = new Set<string>();
  if (reminder.cursor) reminderCursors.add(cursorKey(reminder.cursor));
  if (notification.cursor) notificationCursors.add(cursorKey(notification.cursor));
  for (let page = 0; page < input.maxPages && !reminder.complete; page += 1) {
    try {
      const result = await input.reminder.schedulePage(reminder.cursor);
      if (!result || ![result.scheduled, result.notDue, result.unresolved, result.failed,
        scheduled + result.scheduled, notDue + result.notDue, unresolved + result.unresolved,
        reminderFailed + result.failed].every(validPageCount) || !validCursor(result.cursor, 'CONTACT_CASE') ||
        (result.cursor !== undefined && reminderCursors.has(cursorKey(result.cursor)))) {
        throw new Error('リマインダー走査結果が不正です。');
      }
      scheduled += result.scheduled;
      notDue += result.notDue;
      unresolved += result.unresolved;
      reminderFailed += result.failed;
      reminder = {
        complete: !result.cursor,
        retryRequired: reminder.retryRequired || result.unresolved > 0 || result.failed > 0,
        ...(result.cursor ? { cursor: result.cursor } : {}),
      };
      if (result.cursor) reminderCursors.add(cursorKey(result.cursor));
    } catch {
      reminderScanFailed = true;
      reminder = { ...reminder, retryRequired: true };
    }
    await input.onProgress?.({
      checkpoint: { reminder, notification },
      summary: {
        scheduled, notDue, unresolved, reminderFailed, pending, exhausted, notificationFailed,
        reminderScanFailed, notificationScanFailed,
        reminderComplete: reminder.complete, notificationComplete: notification.complete,
        reminderRetryRequired: reminder.retryRequired, notificationRetryRequired: notification.retryRequired,
      },
    });
    if (reminderScanFailed) break;
  }
  for (let page = 0; page < input.maxPages && !notification.complete; page += 1) {
    try {
      const result = await input.notifier.sendPage(notification.cursor);
      if (!result || ![result.pending, result.exhausted, result.failed,
        pending + result.pending, exhausted + result.exhausted, notificationFailed + result.failed]
        .every(validPageCount) || !validCursor(result.cursor, 'CONTACT_NOTICE') ||
        (result.cursor !== undefined && notificationCursors.has(cursorKey(result.cursor)))) {
        throw new Error('通知走査結果が不正です。');
      }
      pending += result.pending;
      exhausted += result.exhausted;
      notificationFailed += result.failed;
      notification = {
        complete: !result.cursor,
        retryRequired: notification.retryRequired || result.pending > 0 || result.failed > 0,
        ...(result.cursor ? { cursor: result.cursor } : {}),
      };
      if (result.cursor) notificationCursors.add(cursorKey(result.cursor));
    } catch {
      notificationScanFailed = true;
      notification = { ...notification, retryRequired: true };
    }
    await input.onProgress?.({
      checkpoint: { reminder, notification },
      summary: {
        scheduled, notDue, unresolved, reminderFailed, pending, exhausted, notificationFailed,
        reminderScanFailed, notificationScanFailed,
        reminderComplete: reminder.complete, notificationComplete: notification.complete,
        reminderRetryRequired: reminder.retryRequired, notificationRetryRequired: notification.retryRequired,
      },
    });
    if (notificationScanFailed) break;
  }
  const summary: ContactMaintenanceCycleSummary = {
    scheduled, notDue, unresolved, reminderFailed, pending, exhausted, notificationFailed,
    reminderScanFailed, notificationScanFailed,
    reminderComplete: reminder.complete, notificationComplete: notification.complete,
    reminderRetryRequired: reminder.retryRequired, notificationRetryRequired: notification.retryRequired,
  };
  try {
    await input.monitor(summary);
  } catch {
    throw new Error('問い合わせ処理の監視を記録できませんでした。');
  }
  return { summary, checkpoint: { reminder, notification } };
}
