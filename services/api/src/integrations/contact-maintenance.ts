import type { ContactNotificationPageResult } from './contact-notifier.js';
import type { ContactReminderPageResult } from './contact-reminders.js';
import { runContactMaintenanceCycle } from './contact-maintenance-cycle.js';

export { prepareContactMaintenanceRetry, runContactMaintenanceCycle } from './contact-maintenance-cycle.js';
export type {
  ContactMaintenanceCheckpoint, ContactMaintenanceCycleSummary, ContactMaintenanceScan,
} from './contact-maintenance-cycle.js';

type Cursor = Record<string, unknown>;

function validGuidanceCursor(value: unknown): value is Cursor {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((part) => typeof part === 'string' && part.length > 0);
}

function guidanceCursorKey(cursor: Cursor): string {
  return JSON.stringify(Object.keys(cursor).sort().map((key) => [key, cursor[key]]));
}

export interface ContactMaintenanceSummary {
  readonly scheduled: number;
  readonly notDue: number;
  readonly unresolved: number;
  readonly reminderFailed: number;
  readonly pending: number;
  readonly exhausted: number;
  readonly notificationFailed: number;
  readonly reminderScanFailed: boolean;
  readonly notificationScanFailed: boolean;
  readonly reminderIncomplete: boolean;
  readonly notificationIncomplete: boolean;
}

export async function runContactMaintenance(input: {
  readonly reminder: { schedulePage(cursor?: Cursor): Promise<ContactReminderPageResult> };
  readonly notifier: { sendPage(cursor?: Cursor): Promise<ContactNotificationPageResult> };
  readonly monitor: (summary: ContactMaintenanceSummary) => Promise<void>;
  readonly maxPages: number;
  readonly reminderCursor?: Cursor;
  readonly notificationCursor?: Cursor;
}): Promise<{
  summary: ContactMaintenanceSummary;
  reminderCursor?: Cursor;
  notificationCursor?: Cursor;
}> {
  const toLegacySummary = (summary: Awaited<ReturnType<typeof runContactMaintenanceCycle>>['summary']): ContactMaintenanceSummary => ({
    scheduled: summary.scheduled, notDue: summary.notDue, unresolved: summary.unresolved,
    reminderFailed: summary.reminderFailed, pending: summary.pending, exhausted: summary.exhausted,
    notificationFailed: summary.notificationFailed, reminderScanFailed: summary.reminderScanFailed,
    notificationScanFailed: summary.notificationScanFailed, reminderIncomplete: !summary.reminderComplete,
    notificationIncomplete: !summary.notificationComplete,
  });
  const result = await runContactMaintenanceCycle({
    reminder: input.reminder, notifier: input.notifier, maxPages: input.maxPages,
    checkpoint: {
      reminder: { complete: false, retryRequired: false, ...(input.reminderCursor ? { cursor: input.reminderCursor } : {}) },
      notification: { complete: false, retryRequired: false, ...(input.notificationCursor ? { cursor: input.notificationCursor } : {}) },
    },
    monitor: (summary) => input.monitor(toLegacySummary(summary)),
  });
  return {
    summary: toLegacySummary(result.summary),
    ...(result.checkpoint.reminder.cursor ? { reminderCursor: result.checkpoint.reminder.cursor } : {}),
    ...(result.checkpoint.notification.cursor ? { notificationCursor: result.checkpoint.notification.cursor } : {}),
  };
}

export async function runContactGuidanceMonitor(input: {
  readonly attempts: {
    summarizePage(cursor?: Cursor): Promise<{
      reserved: number; sendUnknown: number; sendAccepted: number; notSent: number; expired: number; failed: number; cursor?: Cursor;
    }>;
  };
  readonly monitor: (summary: {
    reserved: number; sendUnknown: number; sendAccepted: number; notSent: number; expired: number; failed: number; incomplete: boolean;
  }) => Promise<void>;
  readonly maxPages: number;
  readonly cursor?: Cursor;
}): Promise<{
  summary: { reserved: number; sendUnknown: number; sendAccepted: number; notSent: number; expired: number; failed: number; incomplete: boolean };
  cursor?: Cursor;
}> {
  if (!Number.isSafeInteger(input.maxPages) || input.maxPages < 1) throw new Error('ページ数が不正です。');
  let reserved = 0, sendUnknown = 0, sendAccepted = 0, notSent = 0, expired = 0, failed = 0;
  let cursor = input.cursor;
  let incomplete = true;
  const seenCursors = new Set<string>();
  for (let page = 0; page < input.maxPages; page += 1) {
    try {
      if (cursor !== undefined && !validGuidanceCursor(cursor)) throw new Error('走査状態が不正です。');
      if (cursor) seenCursors.add(guidanceCursorKey(cursor));
      const result = await input.attempts.summarizePage(cursor);
      if (!result || ![result.reserved, result.sendUnknown, result.sendAccepted, result.notSent, result.expired, result.failed,
        reserved + result.reserved, sendUnknown + result.sendUnknown, sendAccepted + result.sendAccepted,
        notSent + result.notSent, expired + result.expired, failed + result.failed]
        .every((count) => Number.isSafeInteger(count) && count >= 0)) throw new Error('走査結果が不正です。');
      const next = result.cursor;
      if (next !== undefined &&
          (next === null || typeof next !== 'object' || Array.isArray(next))) throw new Error('走査結果が不正です。');
      const nextCursor = next !== undefined && Object.keys(next).length > 0 ? next : undefined;
      if (nextCursor) {
        if (!validGuidanceCursor(nextCursor) || seenCursors.has(guidanceCursorKey(nextCursor))) {
          throw new Error('走査結果が不正です。');
        }
      }
      reserved += result.reserved;
      sendUnknown += result.sendUnknown;
      sendAccepted += result.sendAccepted;
      notSent += result.notSent;
      expired += result.expired;
      failed += result.failed;
      cursor = nextCursor;
      if (!cursor) { incomplete = false; break; }
    } catch {
      failed = Math.min(failed + 1, Number.MAX_SAFE_INTEGER);
      break;
    }
  }
  const summary = { reserved, sendUnknown, sendAccepted, notSent, expired, failed, incomplete };
  try {
    await input.monitor(summary);
  } catch {
    throw new Error('案内状況の監視を記録できませんでした。');
  }
  return { summary, ...(cursor ? { cursor } : {}) };
}
