import { beforeEach, describe, expect, it, vi } from 'vitest';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { DynamoContactDailyUnfinishedCount } from '../src/integrations/contact-anonymous-count.js';
import { createContactAutomaticGuidance, DynamoContactAutomaticGuidance } from '../src/integrations/contact-automatic-guidance.js';
import { withContactPurchaseDeletion } from '../src/integrations/contact-admin-operations.js';
import { DynamoContactGuidanceAttempt } from '../src/integrations/contact-guidance-attempt.js';
import {
  prepareContactGuidanceRetry, runContactGuidanceScheduledCycle,
} from '../src/integrations/contact-automatic-guidance-runner.js';

const emptyPage = { notDue: 0, accepted: 0, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 0 };
const count = { observed: 2, meaning: 'cumulative_at_deadline_last_90_days' as const, coverage: 'not_guaranteed' as const };

beforeEach(() => dbSend.mockReset());

describe('期限前案内と日次件数の定期走査', () => {
  it('ページ内障害を再開後も保持し、全ページ後に先頭から再走査する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const worker = { processPage: vi.fn()
      .mockResolvedValueOnce({ ...emptyPage, failed: 1, cursor })
      .mockRejectedValueOnce(new Error('private'))
      .mockResolvedValueOnce({ ...emptyPage, accepted: 1, unknown: 1 })
      .mockResolvedValueOnce({ ...emptyPage, accepted: 1 }) };
    const dailyCount = { read: vi.fn().mockResolvedValue(count) };
    const monitor = vi.fn();
    const input = { worker, dailyCount, monitor, maxPages: 1 };
    const first = await runContactGuidanceScheduledCycle(input);
    expect(first.checkpoint).toEqual({ scanComplete: false, retryRequired: true, manualReviewRequired: false, cursor });
    const failed = await runContactGuidanceScheduledCycle({ ...input, checkpoint: first.checkpoint });
    expect(failed.checkpoint).toEqual(first.checkpoint);
    expect(failed.summary.guidance).toMatchObject({ failed: 1, incomplete: true });
    const resumed = await runContactGuidanceScheduledCycle({ ...input, checkpoint: failed.checkpoint });
    expect(resumed.checkpoint).toEqual({ scanComplete: true, retryRequired: true, manualReviewRequired: true });
    expect(worker.processPage).toHaveBeenNthCalledWith(2, cursor);
    expect(worker.processPage).toHaveBeenNthCalledWith(3, cursor);
    const retry = prepareContactGuidanceRetry(resumed.checkpoint);
    const recovered = await runContactGuidanceScheduledCycle({ ...input, checkpoint: retry });
    expect(worker.processPage).toHaveBeenNthCalledWith(4, undefined);
    expect(recovered.checkpoint).toEqual({ scanComplete: true, retryRequired: false, manualReviewRequired: true });
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
    expect(() => prepareContactGuidanceRetry(first.checkpoint)).toThrow('走査完了前');
  });

  it('件数読取障害は0件と区別し、走査済みなら件数だけを再試行する', async () => {
    const worker = { processPage: vi.fn().mockResolvedValue({ ...emptyPage, notSent: 1 }) };
    const dailyCount = { read: vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(count) };
    const monitor = vi.fn();
    const first = await runContactGuidanceScheduledCycle({ worker, dailyCount, monitor, maxPages: 1 });
    expect(first.summary).toMatchObject({ scanComplete: true, manualReviewRequired: true, dailyCount: { status: 'unavailable' } });
    const second = await runContactGuidanceScheduledCycle({ worker, dailyCount, monitor, maxPages: 1, checkpoint: first.checkpoint });
    expect(second.summary.dailyCount).toEqual({ status: 'available', value: count });
    expect(second.summary.manualReviewRequired).toBe(true);
    expect(worker.processPage).toHaveBeenCalledOnce();
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
  });

  it('実際の案内抽出と日次集計の部品を同じ走査で呼び、期限到来前の請求を完了させない', async () => {
    const caseNumber = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
    const createdAt = 1_800_000_000;
    const ttlAt = createdAt + 30 * 86_400;
    const now = ttlAt - 7 * 86_400;
    const worker = new DynamoContactAutomaticGuidance('contacts', vi.fn().mockResolvedValue('send_unknown'), () => now * 1000);
    const dailyCount = new DynamoContactDailyUnfinishedCount('contacts', () => now * 1000);
    const day = Math.floor(now / 86_400) - 1;
    const label = new Date(day * 86_400_000).toISOString().slice(0, 10);
    dbSend.mockResolvedValueOnce({ Items: [{ pk: `CASE#${caseNumber}`, sk: 'CASE' }] })
      .mockResolvedValueOnce({ Item: {
        category: 'privacy_request', status: 'in_progress', purchaseDeletionState: 'pending_review',
        matchedDeviceId: 'private-device', createdAt, ttlAt,
      } })
      .mockResolvedValueOnce({ Items: [{ pk: 'CONTACT_DAILY', sk: `UNFINISHED#${label}`, count: 2, ttlAt: (day + 91) * 86_400 }] });
    const monitor = vi.fn();
    const result = await runContactGuidanceScheduledCycle({ worker, dailyCount, monitor, maxPages: 1 });
    expect(result.summary).toMatchObject({
      guidance: { unknown: 1 }, manualReviewRequired: true,
      dailyCount: { status: 'available', value: count },
    });
    expect(dbSend).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(caseNumber);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private-device');
  });

  it('送信後に監視が失敗しても再走査時に予約済み結果を確認し、二重送信しない', async () => {
    const caseNumber = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
    const actor = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
    const createdAt = 1_800_000_000;
    const ttlAt = createdAt + 30 * 86_400;
    const now = ttlAt - 7 * 86_400;
    const pending = {
      category: 'privacy_request', status: 'in_progress', purchaseDeletionState: 'pending_review',
      matchedDeviceId: 'private-device', createdAt, ttlAt, revision: actor,
    };
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail: vi.fn().mockResolvedValue({
        ...pending, caseNumber, replyTo: 'private@example.com',
      }), update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    const sender = { send: vi.fn() };
    const worker = createContactAutomaticGuidance('contacts', {
      store, actor, sender, attempts: new DynamoContactGuidanceAttempt('contacts', () => now * 1000),
      monitor: vi.fn(), clock: () => now * 1000,
    });
    const conflict = Object.assign(new Error('private'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });
    const key = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    dbSend.mockResolvedValueOnce({ Items: [key] }).mockResolvedValueOnce({ Item: pending })
      .mockResolvedValueOnce({}).mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Items: [key] }).mockResolvedValueOnce({ Item: pending })
      .mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Responses: [
        { Item: pending },
        { Item: { pk: `GUIDANCE#${caseNumber}`, sk: 'ATTEMPT', token: actor, ttlAt, state: 'send_accepted' } },
      ] });
    const monitor = vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(undefined);
    const input = { worker, dailyCount: { read: vi.fn().mockResolvedValue(count) }, monitor, maxPages: 1 };
    await expect(runContactGuidanceScheduledCycle(input)).rejects.toThrow('案内と日次集計の監視');
    const retry = await runContactGuidanceScheduledCycle(input);
    expect(retry.summary.guidance.accepted).toBe(1);
    expect(sender.send).toHaveBeenCalledOnce();
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private@example.com');
  });

  it('不正な集計・破損したカーソル・監視障害を成功扱いしない', async () => {
    const worker = { processPage: vi.fn().mockResolvedValue(emptyPage) };
    const dailyCount = { read: vi.fn().mockResolvedValue({ ...count, observed: -1 }) };
    const monitor = vi.fn();
    const result = await runContactGuidanceScheduledCycle({ worker, dailyCount, monitor, maxPages: 1 });
    expect(result.summary.dailyCount).toEqual({ status: 'unavailable' });
    const checkpoint = { scanComplete: true, retryRequired: false, manualReviewRequired: false, cursor: { pk: 'private' } };
    await expect(runContactGuidanceScheduledCycle({ worker, dailyCount, monitor, maxPages: 1, checkpoint }))
      .rejects.toThrow('案内走査状態が不正です。');
    monitor.mockRejectedValueOnce(new Error('private'));
    await expect(runContactGuidanceScheduledCycle({ worker, dailyCount, monitor, maxPages: 1 }))
      .rejects.toThrow('案内と日次集計の監視を記録できませんでした。');
  });

  it('不正なページ結果は完了とせず元の位置から再試行する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const worker = { processPage: vi.fn().mockResolvedValueOnce({ ...emptyPage, accepted: NaN })
      .mockResolvedValueOnce({ ...emptyPage, cursor: null })
      .mockResolvedValueOnce({ ...emptyPage, accepted: 1 }) };
    const dailyCount = { read: vi.fn().mockResolvedValue(count) };
    const monitor = vi.fn();
    const input = {
      worker, dailyCount, monitor, maxPages: 1,
      checkpoint: { scanComplete: false, retryRequired: false, manualReviewRequired: false, cursor },
    };
    const first = await runContactGuidanceScheduledCycle(input);
    expect(first.checkpoint).toEqual({ ...input.checkpoint, retryRequired: true });
    expect(first.summary.guidance).toMatchObject({ failed: 1, incomplete: true });
    const second = await runContactGuidanceScheduledCycle({ ...input, checkpoint: first.checkpoint });
    expect(second.checkpoint).toEqual(first.checkpoint);
    const third = await runContactGuidanceScheduledCycle({ ...input, checkpoint: second.checkpoint });
    expect(third.checkpoint).toEqual({ scanComplete: true, retryRequired: true, manualReviewRequired: false });
    expect(worker.processPage).toHaveBeenCalledTimes(3);
    expect(worker.processPage).toHaveBeenLastCalledWith(cursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
  });

  it('未知キーや停滞カーソルのページを成功にしない', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const malformedWorker = {
      processPage: vi.fn().mockResolvedValue({ ...emptyPage, accepted: 1, cursor: { ...cursor, extra: true } }),
    };
    const malformed = await runContactGuidanceScheduledCycle({
      worker: malformedWorker, dailyCount: { read: vi.fn().mockResolvedValue(count) },
      monitor: vi.fn(), maxPages: 1,
    });
    expect(malformed.summary).toMatchObject({
      scanComplete: false, retryRequired: true, guidance: { accepted: 0, failed: 1, incomplete: true },
    });

    const stalledWorker = {
      processPage: vi.fn().mockResolvedValue({ ...emptyPage, cursor }),
    };
    const stalled = await runContactGuidanceScheduledCycle({
      worker: stalledWorker, dailyCount: { read: vi.fn().mockResolvedValue(count) },
      monitor: vi.fn(), maxPages: 2,
      checkpoint: { scanComplete: false, retryRequired: false, manualReviewRequired: false, cursor },
    });
    expect(stalled.summary).toMatchObject({
      scanComplete: false, retryRequired: true, guidance: { failed: 1, incomplete: true },
    });
    expect(() => prepareContactGuidanceRetry({
      scanComplete: true, retryRequired: false, manualReviewRequired: false, unexpected: true,
    } as never)).toThrow('案内走査状態が不正です。');
  });

  it('ページ間の件数が安全な整数を超えるとき、後続位置を保持して障害を監視する', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const worker = { processPage: vi.fn()
      .mockResolvedValueOnce({ ...emptyPage, accepted: Number.MAX_SAFE_INTEGER, cursor })
      .mockResolvedValueOnce({ ...emptyPage, accepted: 1 }) };
    const monitor = vi.fn();
    const result = await runContactGuidanceScheduledCycle({
      worker, dailyCount: { read: vi.fn().mockResolvedValue(count) }, monitor, maxPages: 2,
    });
    expect(result.summary.guidance).toMatchObject({
      accepted: Number.MAX_SAFE_INTEGER, failed: 1, incomplete: true,
    });
    expect(result.checkpoint).toEqual({
      scanComplete: false, retryRequired: true, manualReviewRequired: false, cursor,
    });
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
  });
});
