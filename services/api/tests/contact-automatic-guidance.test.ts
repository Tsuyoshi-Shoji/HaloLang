import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { createContactAutomaticGuidance, DynamoContactAutomaticGuidance } from '../src/integrations/contact-automatic-guidance.js';
import { withContactPurchaseDeletion } from '../src/integrations/contact-admin-operations.js';
import { runContactAutomaticGuidance } from '../src/integrations/contact-automatic-guidance-runner.js';
import { DynamoContactUnfinishedCount } from '../src/integrations/contact-anonymous-count.js';
import { DynamoContactGuidanceAttempt } from '../src/integrations/contact-guidance-attempt.js';
import { DynamoContactExpiration } from '../src/integrations/contact-expiration.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import type { ContactCipher } from '../src/integrations/contact-cipher.js';

const id = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const id2 = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const createdAt = 1_800_000_000;
const ttlAt = createdAt + 30 * 86_400;
const pending = {
  category: 'privacy_request', status: 'in_progress', purchaseDeletionState: 'pending_review',
  matchedDeviceId: 'private-device', codeHash: 'a'.repeat(64), createdAt, ttlAt,
};
const key = (caseNumber: string) => ({ pk: `CASE#${caseNumber}`, sk: 'CASE' });
const cipher: ContactCipher = { encrypt: vi.fn(), decrypt: vi.fn() };

beforeEach(() => dbSend.mockReset());

