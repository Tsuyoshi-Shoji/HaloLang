import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { DynamoContactDailyUnfinishedCount } from '../src/integrations/contact-anonymous-count.js';

const daySeconds = 86_400;
const day = 21_000;
const clock = () => (day + 10) * daySeconds * 1000;
const bucket = (offset: number, count = 1) => ({
  pk: 'CONTACT_DAILY',
  sk: `UNFINISHED#${new Date((day + offset) * daySeconds * 1000).toISOString().slice(0, 10)}`,
  count,
  ttlAt: (day + offset + 91) * daySeconds,
});
const key = (offset: number) => ({ pk: bucket(offset).pk, sk: bucket(offset).sk });
const counter = () => new DynamoContactDailyUnfinishedCount('contacts', clock);

beforeEach(() => dbSend.mockReset());

describe('日次未完集計のページ整合性', () => {
  it('空ページを含む前進するページを集約する', async () => {
    dbSend.mockResolvedValueOnce({ Items: [bucket(0, 2)], LastEvaluatedKey: key(0) })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: key(1) })
      .mockResolvedValueOnce({ Items: [bucket(2, 3)], LastEvaluatedKey: {} });
    await expect(counter().read()).resolves.toEqual({
      observed: 5, meaning: 'cumulative_at_deadline_last_90_days', coverage: 'not_guaranteed',
    });
    expect((dbSend.mock.calls[2]?.[0] as QueryCommand).input.ExclusiveStartKey).toEqual(key(1));
  });

  it('範囲外、不正または後退するカーソルを拒否する', async () => {
    for (const cursor of [null, { pk: 'CONTACT_DAILY' }, key(10), { ...key(0), pk: 'OTHER' }, key(-100)]) {
      dbSend.mockReset();
      dbSend.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor });
      await expect(counter().read()).rejects.toThrow('日次集計が不正');
      expect(dbSend).toHaveBeenCalledTimes(1);
    }
    dbSend.mockReset();
    dbSend.mockResolvedValueOnce({ Items: [bucket(2)], LastEvaluatedKey: key(1) });
    await expect(counter().read()).rejects.toThrow('日次集計が不正');
  });

  it('同一カーソルの繰り返しや後退を拒否し無限ループを防ぐ', async () => {
    for (const next of [key(1), key(0)]) {
      dbSend.mockReset();
      dbSend.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: key(1) })
        .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: next });
      await expect(counter().read()).rejects.toThrow('日次集計が不正');
      expect(dbSend).toHaveBeenCalledTimes(2);
    }
  });

  it('重複および逆順バケットを拒否し二重計上しない', async () => {
    for (const items of [[bucket(0), bucket(0)], [bucket(1), bucket(0)]]) {
      dbSend.mockReset();
      dbSend.mockResolvedValueOnce({ Items: items });
      await expect(counter().read()).rejects.toThrow('日次集計が不正');
    }
    dbSend.mockReset();
    dbSend.mockResolvedValueOnce({ Items: [bucket(0)], LastEvaluatedKey: key(0) })
      .mockResolvedValueOnce({ Items: [bucket(0)] });
    await expect(counter().read()).rejects.toThrow('日次集計が不正');
  });

  it('並行読み取りはそれぞれ独立し、途中の保存障害は部分集計を返さない', async () => {
    dbSend.mockResolvedValueOnce({ Items: [bucket(0)], LastEvaluatedKey: key(0) })
      .mockResolvedValueOnce({ Items: [bucket(1, 4)] })
      .mockRejectedValueOnce(new Error('storage unavailable'));
    const [failed, succeeded] = await Promise.allSettled([counter().read(), counter().read()]);
    expect(failed.status).toBe('rejected');
    expect(failed.status === 'rejected' && failed.reason.message).toBe('storage unavailable');
    expect(succeeded.status === 'fulfilled' && succeeded.value.observed).toBe(4);
  });
});
