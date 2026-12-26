import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactGetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { createContactApi } from '../src/handlers/contact-api.js';
import { createContactAdmin } from '../src/handlers/contact-admin.js';
import { withContactPurchaseDeletion } from '../src/integrations/contact-admin-operations.js';
import { DynamoContactGuidanceAttempt } from '../src/integrations/contact-guidance-attempt.js';
import { deliverContactGuidance } from '../src/integrations/contact-guidance-delivery.js';
import { runContactGuidanceMonitor, runContactMaintenance } from '../src/integrations/contact-maintenance.js';
import { DynamoContactPurchaseDeletionHold } from '../src/integrations/contact-purchase-deletion-hold.js';
import type { ContactCipher } from '../src/integrations/contact-cipher.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import { DynamoContactStore } from '../src/repositories/contact-repository.js';

const actor = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const key = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const now = 1_800_000_000;
const cipher: ContactCipher = {
  encrypt: async (_, value) => ({ ciphertext: Buffer.from(value), encryptedKey: Buffer.of(1), iv: Buffer.of(2), tag: Buffer.of(3) }),
  decrypt: async (_, value) => Buffer.from(value.ciphertext).toString(),
};

beforeEach(() => dbSend.mockReset());

describe('問い合わせから購入削除保留と本人案内', () => {
  it('受付・端末確認・認可済み保留・案内を接続し、案内を完了とみなさない', async () => {
    const api = createContactApi(new DynamoContactStore('contacts'), cipher, 'a'.repeat(32), () => now * 1000);
    const post = (path: string, value: unknown, device?: string) => api({
      method: 'POST', path, body: JSON.stringify(value), idempotencyKey: key,
      ...(device ? { authenticatedDeviceId: device } : {}),
    });
    dbSend.mockResolvedValueOnce({});
    const issued = await post('/v1/privacy-request-codes', {}, 'device');
    const requestCode = JSON.parse(issued!.body).requestCode as string;
    dbSend.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const accepted = await post('/v1/public/contact', {
      category: 'privacy_request', message: '削除希望', replyTo: 'private@example.com', requestCode, locale: 'ja',
    });
    expect(accepted?.statusCode).toBe(202);
    const caseNumber = JSON.parse(accepted!.body).caseNumber as string;
    const submitted = dbSend.mock.calls[2]?.[0] as TransactWriteCommand;
    expect(submitted.input.TransactItems).toHaveLength(3);
    const saved = submitted.input.TransactItems![0]!.Put!.Item!;
    expect(JSON.stringify(submitted.input)).not.toContain(requestCode);
    const base = { ...saved, revision: key };
    const store = withContactPurchaseDeletion(
      new DynamoContactAdminStore('contacts', cipher, () => now * 1000),
      new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000), () => now * 1000,
    );
    const admin = createContactAdmin(store, async () => actor);
    const holdRequest = {
      method: 'POST', path: `/v1/admin/contacts/${caseNumber}/purchase-deletion-hold`,
      body: JSON.stringify({ expectedRevision: key, deletionRequested: true }), authorization: 'Bearer a.b.c',
    };
    expect((await admin({ ...holdRequest, authorization: undefined })).statusCode).toBe(401);
    expect((await admin({ ...holdRequest, body: JSON.stringify({ expectedRevision: key }) })).statusCode).toBe(400);
    dbSend.mockResolvedValueOnce({ Item: base });
    expect((await admin(holdRequest)).statusCode).toBe(409);
    dbSend.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const confirmation = await post('/v1/privacy-request-confirmations', { caseNumber, requestCode }, 'device');
    expect(confirmation?.statusCode).toBe(200);
    const confirmTransaction = dbSend.mock.calls.at(-1)?.[0] as TransactWriteCommand;
    expect(confirmTransaction.input.TransactItems).toHaveLength(3);
    expect(JSON.stringify(confirmTransaction.input)).not.toContain(requestCode);
    const matched = { ...base, matchedDeviceId: 'device' };
    dbSend.mockResolvedValueOnce({ Item: matched }).mockResolvedValueOnce({});
    expect((await admin(holdRequest)).statusCode).toBe(200);
    const transaction = dbSend.mock.calls.at(-1)?.[0] as TransactWriteCommand;
    expect(transaction.input.TransactItems).toHaveLength(3);
    expect(JSON.stringify(transaction.input.TransactItems![1])).not.toContain('device');
    const pending = { ...matched, status: 'in_progress', purchaseDeletionState: 'pending_review' };
    dbSend.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({})
      .mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const sender = vi.fn().mockResolvedValue(undefined);
    const monitor = vi.fn().mockResolvedValue(undefined);
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    expect(await deliverContactGuidance({ store, caseNumber, actor, attempts, sender: { send: sender }, monitor, clock: () => now * 1000 }))
      .toBe('send_accepted');
    expect(sender).toHaveBeenCalledOnce();
    expect(sender.mock.calls[0]?.[0].message).toContain('解約ではありません');
    expect(monitor).toHaveBeenCalledWith('send_accepted');
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private@example.com');
    dbSend.mockResolvedValueOnce({ Item: pending });
    await expect(store.complete(caseNumber, actor, 'completed')).rejects.toThrow();
  });

  it('未確認・期限切れ・返信先なし・送信障害は完了せず監視する', async () => {
    const detail = vi.fn();
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail, update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    const monitor = vi.fn().mockResolvedValue(undefined);
    const sender = vi.fn().mockRejectedValue(new Error('private@example.com'));
    const attempts = { claim: vi.fn().mockResolvedValue({ kind: 'claimed', token: key }), finish: vi.fn().mockResolvedValue(undefined) };
    const item = {
      caseNumber: actor, category: 'privacy_request', status: 'in_progress',
      matchedDeviceId: 'device', purchaseDeletionState: 'pending_review',
      ttlAt: now + 60, replyTo: 'private@example.com', revision: key,
    };
    for (const [value, expected] of [
      [{ ...item, matchedDeviceId: undefined }, 'conflict'], [{ ...item, ttlAt: now }, 'conflict'],
      [{ ...item, replyTo: null }, 'not_sent'],
    ] as const) {
      detail.mockResolvedValueOnce(value);
      expect(await deliverContactGuidance({ store, caseNumber: actor, actor, attempts, sender: { send: sender }, monitor, clock: () => now * 1000 }))
        .toBe(expected);
    }
    expect(sender).not.toHaveBeenCalled();
    detail.mockResolvedValueOnce(item);
    expect(await deliverContactGuidance({ store, caseNumber: actor, actor, attempts, sender: { send: sender }, monitor, clock: () => now * 1000 }))
      .toBe('send_unknown');
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('private@example.com');
  });

  it('条件競合と送信結果保存障害を区別し、競合時に送信しない', async () => {
    const item = {
      caseNumber: actor, category: 'privacy_request', status: 'in_progress', revision: key,
      matchedDeviceId: 'device', purchaseDeletionState: 'pending_review',
      ttlAt: now + 60, replyTo: 'private@example.com',
    };
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail: vi.fn().mockResolvedValue(item), update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    const sender = vi.fn().mockResolvedValue(undefined);
    const attempts = { claim: vi.fn().mockResolvedValueOnce({ kind: 'conflict' }).mockResolvedValueOnce({ kind: 'claimed', token: key }), finish: vi.fn().mockRejectedValue(new Error('secret')) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const input = { store, caseNumber: actor, actor, attempts, sender: { send: sender }, monitor, clock: () => now * 1000 };
    expect(await deliverContactGuidance(input)).toBe('conflict');
    expect(sender).not.toHaveBeenCalled();
    expect(await deliverContactGuidance(input)).toBe('record_failed');
    expect(sender).toHaveBeenCalledOnce();
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
  });

  it('案内未接続・不正な応答・不正な時計は未送信ではなく障害として監視する', async () => {
    const store = { list: vi.fn(), detail: vi.fn(), update: vi.fn(), remove: vi.fn(), complete: vi.fn() };
    const attempts = { claim: vi.fn(), finish: vi.fn() };
    const sender = { send: vi.fn() };
    const monitor = vi.fn();
    const input = { store, caseNumber: actor, actor, attempts, sender, monitor, clock: () => now * 1000 };
    expect(await deliverContactGuidance(input)).toBe('record_failed');
    const purchaseDeletionGuidance = vi.fn().mockResolvedValueOnce({ status: 'ready' })
      .mockResolvedValueOnce({ status: 'reply_unavailable' });
    const connected = { ...input, store: { ...store, purchaseDeletionGuidance } };
    expect(await deliverContactGuidance(connected)).toBe('record_failed');
    expect(await deliverContactGuidance({ ...connected, clock: () => NaN })).toBe('record_failed');
    expect(attempts.claim).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
    expect(monitor).toHaveBeenCalledTimes(3);
  });

  it('送信予約後に期限を超えた場合は未送信として記録する', async () => {
    const item = {
      caseNumber: actor, category: 'privacy_request', status: 'in_progress', revision: key,
      matchedDeviceId: 'device', purchaseDeletionState: 'pending_review',
      ttlAt: now + 60, replyTo: 'private@example.com',
    };
    const store = withContactPurchaseDeletion({
      list: vi.fn(), detail: vi.fn().mockResolvedValue(item), update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
    }, { record: vi.fn() }, () => now * 1000);
    let deliveryNow = now;
    const attempts = {
      claim: vi.fn(async () => { deliveryNow = now + 60; return { kind: 'claimed' as const, token: key }; }),
      finish: vi.fn().mockResolvedValue(undefined),
    };
    const sender = vi.fn();
    const monitor = vi.fn();
    expect(await deliverContactGuidance({
      store, caseNumber: actor, actor, attempts, sender: { send: sender }, monitor, clock: () => deliveryNow * 1000,
    })).toBe('not_sent');
    expect(sender).not.toHaveBeenCalled();
    expect(attempts.finish).toHaveBeenCalledWith(actor, actor, key, 'not_sent');
  });

  it('送信直前に時計が後退した場合は通知を送らない', async () => {
    const item = {
      caseNumber: actor, category: 'privacy_request', status: 'in_progress', revision: key,
      matchedDeviceId: 'device', purchaseDeletionState: 'pending_review',
      ttlAt: now + 60, replyTo: 'private@example.com',
    };
    const store = {
      list: vi.fn(), detail: vi.fn().mockResolvedValue(item), update: vi.fn(), remove: vi.fn(), complete: vi.fn(),
      purchaseDeletionGuidance: vi.fn().mockResolvedValue({
        status: 'ready', replyTo: item.replyTo, message: 'guidance', expiresAt: item.ttlAt, revision: key,
      }),
    };
    const attempts = {
      claim: vi.fn().mockResolvedValue({ kind: 'claimed' as const, token: key }),
      finish: vi.fn().mockResolvedValue(undefined),
    };
    const sender = vi.fn();
    let clockRead = 0;
    expect(await deliverContactGuidance({
      store, caseNumber: actor, actor, attempts, sender: { send: sender }, monitor: vi.fn(),
      clock: () => (clockRead++ === 0 ? now : now - 1) * 1000,
    })).toBe('not_sent');
    expect(sender).not.toHaveBeenCalled();
    expect(attempts.finish).toHaveBeenCalledWith(actor, actor, key, 'not_sent');
  });

  it('案内予約はケースの照合・revision・期限と排他を同時に検証する', async () => {
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({});
    const token = await attempts.claim(actor, actor, key, now + 60);
    expect(token.kind).toBe('claimed');
    const command = dbSend.mock.calls[0]?.[0] as TransactWriteCommand;
    expect(command.input.TransactItems).toHaveLength(3);
    expect(command.input.TransactItems![0]!.ConditionCheck!.ConditionExpression).toContain('revision = :revision');
    expect(command.input.TransactItems![1]!.Put!.ConditionExpression).toBe('attribute_not_exists(pk)');
    const conflict = Object.assign(new Error(), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
    });
    dbSend.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Responses: [{}, {}] });
    expect(await attempts.claim(actor, actor, key, now + 60)).toEqual({ kind: 'conflict' });
  });

  it('既存送信の原子的再確認で受理・不明・競合を区別し保存障害を隠さない', async () => {
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    const conflict = Object.assign(new Error(), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });

    const current = {
      category: 'privacy_request', status: 'in_progress', revision: key, purchaseDeletionState: 'pending_review',
      matchedDeviceId: 'device', ttlAt: now + 60,
    };
    const saved = { pk: `GUIDANCE#${actor}`, sk: 'ATTEMPT', token: key, ttlAt: now + 60 };
    for (const [state, expected] of [['send_accepted', 'send_accepted'], ['reserved', 'send_unknown'], ['send_unknown', 'send_unknown'], ['not_sent', 'not_sent']] as const) {
      dbSend.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Responses: [{ Item: current }, { Item: { ...saved, state } }] });
      expect(await attempts.claim(actor, actor, key, now + 60)).toEqual({ kind: expected });
      expect(dbSend.mock.calls.at(-1)?.[0]).toBeInstanceOf(TransactGetCommand);
    }
    dbSend.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ Responses: [{ Item: { ...current, revision: actor } }, { Item: { ...saved, state: 'send_accepted' } }] });
    expect(await attempts.claim(actor, actor, key, now + 60)).toEqual({ kind: 'conflict' });
    dbSend.mockRejectedValueOnce(conflict).mockRejectedValueOnce(new Error('storage'));
    await expect(attempts.claim(actor, actor, key, now + 60)).rejects.toThrow();
  });

  it('案内の最終配送結果と監査を原子的に記録し、期限切れや時計後退を成功扱いしない', async () => {
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({});
    await attempts.finish(actor, actor, key, 'send_accepted');
    const command = dbSend.mock.calls[0]?.[0] as TransactWriteCommand;
    expect(command.input.TransactItems).toHaveLength(2);
    expect(command.input.TransactItems![0]?.Update?.ConditionExpression).toContain('ttlAt > :now');
    expect(command.input.TransactItems![1]?.Put?.Item).toMatchObject({
      actor, operation: 'purchase_deletion_guidance', result: 'send_accepted', createdAt: now,
    });
    expect(JSON.stringify(command.input)).not.toContain('private@example.com');
    await expect(new DynamoContactGuidanceAttempt('contacts', () => Number.NaN)
      .finish(actor, actor, key, 'send_accepted')).rejects.toThrow('案内対象が不正です。');
    dbSend.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(attempts.finish(actor, actor, key, 'send_unknown'))
      .rejects.toThrow('案内結果と監査');
  });

  it('案内状態は強整合で読み直し、不正・欠落を障害として数える', async () => {
    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({
      Items: [{ pk: `GUIDANCE#${actor}`, sk: 'ATTEMPT' }, { pk: `GUIDANCE#${key}`, sk: 'ATTEMPT' }],
    }).mockResolvedValueOnce({
      Item: { pk: `GUIDANCE#${actor}`, sk: 'ATTEMPT', state: 'send_unknown', ttlAt: now + 1 },
    }).mockResolvedValueOnce({});
    expect(await attempts.summarizePage()).toEqual({ reserved: 0, sendUnknown: 1, sendAccepted: 0, notSent: 0, expired: 0, failed: 1 });
    expect(dbSend.mock.calls[1]?.[0].input.ConsistentRead).toBe(true);
  });
});

