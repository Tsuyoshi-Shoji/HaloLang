type Cursor = Record<string, unknown>;
const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

function validPageCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validCursor(value: unknown): value is Cursor | undefined {
  if (value === undefined) return true;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const cursor = value as Record<string, unknown>;
  if (Object.keys(cursor).length !== 4 ||
      Object.keys(cursor).some((key) => !['pk', 'sk', 'workQueue', 'workOrder'].includes(key)) ||
      typeof cursor.pk !== 'string' || typeof cursor.sk !== 'string' ||
      cursor.workQueue !== 'CONTACT_CASE' || typeof cursor.workOrder !== 'string') return false;
  const match = new RegExp(`^CASE#(${uuidPattern})$`, 'i').exec(cursor.pk);
  return !!match && cursor.sk === 'CASE' &&
    new RegExp(`^[0-9]{12,}#${match[1]}$`, 'i').test(cursor.workOrder);
}

function cursorKey(cursor: Cursor): string {
  return JSON.stringify(Object.keys(cursor).sort().map((key) => [key, cursor[key]]));
}

export async function runContactAutomaticGuidance(input: {
  readonly worker: {
    processPage(cursor?: Cursor): Promise<{
      notDue: number; accepted: number; notSent: number; unknown: number; conflicts: number;
      unresolved: number; failed: number; cursor?: Cursor;
    }>;
  };
  readonly monitor: (summary: {
    notDue: number; accepted: number; notSent: number; unknown: number; conflicts: number;
    unresolved: number; failed: number; incomplete: boolean;
  }) => Promise<void>;
  readonly maxPages: number;
  readonly cursor?: Cursor;
}): Promise<{
  summary: { notDue: number; accepted: number; notSent: number; unknown: number; conflicts: number; unresolved: number; failed: number; incomplete: boolean };
  cursor?: Cursor;
}> {
  if (!Number.isSafeInteger(input.maxPages) || input.maxPages < 1) throw new Error('ページ数が不正です。');
  if (!validCursor(input.cursor)) throw new Error('案内走査状態が不正です。');
  let notDue = 0, accepted = 0, notSent = 0, unknown = 0, conflicts = 0, unresolved = 0, failed = 0;
  let cursor = input.cursor;
  const seenCursors = new Set<string>();
  if (cursor) seenCursors.add(cursorKey(cursor));
  let incomplete = true;
  for (let page = 0; page < input.maxPages; page += 1) {
    try {
      const result = await input.worker.processPage(cursor);
      if (!result || ![result.notDue, result.accepted, result.notSent, result.unknown,
        result.conflicts, result.unresolved, result.failed].every(validPageCount) ||
        !validCursor(result.cursor) ||
        (result.cursor !== undefined && seenCursors.has(cursorKey(result.cursor))) ||
        ![notDue + result.notDue, accepted + result.accepted, notSent + result.notSent,
          unknown + result.unknown, conflicts + result.conflicts, unresolved + result.unresolved,
          failed + result.failed].every(validPageCount)) {
        throw new Error('案内走査結果が不正です。');
      }
      notDue += result.notDue;
      accepted += result.accepted;
      notSent += result.notSent;
      unknown += result.unknown;
      conflicts += result.conflicts;
      unresolved += result.unresolved;
      failed += result.failed;
      cursor = result.cursor;
      if (cursor) seenCursors.add(cursorKey(cursor));
      if (!cursor) { incomplete = false; break; }
    } catch {
      failed += 1;
      break;
    }
  }
  const summary = { notDue, accepted, notSent, unknown, conflicts, unresolved, failed, incomplete };
  try {
    await input.monitor(summary);
  } catch {
    throw new Error('案内処理の監視を記録できませんでした。');
  }
  return { summary, ...(cursor ? { cursor } : {}) };
}

export interface ContactGuidanceCheckpoint {
  readonly scanComplete: boolean;
  readonly retryRequired: boolean;
  readonly manualReviewRequired: boolean;
  readonly cursor?: Cursor;
}

type GuidanceSummary = Awaited<ReturnType<typeof runContactAutomaticGuidance>>['summary'];
type DailyCount = {
  readonly observed: number;
  readonly meaning: 'cumulative_at_deadline_last_90_days';
  readonly coverage: 'not_guaranteed';
};

