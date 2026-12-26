import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { ContactAdminConflict } from '../src/handlers/contact-admin.js';
import { DynamoContactDailyUnfinishedCount, DynamoContactUnfinishedCount } from '../src/integrations/contact-anonymous-count.js';
import { DynamoContactExpiration } from '../src/integrations/contact-expiration.js';
import { DynamoContactPurchaseDeletionHold } from '../src/integrations/contact-purchase-deletion-hold.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import type { ContactCipher } from '../src/integrations/contact-cipher.js';

const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const revision = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const actor = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const daySeconds = 86_400;
const day = 21_000;
const deadline = day * daySeconds + 1;
const now = deadline - 60;
const confirmed = {
  category: 'privacy_request', status: 'reviewed', revision, createdAt: now - daySeconds,
  ttlAt: deadline, matchedDeviceId: 'private-device', codeHash: 'a'.repeat(64),
};
const pending = {
  ...confirmed, status: 'in_progress', purchaseDeletionState: 'pending_review',
  purchaseDeletionFromRevision: revision, purchaseDeletionBy: actor, purchaseDeletionMetricVersion: 1,
};
const cipher: ContactCipher = { encrypt: vi.fn(), decrypt: vi.fn() };
const bucket = (date: number, count: number) => ({
  pk: 'CONTACT_DAILY',
  sk: `UNFINISHED#${new Date(date * daySeconds * 1000).toISOString().slice(0, 10)}`,
  count,
  ttlAt: (date + 1 + 90) * daySeconds,
});
const cancelled = (reasons: string[]) => Object.assign(new Error('cancelled'), {
  name: 'TransactionCanceledException', CancellationReasons: reasons.map((Code) => ({ Code })),
});

beforeEach(() => { dbSend.mockReset(); });

