import { describe, expect, it, vi } from 'vitest';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { runContactGuidanceMonitor } from '../src/integrations/contact-maintenance.js';
import { DynamoContactGuidanceAttempt } from '../src/integrations/contact-guidance-attempt.js';

const page = { reserved: 0, sendUnknown: 0, sendAccepted: 0, notSent: 0, expired: 0, failed: 0 };
const cursor = { pk: 'GUIDANCE#private', sk: 'ATTEMPT' };

describe('本人案内監視の不正な走査結果', () => {
  it('既存の案内インデックスの継続キーで後続ページに進む', async () => {
    const indexCursor = { pk: 'GUIDANCE#private', sk: 'ATTEMPT', workQueue: 'CONTACT_GUIDANCE', workOrder: '000000000100#private' };
    dbSend.mockReset();
    dbSend.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: indexCursor }).mockResolvedValueOnce({ Items: [] });
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => 100_000);
    const monitor = vi.fn();
    const result = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 2 });
    expect(result.summary).toEqual({ ...page, incomplete: false });
    const second = dbSend.mock.calls[1]?.[0] as QueryCommand;
    expect(second.input.ExclusiveStartKey).toEqual(indexCursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
  });

  it('各件数が不正なページは集計せず、元のカーソルを保持して障害を監視する', async () => {
    for (const [field, value] of [
      ['reserved', -1], ['sendUnknown', NaN], ['sendAccepted', 1.5],
      ['notSent', '1'], ['expired', null], ['failed', Number.MAX_SAFE_INTEGER + 1],
    ] as const) {
      const attempts = { summarizePage: vi.fn().mockResolvedValue({ ...page, [field]: value }) };
      const monitor = vi.fn();
      const result = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 1, cursor });
      expect(result).toEqual({ summary: { ...page, failed: 1, incomplete: true }, cursor });
      expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
    }
  });

  it('後続ページの異常・加算超過を失敗とし、前の正常ページだけを反映する', async () => {
    const attempts = { summarizePage: vi.fn().mockResolvedValueOnce({
      ...page, reserved: Number.MAX_SAFE_INTEGER, cursor,
    }).mockResolvedValueOnce({ ...page, reserved: 1 }) };
    const monitor = vi.fn();
    const result = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 2 });
    expect(result).toEqual({
      summary: { ...page, reserved: Number.MAX_SAFE_INTEGER, failed: 1, incomplete: true }, cursor,
    });
    expect(attempts.summarizePage).toHaveBeenNthCalledWith(2, cursor);
  });

  it('不正・停滞カーソルは完了とせず、空の継続キーは最終ページとして扱う', async () => {
    for (const next of [null, [], 'invalid', { pk: '' }, { pk: 1 }, { ...cursor }]) {
      const attempts = { summarizePage: vi.fn().mockResolvedValue({ ...page, reserved: 1, cursor: next }) };
      const monitor = vi.fn();
      const result = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 1, cursor });
      expect(result).toEqual({ summary: { ...page, failed: 1, incomplete: true }, cursor });
    }
    const attempts = { summarizePage: vi.fn().mockResolvedValue({ ...page, cursor: {} }) };
    const result = await runContactGuidanceMonitor({ attempts, monitor: vi.fn(), maxPages: 1, cursor });
    expect(result).toEqual({ summary: { ...page, incomplete: false } });
  });

  it('同一走査内でカーソルが循環した場合は直前の位置を保ち、異常ページを数えない', async () => {
    const second = { pk: 'GUIDANCE#next', sk: 'ATTEMPT' };
    const attempts = { summarizePage: vi.fn().mockResolvedValueOnce({
      ...page, reserved: 1, cursor: second,
    }).mockResolvedValueOnce({ ...page, reserved: 1, cursor: { sk: cursor.sk, pk: cursor.pk } }) };
    const monitor = vi.fn();
    const result = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 2, cursor });
    expect(result).toEqual({ summary: { ...page, reserved: 1, failed: 1, incomplete: true }, cursor: second });
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private');
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('GUIDANCE#next');
  });

  it('監視先へのエラーから元の詳細を返さない', async () => {
    const attempts = { summarizePage: vi.fn().mockResolvedValue({ ...page, reserved: -1 }) };
    const monitor = vi.fn().mockRejectedValue(new Error('private'));
    await expect(runContactGuidanceMonitor({ attempts, monitor, maxPages: 1 })).rejects
      .toThrow('案内状況の監視を記録できませんでした。');
  });
});