describe('問い合わせ定期処理', () => {
  it('後続ページも処理し未処理・障害と配送上限を識別してカーソルを監視に出さない', async () => {
    const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
    const cursor = {
      pk: `CASE#${caseNumber}`, sk: 'CASE', workQueue: 'CONTACT_CASE',
      workOrder: `000000000100#${caseNumber}`,
    };
    const reminder = { schedulePage: vi.fn().mockResolvedValueOnce({
      scheduled: 1, notDue: 0, unresolved: 1, failed: 1, cursor,
    }).mockResolvedValueOnce({ scheduled: 1, notDue: 2, unresolved: 0, failed: 0 }) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 1, exhausted: 1, failed: 1 }) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const result = await runContactMaintenance({ reminder, notifier, monitor, maxPages: 3 });
    expect(reminder.schedulePage).toHaveBeenNthCalledWith(2, cursor);
    expect(result.summary).toMatchObject({ scheduled: 2, unresolved: 1, reminderFailed: 1, pending: 1, exhausted: 1, notificationFailed: 1 });
    expect(JSON.stringify(monitor.mock.calls)).not.toContain(caseNumber);
  });

  it('片方の走査障害でも他方を処理し、監視障害を成功扱いしない', async () => {
    const reminder = { schedulePage: vi.fn().mockRejectedValue(new Error('secret')) };
    const notifier = { sendPage: vi.fn().mockResolvedValue({ pending: 0, exhausted: 0, failed: 0 }) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const result = await runContactMaintenance({ reminder, notifier, monitor, maxPages: 1 });
    expect(result.summary).toMatchObject({ reminderScanFailed: true, reminderIncomplete: true, notificationIncomplete: false });
    monitor.mockRejectedValueOnce(new Error('monitor unavailable'));
    await expect(runContactMaintenance({ reminder, notifier, monitor, maxPages: 1 })).rejects.toThrow();
  });

  it('本人案内の保留・送信結果不明をページを越えて監視する', async () => {
    const cursor = { pk: 'GUIDANCE#secret' };
    const attempts = { summarizePage: vi.fn().mockResolvedValueOnce({
      reserved: 1, sendUnknown: 1, sendAccepted: 0, notSent: 0, expired: 0, failed: 0, cursor,
    }).mockResolvedValueOnce({ reserved: 0, sendUnknown: 0, sendAccepted: 1, notSent: 0, expired: 0, failed: 1 }) };
    const monitor = vi.fn().mockResolvedValue(undefined);
    const result = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 2 });
    expect(result.summary).toEqual({ reserved: 1, sendUnknown: 1, sendAccepted: 1, notSent: 0, expired: 0, failed: 1, incomplete: false });
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('GUIDANCE#secret');
  });
  it('本人案内の監視上限・走査障害ではカーソルを保持して再開する', async () => {
    const cursor = { pk: 'GUIDANCE#secret' };
    const page = { reserved: 1, sendUnknown: 0, sendAccepted: 0, notSent: 0, expired: 0, failed: 0 };
    const attempts = { summarizePage: vi.fn().mockResolvedValueOnce({ ...page, cursor })
      .mockRejectedValueOnce(new Error('secret')).mockResolvedValueOnce({ ...page, reserved: 0 }) };
    const monitor = vi.fn();
    const first = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 1 });
    expect(first).toEqual({ summary: { ...page, incomplete: true }, cursor });
    const failed = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 1, cursor: first.cursor });
    expect(failed).toEqual({ summary: { ...page, reserved: 0, failed: 1, incomplete: true }, cursor });
    const resumed = await runContactGuidanceMonitor({ attempts, monitor, maxPages: 1, cursor: failed.cursor });
    expect(resumed.summary.incomplete).toBe(false);
    expect(attempts.summarizePage).toHaveBeenNthCalledWith(3, cursor);
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('secret');
    monitor.mockRejectedValueOnce(new Error('secret'));
    attempts.summarizePage.mockResolvedValueOnce(page);
    await expect(runContactGuidanceMonitor({ attempts, monitor, maxPages: 1 })).rejects.toThrow('案内状況の監視');
  });
});
