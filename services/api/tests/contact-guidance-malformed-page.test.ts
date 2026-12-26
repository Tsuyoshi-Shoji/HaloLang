import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { DynamoContactAutomaticGuidance } from '../src/integrations/contact-automatic-guidance.js';
import {
  prepareContactGuidanceRetry,
  runContactGuidanceScheduledCycle,
} from '../src/integrations/contact-automatic-guidance-runner.js';

const caseNumber = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const createdAt = 1_800_000_000;
const ttlAt = createdAt + 30 * 86_400;
const now = ttlAt - 7 * 86_400;
const cursor = {
  pk: `CASE#${caseNumber}`,
  sk: 'CASE',
  workQueue: 'CONTACT_CASE',
  workOrder: `${String(createdAt).padStart(12, '0')}#${caseNumber}`,
};
const count = {
  observed: 0,
  meaning: 'cumulative_at_deadline_last_90_days' as const,
  coverage: 'not_guaranteed' as const,
};

beforeEach(() => dbSend.mockReset());

describe('期限前案内の途中ページ異常', () => {
  it('Items が null のページを完了扱いせず同じ位置から再試行し、完了後も再走査を要求する', async () => {
    const deliver = vi.fn().mockResolvedValue('send_accepted');
    const worker = new DynamoContactAutomaticGuidance('contacts', deliver, () => now * 1000);
    const monitor = vi.fn();
    const input = {
      worker,
      monitor,
      dailyCount: { read: vi.fn().mockResolvedValue(count) },
      maxPages: 2,
    };
    dbSend
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor })
      .mockResolvedValueOnce({ Items: null })
      .mockResolvedValueOnce({ Items: [{ pk: cursor.pk, sk: cursor.sk }] })
      .mockResolvedValueOnce({
        Item: {
          category: 'privacy_request',
          status: 'in_progress',
          purchaseDeletionState: 'pending_review',
          matchedDeviceId: 'private-device',
          createdAt,
          ttlAt,
        },
      })
      .mockResolvedValueOnce({});

    const failed = await runContactGuidanceScheduledCycle(input);
    expect(failed.summary.guidance).toMatchObject({
      accepted: 0,
      failed: 1,
      incomplete: true,
    });
    expect(failed.checkpoint).toEqual({
      scanComplete: false,
      retryRequired: true,
      manualReviewRequired: false,
      cursor,
    });
    expect(deliver).not.toHaveBeenCalled();

    const resumed = await runContactGuidanceScheduledCycle({
      ...input,
      checkpoint: failed.checkpoint,
    });
    expect(resumed.summary.guidance).toMatchObject({
      accepted: 1,
      failed: 0,
      incomplete: false,
    });
    expect(resumed.checkpoint).toEqual({
      scanComplete: true,
      retryRequired: true,
      manualReviewRequired: false,
    });
    const retriedQuery = dbSend.mock.calls[2]?.[0] as QueryCommand;
    expect(retriedQuery.input.ExclusiveStartKey).toEqual(cursor);
    const retry = prepareContactGuidanceRetry(resumed.checkpoint);
    const rescanned = await runContactGuidanceScheduledCycle({
      ...input,
      checkpoint: retry,
    });
    expect(rescanned.checkpoint).toEqual({
      scanComplete: true,
      retryRequired: false,
      manualReviewRequired: false,
    });
    expect(deliver).toHaveBeenCalledOnce();
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(caseNumber);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private-device');
  });

  it('Items が省略された空ページは通常の終端として扱う', async () => {
    const worker = new DynamoContactAutomaticGuidance('contacts', vi.fn(), () => now * 1000);
    dbSend.mockResolvedValueOnce({});
    expect(await worker.processPage()).toEqual({
      notDue: 0,
      accepted: 0,
      notSent: 0,
      unknown: 0,
      conflicts: 0,
      unresolved: 0,
      failed: 0,
    });
  });
});