describe('購入削除保留の7日前案内', () => {
  it('次回走査は受理済みを再確認し、重複送信せず受理済みとして監視する', async () => {
    const now = ttlAt - 7 * 86_400;
    const detail = vi.fn().mockResolvedValue({
      ...pending, caseNumber: id, revision: id2, replyTo: 'private@example.com',
    });
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail, update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const worker = createContactAutomaticGuidance('contacts', { store, actor: id2, attempts, sender, monitor, clock: () => now * 1000 });
    dbSend.mockResolvedValueOnce({ Items: [key(id)] }).mockResolvedValueOnce({ Item: pending })
      .mockResolvedValueOnce({}).mockResolvedValueOnce({});
    expect((await worker.processPage()).accepted).toBe(1);
    const conflict = Object.assign(new Error(), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });
    dbSend.mockResolvedValueOnce({ Items: [key(id)] }).mockResolvedValueOnce({ Item: pending })
      .mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Responses: [
        { Item: { ...pending, revision: id2 } },
        { Item: { pk: `GUIDANCE#${id}`, sk: 'ATTEMPT', token: id2, ttlAt, state: 'send_accepted' } },
      ] });
    const repeated = await worker.processPage();
    expect(repeated).toEqual({ notDue: 0, accepted: 1, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 0 });
    expect(sender.send).toHaveBeenCalledOnce();
    expect(monitor).toHaveBeenNthCalledWith(2, 'send_accepted');
  });
  it('送信後の結果保存障害と再起動では予約を不明として再送しない', async () => {
    const now = ttlAt - 7 * 86_400;
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail: vi.fn().mockResolvedValue({
        ...pending, caseNumber: id, revision: id2, replyTo: 'private@example.com',
      }), update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const monitor = vi.fn();
    const createWorker = () => createContactAutomaticGuidance('contacts', {
      store, actor: id2, attempts: new DynamoContactGuidanceAttempt('contacts', () => now * 1000),
      sender, monitor, clock: () => now * 1000,
    });
    const conflict = Object.assign(new Error(), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });
    dbSend.mockResolvedValueOnce({ Items: [key(id)] }).mockResolvedValueOnce({ Item: pending })
      .mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ Items: [key(id)] }).mockResolvedValueOnce({ Item: pending })
      .mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Responses: [
        { Item: { ...pending, revision: id2 } },
        { Item: { pk: `GUIDANCE#${id}`, sk: 'ATTEMPT', token: id2, ttlAt, state: 'reserved' } },
      ] });
    expect((await createWorker().processPage()).failed).toBe(1);
    expect((await createWorker().processPage()).unknown).toBe(1);
    expect(sender.send).toHaveBeenCalledOnce();
    expect(monitor.mock.calls).toEqual([['record_failed'], ['send_unknown']]);
  });
  it('対象抽出を監査済み案内と送信予約に接続する', async () => {
    const now = ttlAt - 7 * 86_400;
    const detail = vi.fn().mockResolvedValue({
      ...pending, caseNumber: id, revision: id2, replyTo: 'private@example.com',
    });
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail, update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    const attempts = { claim: vi.fn().mockResolvedValue({ kind: 'claimed', token: id2 }), finish: vi.fn().mockResolvedValue(undefined) };
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const worker = createContactAutomaticGuidance('contacts', { store, actor: id2, attempts, sender, monitor, clock: () => now * 1000 });
    dbSend.mockResolvedValueOnce({ Items: [key(id)] }).mockResolvedValueOnce({ Item: pending });
    expect(await worker.processPage()).toEqual({ notDue: 0, accepted: 1, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 0 });
    expect(detail).toHaveBeenCalledWith(id, id2);
    expect(attempts.claim).toHaveBeenCalledWith(id, id2, id2, ttlAt);
    expect(sender.send).toHaveBeenCalledOnce();
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private@example.com');
  });
  it('ページを継続し結果不明を件数だけで監視する', async () => {
    const cursor = {
      pk: `CASE#${id2}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `${String(createdAt).padStart(12, '0')}#${id2}`,
    };
    const worker = { processPage: vi.fn().mockResolvedValueOnce({
      notDue: 1, accepted: 0, notSent: 0, unknown: 0, conflicts: 0, unresolved: 1, failed: 0, cursor,
    }).mockResolvedValueOnce({ notDue: 0, accepted: 1, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 1 }) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const result = await runContactAutomaticGuidance({ worker, monitor, maxPages: 2 });
    expect(result.summary).toEqual({ notDue: 1, accepted: 1, notSent: 0, unknown: 0, conflicts: 0, unresolved: 1, failed: 1, incomplete: false });
    expect(worker.processPage).toHaveBeenNthCalledWith(2, cursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(id2);
  });
  it('不正な走査件数を成功扱いせず失敗として監視する', async () => {
    const worker = { processPage: vi.fn().mockResolvedValue({
      notDue: -1, accepted: 0, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 0,
    }) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const result = await runContactAutomaticGuidance({ worker, monitor, maxPages: 1 });
    expect(result.summary).toEqual({
      notDue: 0, accepted: 0, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 1, incomplete: true,
    });
    expect(monitor).toHaveBeenCalledWith(result.summary);
  });
  it('ページ上限と走査障害のカーソルから再開し、監視失敗を隠さない', async () => {
    const cursor = {
      pk: `CASE#${id2}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `${String(createdAt).padStart(12, '0')}#${id2}`,
    };
    const page = { notDue: 0, accepted: 0, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 1 };
    const worker = { processPage: vi.fn().mockResolvedValueOnce({ ...page, cursor })
      .mockRejectedValueOnce(new Error('private error')).mockResolvedValueOnce({ ...page, accepted: 1, failed: 0 }) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const first = await runContactAutomaticGuidance({ worker, monitor, maxPages: 1 });
    expect(first).toEqual({ summary: { ...page, incomplete: true }, cursor });
    const failed = await runContactAutomaticGuidance({ worker, monitor, maxPages: 1, cursor: first.cursor });
    expect(failed).toEqual({ summary: { ...page, incomplete: true }, cursor });
    const resumed = await runContactAutomaticGuidance({ worker, monitor, maxPages: 1, cursor: failed.cursor });
    expect(resumed.summary).toEqual({ ...page, accepted: 1, failed: 0, incomplete: false });
    expect(worker.processPage).toHaveBeenNthCalledWith(2, cursor);
    expect(worker.processPage).toHaveBeenNthCalledWith(3, cursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toMatch(/private/);
    monitor.mockRejectedValueOnce(new Error('private error'));
    worker.processPage.mockResolvedValueOnce(page);
    await expect(runContactAutomaticGuidance({ worker, monitor, maxPages: 1 })).rejects.toThrow('案内処理の監視');
  });
  it('7日前の境界から期限直前までだけ対象にする', async () => {
    let now = ttlAt - 7 * 86_400 - 1;
    const deliver = vi.fn().mockResolvedValue('send_accepted');
    const worker = new DynamoContactAutomaticGuidance('contacts', deliver, () => now * 1000);
    for (const [time, expected] of [
      [ttlAt - 7 * 86_400 - 1, 'notDue'], [ttlAt - 7 * 86_400, 'accepted'],
      [ttlAt - 1, 'accepted'], [ttlAt, 'unresolved'],
    ] as const) {
      now = time;
      dbSend.mockResolvedValueOnce({ Items: [key(id)] }).mockResolvedValueOnce({ Item: pending });
      expect((await worker.processPage())[expected]).toBe(1);
    }
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(dbSend.mock.calls[1]?.[0]).toBeInstanceOf(GetCommand);
  });

  it('未確認・完了・欠落・結果不明を成功とせず後続ケースと次ページを処理する', async () => {
    const cursor = { pk: 'CASE#private', sk: 'CASE' };
    const deliver = vi.fn().mockResolvedValue('send_unknown');
    const worker = new DynamoContactAutomaticGuidance('contacts', deliver, () => (ttlAt - 1) * 1000);
    dbSend.mockResolvedValueOnce({ Items: [key(id), key(id2), key(id), key(id)], LastEvaluatedKey: cursor })
      .mockResolvedValueOnce({ Item: { ...pending, matchedDeviceId: undefined } })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Item: { ...pending, status: 'completed' } })
      .mockResolvedValueOnce({ Item: pending });
    expect(await worker.processPage()).toEqual({ notDue: 0, accepted: 0, notSent: 0, unknown: 1, conflicts: 0, unresolved: 1, failed: 2, cursor });
    expect(deliver).toHaveBeenCalledTimes(1);
  });
  it('個別配送の例外・不正な結果を障害として数え後続を続行する', async () => {
    const deliver = vi.fn().mockRejectedValueOnce(new Error('private error'))
      .mockResolvedValueOnce(undefined).mockResolvedValueOnce('send_accepted');
    const worker = new DynamoContactAutomaticGuidance('contacts', deliver, () => (ttlAt - 1) * 1000);
    dbSend.mockResolvedValueOnce({ Items: [key(id), key(id2), key(id)] })
      .mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({ Item: pending })
      .mockResolvedValueOnce({ Item: pending });
    expect(await worker.processPage()).toEqual({
      notDue: 0, accepted: 1, notSent: 0, unknown: 0, conflicts: 0, unresolved: 0, failed: 2,
    });
  });
});

describe('匿名未完件数', () => {
  it('欠落の可能性がある集計を正確な件数と誤認させない', async () => {
    const counter = new DynamoContactUnfinishedCount('contacts');
    dbSend.mockResolvedValueOnce({}).mockResolvedValueOnce({ Item: { count: 2 } })
      .mockResolvedValueOnce({ Item: { earlyDeletion: true } })
      .mockResolvedValueOnce({ Item: { count: -1 } });
    expect(await counter.read()).toEqual({ observed: 0, meaning: 'cumulative_at_removal', coverage: 'not_guaranteed', earlyDeletion: false });
    expect(await counter.read()).toEqual({ observed: 2, meaning: 'cumulative_at_removal', coverage: 'not_guaranteed', earlyDeletion: false });
    expect(await counter.read()).toEqual({ observed: 0, meaning: 'cumulative_at_removal', coverage: 'not_guaranteed', earlyDeletion: true });
    await expect(counter.read()).rejects.toThrow();
  });
  it('期限到来の保留ケース削除と匿名カウンター加算を原子的に実行する', async () => {
    dbSend.mockResolvedValueOnce({ Items: [{ ...key(id), ttlAt, purchaseDeletionState: 'pending_review' }] })
      .mockResolvedValueOnce({});
    expect(await new DynamoContactExpiration('contacts', () => ttlAt * 1000).deletePage()).toEqual({ deleted: 1, changed: 0 });
    const tx = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    const items = tx.input.TransactItems!;
    expect(items).toHaveLength(2);
    expect(items[0]!.Delete!.ConditionExpression).toContain('purchaseDeletionState = :pending');
    const count = items[1]!.Update!;
    expect(count.Key).toEqual({ pk: 'CONTACT_METRICS', sk: 'UNFINISHED' });
    expect(JSON.stringify(count)).not.toContain(id);
    expect(JSON.stringify(count)).not.toContain('private-device');
  });

  it('TTL先行削除済みは推測せず、条件競合で二重計上しない', async () => {
    const worker = new DynamoContactExpiration('contacts', () => ttlAt * 1000);
    dbSend.mockResolvedValueOnce({ Items: [] });
    expect(await worker.deletePage()).toEqual({ deleted: 0, changed: 0 });
    expect(dbSend).toHaveBeenCalledTimes(1);
    const conflict = Object.assign(new Error(), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });
    dbSend.mockResolvedValueOnce({ Items: [{ ...key(id), ttlAt, purchaseDeletionState: 'pending_review' }] })
      .mockRejectedValueOnce(conflict);
    expect(await worker.deletePage()).toEqual({ deleted: 0, changed: 1 });
  });

  it('期限削除の応答喪失後に対象がなければ再計上せず結果を推測しない', async () => {
    const worker = new DynamoContactExpiration('contacts', () => ttlAt * 1000);
    dbSend.mockResolvedValueOnce({ Items: [{ ...key(id), ttlAt, purchaseDeletionState: 'pending_review' }] })
      .mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({ Items: [] });
    await expect(worker.deletePage()).rejects.toThrow();
    expect(await worker.deletePage()).toEqual({ deleted: 0, changed: 0 });
    expect(dbSend.mock.calls.filter(([command]) => command instanceof TransactWriteCommand)).toHaveLength(1);
  });

  it('保留との競合時に通常の期限削除が匿名件数を飛ばさない', async () => {
    dbSend.mockResolvedValueOnce({ Items: [{ ...key(id), ttlAt }] }).mockResolvedValueOnce({});
    await new DynamoContactExpiration('contacts', () => ttlAt * 1000).deletePage();
    const deletion = dbSend.mock.calls[1]?.[0] as DeleteCommand;
    expect(deletion.input.ConditionExpression).toContain('attribute_not_exists(purchaseDeletionState)');
  });

  it('期限前手動削除は未完件数を加算せず、欠落を匿名で記録する', async () => {
    const admin = new DynamoContactAdminStore('contacts', cipher, () => (ttlAt - 10) * 1000);
    dbSend.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    await admin.remove(id, id2);
    const tx = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(tx.input.TransactItems![0]!.Delete!.ConditionExpression).toContain('purchaseDeletionState = :pending');
    const counter = tx.input.TransactItems!.find((item) => item.Update?.Key?.pk === 'CONTACT_METRICS');
    expect(counter?.Update?.UpdateExpression).toBe('SET earlyDeletion = :yes');
    expect(JSON.stringify(counter)).not.toContain(id);
    dbSend.mockResolvedValueOnce({ Item: { createdAt } }).mockResolvedValueOnce({});
    await admin.remove(id, id2);
    const normal = dbSend.mock.calls[3]?.[0] as TransactWriteCommand;
    expect(normal.input.TransactItems![0]!.Delete!.ConditionExpression).toContain('attribute_not_exists(purchaseDeletionState)');
    expect(normal.input.TransactItems!.some((item) => item.Update?.Key?.pk === 'CONTACT_METRICS')).toBe(false);
  });

  it('期限到来以降の手動削除は匿名件数を一度だけ加算する', async () => {
    const admin = new DynamoContactAdminStore('contacts', cipher, () => ttlAt * 1000);
    dbSend.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    await admin.remove(id, id2);
    const tx = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(tx.input.TransactItems![0]!.Delete!.ConditionExpression).toContain('ttlAt = :ttl');
    const counter = tx.input.TransactItems!.find((item) => item.Update?.Key?.pk === 'CONTACT_METRICS');
    expect(counter?.Update?.UpdateExpression).toBe('ADD #count :one');
    dbSend.mockResolvedValueOnce({});
    await expect(admin.remove(id, id2)).rejects.toThrow();
    expect(dbSend).toHaveBeenCalledTimes(3);
  });

  it('期限前手動削除の応答喪失後は同じケースを再計上しない', async () => {
    const admin = new DynamoContactAdminStore('contacts', cipher, () => (ttlAt - 1) * 1000);
    dbSend.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({});
    await expect(admin.remove(id, id2)).rejects.toThrow();
    await expect(admin.remove(id, id2)).rejects.toThrow();
    expect(dbSend.mock.calls.filter(([command]) => command instanceof TransactWriteCommand)).toHaveLength(1);
  });
});