export interface ContactGuidanceScheduledSummary {
  readonly guidance: GuidanceSummary;
  readonly scanComplete: boolean;
  readonly retryRequired: boolean;
  readonly manualReviewRequired: boolean;
  readonly dailyCount: { readonly status: 'available'; readonly value: DailyCount } | { readonly status: 'unavailable' };
}

function validateGuidanceCheckpoint(checkpoint: ContactGuidanceCheckpoint): void {
  if (!checkpoint || Object.keys(checkpoint).some((key) =>
    !['scanComplete', 'retryRequired', 'manualReviewRequired', 'cursor'].includes(key)) ||
      typeof checkpoint.scanComplete !== 'boolean' ||
      typeof checkpoint.retryRequired !== 'boolean' || typeof checkpoint.manualReviewRequired !== 'boolean' ||
      (checkpoint.cursor !== undefined && (!checkpoint.cursor || typeof checkpoint.cursor !== 'object' ||
        Array.isArray(checkpoint.cursor) || checkpoint.scanComplete || !validCursor(checkpoint.cursor)))) {
    throw new Error('案内走査状態が不正です。');
  }
}

export function prepareContactGuidanceRetry(checkpoint: ContactGuidanceCheckpoint): ContactGuidanceCheckpoint {
  validateGuidanceCheckpoint(checkpoint);
  if (!checkpoint.scanComplete) throw new Error('案内走査完了前には再走査できません。');
  return checkpoint.retryRequired
    ? { scanComplete: false, retryRequired: false, manualReviewRequired: checkpoint.manualReviewRequired }
    : checkpoint;
}

// チェックポイントのカーソルは識別子を含むため、ログ・監視には渡さない。
export async function runContactGuidanceScheduledCycle(input: {
  readonly worker: Parameters<typeof runContactAutomaticGuidance>[0]['worker'];
  readonly dailyCount: { read(): Promise<DailyCount> };
  readonly monitor: (summary: ContactGuidanceScheduledSummary) => Promise<void>;
  readonly maxPages: number;
  readonly checkpoint?: ContactGuidanceCheckpoint;
}): Promise<{ summary: ContactGuidanceScheduledSummary; checkpoint: ContactGuidanceCheckpoint }> {
  if (!Number.isSafeInteger(input.maxPages) || input.maxPages < 1) throw new Error('ページ数が不正です。');
  if (input.checkpoint !== undefined) validateGuidanceCheckpoint(input.checkpoint);
  let checkpoint = input.checkpoint ?? { scanComplete: false, retryRequired: false, manualReviewRequired: false };
  let guidance: GuidanceSummary = {
    notDue: 0, accepted: 0, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 0, incomplete: false,
  };
  if (!checkpoint.scanComplete) {
    const result = await runContactAutomaticGuidance({
      worker: input.worker, maxPages: input.maxPages, cursor: checkpoint.cursor, monitor: async () => {},
    });
    guidance = result.summary;
    checkpoint = {
      scanComplete: !guidance.incomplete,
      retryRequired: checkpoint.retryRequired || guidance.conflicts > 0 || guidance.unresolved > 0 || guidance.failed > 0,
      manualReviewRequired: checkpoint.manualReviewRequired || guidance.notSent > 0 || guidance.unknown > 0,
      ...(result.cursor ? { cursor: result.cursor } : {}),
    };
  }
  let dailyCount: ContactGuidanceScheduledSummary['dailyCount'] = { status: 'unavailable' };
  try {
    const result = await input.dailyCount.read();
    if (!Number.isSafeInteger(result.observed) || result.observed < 0 ||
        result.meaning !== 'cumulative_at_deadline_last_90_days' || result.coverage !== 'not_guaranteed') {
      throw new Error('集計が不正です。');
    }
    dailyCount = { status: 'available', value: {
      observed: result.observed, meaning: result.meaning, coverage: result.coverage,
    } };
  } catch {
    // 集計不能はゼロ件や請求完了と区別して監視する。
  }
  const summary: ContactGuidanceScheduledSummary = {
    guidance, scanComplete: checkpoint.scanComplete, retryRequired: checkpoint.retryRequired,
    manualReviewRequired: checkpoint.manualReviewRequired, dailyCount,
  };
  try {
    await input.monitor(summary);
  } catch {
    throw new Error('案内と日次集計の監視を記録できませんでした。');
  }
  return { summary, checkpoint };
}