describe('購入削除保留の日次未完集計', () => {
  it.each(['manual', 'ttl'] as const)('同一保留の競合後に%sでケースが消えても集計を維持する', async (removal) => {
    let stored: Record<string, unknown> | undefined = { ...confirmed };
    let aggregate: Record<string, unknown> | undefined;
    dbSend.mockImplementation(async (command: unknown) => {
      if (command instanceof GetCommand) return stored ? { Item: { ...stored } } : {};
      if (command instanceof TransactWriteCommand) {
        const items = command.input.TransactItems!;
        const hold = items[0]?.Update;
        if (hold) {
          if (!stored || stored.purchaseDeletionState !== undefined) {
            throw cancelled(['ConditionalCheckFailed', 'None', 'None']);
          }
          const value = items[2]!.Update!;
          stored = { ...pending };
          aggregate = { ...value.Key, ttlAt: value.ExpressionAttributeValues![':ttl'], count: 1 };
        } else {
          if (!stored) throw cancelled(['ConditionalCheckFailed']);
          stored = undefined;
        }
        return {};
      }
      if (command instanceof ScanCommand) return { Items: [] };
      if (command instanceof QueryCommand) return { Items: aggregate ? [aggregate] : [] };
      throw new Error('unexpected command');
    });
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    await Promise.all([hold.record(caseNumber, actor, revision), hold.record(caseNumber, actor, revision)]);
    if (removal === 'manual') {
      await new DynamoContactAdminStore('contacts', cipher, () => now * 1000).remove(caseNumber, actor);
    } else {
      stored = undefined;
    }
    expect(await new DynamoContactExpiration('contacts', () => deadline * 1000).deletePage())
      .toEqual({ deleted: 0, changed: 0 });
    expect((await new DynamoContactDailyUnfinishedCount('contacts', () => (day + 1) * daySeconds * 1000).read()).observed)
      .toBe(1);
  });

  it('保留・監査・期限日集計を原子的に記録し、集計に識別子を含めない', async () => {
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockResolvedValueOnce({});
    await new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000).record(caseNumber, actor, revision);
    const tx = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    const [hold, audit, aggregate] = tx.input.TransactItems!;
    expect(hold?.Update?.ConditionExpression).toContain('attribute_not_exists(purchaseDeletionMetricVersion)');
    expect(hold?.Update?.ExpressionAttributeValues?.[':metricVersion']).toBe(1);
    expect(audit?.Put?.Item?.operation).toBe('hold_purchase_deletion');
    expect(aggregate?.Update?.Key).toEqual({ pk: bucket(day, 1).pk, sk: bucket(day, 1).sk });
    expect(aggregate?.Update?.ExpressionAttributeValues?.[':ttl']).toBe((day + 91) * daySeconds);
    expect(aggregate?.Update?.ConditionExpression).toContain('ttlAt = :ttl');
    for (const secret of [caseNumber, actor, revision, confirmed.matchedDeviceId, confirmed.codeHash]) {
      expect(JSON.stringify(aggregate)).not.toContain(secret);
    }
  });

  it('応答喪失・同一操作の再送は二重加算せず、別操作の競合や集計障害を隠さない', async () => {
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({ Item: pending });
    await hold.record(caseNumber, actor, revision);
    await hold.record(caseNumber, actor, revision);
    expect(dbSend.mock.calls.filter(([command]) => command instanceof TransactWriteCommand)).toHaveLength(1);

    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'None', 'None']))
      .mockResolvedValueOnce({ Item: { ...pending, purchaseDeletionBy: revision } });
    await expect(hold.record(caseNumber, actor, revision)).rejects.toBeInstanceOf(ContactAdminConflict);
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockRejectedValueOnce(cancelled(['None', 'None', 'ConditionalCheckFailed']))
      .mockResolvedValueOnce({ Item: confirmed });
    await expect(hold.record(caseNumber, actor, revision)).rejects.toThrow('cancelled');
    dbSend.mockResolvedValueOnce({ Item: confirmed })
      .mockRejectedValueOnce(cancelled(['ConditionalCheckFailed', 'None', 'ProvisionedThroughputExceeded']))
      .mockResolvedValueOnce({ Item: confirmed });
    await expect(hold.record(caseNumber, actor, revision)).rejects.not.toBeInstanceOf(ContactAdminConflict);
    dbSend.mockResolvedValueOnce({ Item: { ...pending, purchaseDeletionMetricVersion: 2 } });
    await expect(hold.record(caseNumber, actor, revision)).rejects.toBeInstanceOf(ContactAdminConflict);
  });

  it('期限直前に受けた操作の遅延確定は期限後になり得る', async () => {
    let time = deadline - 1;
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockImplementationOnce(async () => {
      time = deadline + 1;
      return {};
    });
    await new DynamoContactPurchaseDeletionHold('contacts', () => time * 1000).record(caseNumber, actor, revision);
    const tx = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(tx.input.TransactItems?.[0]?.Update?.ExpressionAttributeValues?.[':now']).toBe(deadline - 1);
    expect(time).toBeGreaterThan(deadline);
  });

  it('新方式の期限前・期限後の手動削除では旧集計を加算せず、保留状態の競合を条件で防ぐ', async () => {
    for (const time of [deadline - 1, deadline]) {
      const store = new DynamoContactAdminStore('contacts', cipher, () => time * 1000);
      dbSend.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
      await store.remove(caseNumber, actor);
      const tx = dbSend.mock.calls.at(-1)?.[0] as TransactWriteCommand;
      expect(tx.input.TransactItems?.[0]?.Delete?.ConditionExpression).toContain('purchaseDeletionMetricVersion = :metricVersion');
      expect(tx.input.TransactItems?.some((item) => item.Update?.Key?.pk === 'CONTACT_METRICS')).toBe(false);
      expect(tx.input.TransactItems?.some((item) => item.Update?.Key?.pk === 'CONTACT_DAILY')).toBe(false);
    }
    dbSend.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(cancelled(['ConditionalCheckFailed']));
    await expect(new DynamoContactAdminStore('contacts', cipher, () => now * 1000).remove(caseNumber, actor))
      .rejects.toThrow('cancelled');
  });

  it('保留中の完了は拒否し、期限日集計を勝手に減算しない', async () => {
    dbSend.mockResolvedValueOnce({ Item: pending });
    await expect(new DynamoContactAdminStore('contacts', cipher, () => now * 1000)
      .complete(caseNumber, actor, 'unable_to_verify')).rejects.toBeInstanceOf(ContactAdminConflict);
    expect(dbSend).toHaveBeenCalledTimes(1);
  });

  it('期限削除は新方式を再計上せず、旧方式だけ従来の集計を行う', async () => {
    const worker = new DynamoContactExpiration('contacts', () => deadline * 1000);
    const key = { pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt: deadline, purchaseDeletionState: 'pending_review' };
    dbSend.mockResolvedValueOnce({ Items: [{ ...key, purchaseDeletionMetricVersion: 1 }, key] })
      .mockResolvedValueOnce({}).mockResolvedValueOnce({});
    expect(await worker.deletePage()).toEqual({ deleted: 2, changed: 0 });
    const newDeletion = dbSend.mock.calls[1]?.[0] as DeleteCommand;
    expect(newDeletion).toBeInstanceOf(DeleteCommand);
    expect(newDeletion.input.ConditionExpression).toContain('purchaseDeletionMetricVersion = :metricVersion');
    const legacy = dbSend.mock.calls[2]?.[0] as TransactWriteCommand;
    expect(legacy.input.TransactItems?.[0]?.Delete?.ConditionExpression)
      .toContain('attribute_not_exists(purchaseDeletionMetricVersion)');
    expect(legacy.input.TransactItems?.[1]?.Update?.Key).toEqual({ pk: 'CONTACT_METRICS', sk: 'UNFINISHED' });
  });

  it('期限削除の条件競合と再走査は新方式を二重計上しない', async () => {
    const worker = new DynamoContactExpiration('contacts', () => deadline * 1000);
    const item = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt: deadline,
      purchaseDeletionState: 'pending_review', purchaseDeletionMetricVersion: 1,
    };
    dbSend.mockResolvedValueOnce({ Items: [item] })
      .mockRejectedValueOnce(Object.assign(new Error('changed'), { name: 'ConditionalCheckFailedException' }))
      .mockResolvedValueOnce({ Items: [] });
    expect(await worker.deletePage()).toEqual({ deleted: 0, changed: 1 });
    expect(await worker.deletePage()).toEqual({ deleted: 0, changed: 0 });
    expect(dbSend.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
  });

  it('TTL先行でケースが消えても保留時の集計を読み、期限日の翌日までは公開しない', async () => {
    const worker = new DynamoContactExpiration('contacts', () => deadline * 1000);
    dbSend.mockResolvedValueOnce({ Items: [] });
    expect(await worker.deletePage()).toEqual({ deleted: 0, changed: 0 });

    const count = new DynamoContactDailyUnfinishedCount('contacts', () => (day + 1) * daySeconds * 1000);
    dbSend.mockResolvedValueOnce({ Items: [bucket(day, 1)] });
    expect(await count.read()).toEqual({
      observed: 1, meaning: 'cumulative_at_deadline_last_90_days', coverage: 'not_guaranteed',
    });
    const query = dbSend.mock.calls.at(-1)?.[0] as QueryCommand;
    expect(query.input.ConsistentRead).toBe(true);
    expect(query.input.ExpressionAttributeValues?.[':end']).toBe(bucket(day, 1).sk);

    dbSend.mockResolvedValueOnce({ Items: [] });
    await new DynamoContactDailyUnfinishedCount('contacts', () => deadline * 1000).read();
    const beforeEnd = dbSend.mock.calls.at(-1)?.[0] as QueryCommand;
    expect(beforeEnd.input.ExpressionAttributeValues?.[':end']).toBe(bucket(day - 1, 1).sk);
  });

  it('複数ページを集約し、90日満了のバケットを除外し不正値や障害を隠さない', async () => {
    const clock = () => (day + 91) * daySeconds * 1000;
    const counter = new DynamoContactDailyUnfinishedCount('contacts', clock);
    const cursor = { pk: 'CONTACT_DAILY', sk: bucket(day + 1, 1).sk };
    dbSend.mockResolvedValueOnce({ Items: [bucket(day + 1, 3)], LastEvaluatedKey: cursor })
      .mockResolvedValueOnce({ Items: [bucket(day + 2, 2)] });
    expect((await counter.read()).observed).toBe(5);
    expect((dbSend.mock.calls[0]?.[0] as QueryCommand).input.ExpressionAttributeValues?.[':start'])
      .toBe(bucket(day + 1, 1).sk);
    expect((dbSend.mock.calls[1]?.[0] as QueryCommand).input.ExclusiveStartKey).toEqual(cursor);
    dbSend.mockResolvedValueOnce({ Items: [{ ...bucket(day + 1, 1), count: -1 }] });
    await expect(counter.read()).rejects.toThrow('日次集計が不正');
    dbSend.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(counter.read()).rejects.toThrow('storage unavailable');
  });

  it('バケットは期限日終端から90日後に条件付きで削除する', async () => {
    const item = bucket(day, 1);
    const worker = new DynamoContactExpiration('contacts', () => item.ttlAt * 1000);
    dbSend.mockResolvedValueOnce({ Items: [item] }).mockResolvedValueOnce({});
    expect(await worker.deletePage()).toEqual({ deleted: 1, changed: 0 });
    const deletion = dbSend.mock.calls[1]?.[0] as DeleteCommand;
    expect(deletion.input.Key).toEqual({ pk: item.pk, sk: item.sk });
    expect(deletion.input.ConditionExpression).toContain('ttlAt = :ttl AND ttlAt <= :now');
    expect(deletion.input.ExpressionAttributeValues?.[':ttl']).toBe(item.ttlAt);
  });

  it('旧方式の削除時集計と新方式の期限到来時集計は別々に読み合算しない', async () => {
    dbSend.mockResolvedValueOnce({ Item: { count: 8, earlyDeletion: true } })
      .mockResolvedValueOnce({ Items: [bucket(day, 2)] });
    const oldCount = await new DynamoContactUnfinishedCount('contacts').read();
    const dailyCount = await new DynamoContactDailyUnfinishedCount(
      'contacts', () => (day + 1) * daySeconds * 1000,
    ).read();
    expect(oldCount).toMatchObject({ observed: 8, meaning: 'cumulative_at_removal', earlyDeletion: true });
    expect(dailyCount).toEqual({
      observed: 2, meaning: 'cumulative_at_deadline_last_90_days', coverage: 'not_guaranteed',
    });
  });

  it('日次集計の不正な失効期限では早期・遅延削除せず障害を返す', async () => {
    const item = bucket(day, 1);
    for (const ttlAt of [item.ttlAt - daySeconds, item.ttlAt + daySeconds]) {
      dbSend.mockReset();
      dbSend.mockResolvedValueOnce({ Items: [{ ...item, ttlAt }] });
      const worker = new DynamoContactExpiration('contacts', () => (item.ttlAt + daySeconds) * 1000);
      await expect(worker.deletePage()).rejects.toThrow('日次集計の失効期限が不正');
      expect(dbSend).toHaveBeenCalledTimes(1);
    }
  });

  it('旧方式の削除と集計で障害が起きたとき、新方式として計上せず障害を返す', async () => {
    const item = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt: deadline, purchaseDeletionState: 'pending_review',
    };
    const worker = new DynamoContactExpiration('contacts', () => deadline * 1000);
    dbSend.mockResolvedValueOnce({ Items: [item] })
      .mockRejectedValueOnce(cancelled(['None', 'ProvisionedThroughputExceeded']));
    await expect(worker.deletePage()).rejects.toThrow('cancelled');
    const tx = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(tx.input.TransactItems).toHaveLength(2);
    expect(tx.input.TransactItems?.[0]?.Delete?.ConditionExpression)
      .toContain('attribute_not_exists(purchaseDeletionMetricVersion)');
    expect(tx.input.TransactItems?.[1]?.Update?.Key).toEqual({ pk: 'CONTACT_METRICS', sk: 'UNFINISHED' });
    expect(tx.input.TransactItems?.some((part) => part.Update?.Key?.pk === 'CONTACT_DAILY')).toBe(false);
  });
});
