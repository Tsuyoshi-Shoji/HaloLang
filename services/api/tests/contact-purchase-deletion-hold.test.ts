import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { ContactAdminConflict } from '../src/handlers/contact-admin.js';
import { DynamoContactPurchaseDeletionHold } from '../src/integrations/contact-purchase-deletion-hold.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import type { ContactCipher } from '../src/integrations/contact-cipher.js';

const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const revision = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const actor = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const now = 1_800_000_000;
const confirmed = {
  category: 'privacy_request', status: 'reviewed', revision,
  createdAt: now - 60, ttlAt: now + 60, matchedDeviceId: 'private-device', codeHash: 'a'.repeat(64),
};
const cipher: ContactCipher = {
  encrypt: vi.fn(),
  decrypt: vi.fn(async () => JSON.stringify({ message: '本文', replyTo: 'private@example.com', locale: 'ja' })),
};
const pending = {
  ...confirmed, status: 'in_progress', revision: caseNumber,
  purchaseDeletionState: 'pending_review', purchaseDeletionFromRevision: revision, purchaseDeletionBy: actor,
};

beforeEach(() => { dbSend.mockReset(); });

describe('確認済み請求の購入削除保留', () => {
  it('本人確認・revision・期限を条件に保留と監査を同時に記録し、期限や購入を変更しない', async () => {
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockResolvedValueOnce({});
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    await hold.record(caseNumber, actor, revision);
    const get = dbSend.mock.calls[0]?.[0] as GetCommand;
    expect(get.input.ConsistentRead).toBe(true);
    const transaction = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    const [update, audit, bucket] = transaction.input.TransactItems!;
    expect(update?.Update?.ConditionExpression).toContain('revision = :expected');
    expect(update?.Update?.ConditionExpression).toContain('matchedDeviceId = :device AND codeHash = :hash');
    expect(update?.Update?.ConditionExpression).toContain('ttlAt = :ttl AND ttlAt > :now');
    expect(update?.Update?.UpdateExpression).not.toContain('ttlAt');
    expect(update?.Update?.ExpressionAttributeValues?.[':pending']).toBe('pending_review');
    expect(update?.Update?.ExpressionAttributeValues?.[':inProgress']).toBe('in_progress');
    expect(audit?.Put?.Item).toMatchObject({ operation: 'hold_purchase_deletion', actor, ttlAt: now + 90 * 86_400 });
    expect(JSON.stringify(audit)).not.toContain('private-device');
    expect(JSON.stringify(audit)).not.toContain(confirmed.codeHash);
    expect(update?.Update?.UpdateExpression).toContain('purchaseDeletionMetricVersion = :metricVersion');
    expect(bucket?.Update?.Key?.pk).toBe('CONTACT_DAILY');
    expect(JSON.stringify(bucket)).not.toContain(caseNumber);
    expect(JSON.stringify(bucket)).not.toContain('private-device');
    expect(transaction.input.TransactItems).toHaveLength(3);
  });

  it('未確認・期限切れ・別revision・完了ケースは記録しない', async () => {
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    for (const item of [
      { ...confirmed, matchedDeviceId: undefined },
      { ...confirmed, ttlAt: now },
      { ...confirmed, revision: caseNumber },
      { ...confirmed, status: 'completed' },
      { ...confirmed, category: 'bug' },
    ]) {
      dbSend.mockResolvedValueOnce({ Item: item });
      await expect(hold.record(caseNumber, actor, revision)).rejects.toBeInstanceOf(ContactAdminConflict);
    }
    expect(dbSend.mock.calls.every(([command]) => command instanceof GetCommand)).toBe(true);
  });

  it('記録応答喪失後は同一管理者・revisionの保存済み結果を確認し、二重監査しない', async () => {
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ Item: pending });
    await expect(hold.record(caseNumber, actor, revision)).resolves.toBeUndefined();
    dbSend.mockResolvedValueOnce({ Item: pending });
    await expect(hold.record(caseNumber, actor, revision)).resolves.toBeUndefined();
    expect(dbSend.mock.calls.filter(([command]) => command instanceof TransactWriteCommand)).toHaveLength(1);
  });

  it('競合や別管理者の記録は成功扱いせず、保管障害も隠さない', async () => {
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    const conflict = Object.assign(new Error('conflict'), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    });
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ Item: { ...pending, purchaseDeletionBy: caseNumber } });
    await expect(hold.record(caseNumber, actor, revision)).rejects.toBeInstanceOf(ContactAdminConflict);
    dbSend.mockResolvedValueOnce({ Item: confirmed }).mockRejectedValueOnce(new Error('storage unavailable'))
      .mockResolvedValueOnce({});
    await expect(hold.record(caseNumber, actor, revision)).rejects.toThrow();
  });

  it('保留中は照合不能による終了も拒否し、同時保留と終了の競合を条件で防ぐ', async () => {
    const store = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: pending });
    await expect(store.complete(caseNumber, actor, 'unable_to_verify')).rejects.toBeInstanceOf(ContactAdminConflict);
    expect(dbSend).toHaveBeenCalledTimes(1);
    dbSend.mockResolvedValueOnce({ Item: { createdAt: now - 60 } }).mockResolvedValueOnce({});
    await store.complete(caseNumber, actor, 'unable_to_verify');
    const transaction = dbSend.mock.calls[2]?.[0] as TransactWriteCommand;
    expect(transaction.input.TransactItems?.[0]?.Delete?.ConditionExpression)
      .toContain('attribute_not_exists(purchaseDeletionState)');
  });

  it('監査成立後の管理詳細に保留だけを示し、内部の再送識別子は返さない', async () => {
    const store = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: { ...pending, encrypted: {} } }).mockResolvedValueOnce({});
    const detail = await store.detail(caseNumber, actor);
    expect(detail).toMatchObject({
      purchaseDeletionState: 'pending_review', purchaseDeletionReason: 'legal_and_store_review',
    });
    expect(JSON.stringify(detail)).not.toContain('purchaseDeletionFromRevision');
    expect(JSON.stringify(detail)).not.toContain('purchaseDeletionBy');
    const audit = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(audit.input.TransactItems?.[0]?.ConditionCheck?.ConditionExpression).toContain('revision = :revision');
    vi.mocked(cipher.decrypt).mockClear();
    dbSend.mockResolvedValueOnce({ Item: { ...pending, encrypted: {} } }).mockRejectedValueOnce(new Error('audit failed'));
    await expect(store.detail(caseNumber, actor)).rejects.toThrow();
    expect(cipher.decrypt).not.toHaveBeenCalled();
  });

  it('問い合わせ本文のデータから保留状態を偽装できない', async () => {
    const forgedCipher: ContactCipher = {
      ...cipher, decrypt: async () => JSON.stringify({
        message: '本文', purchaseDeletionState: 'pending_review', purchaseDeletionReason: 'forged',
      }),
    };
    const store = new DynamoContactAdminStore('contacts', forgedCipher, () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: { ...confirmed, encrypted: {} } }).mockResolvedValueOnce({});
    const detail = await store.detail(caseNumber, actor);
    expect(detail).toMatchObject({ purchaseDeletionState: undefined, purchaseDeletionReason: undefined });
  });
});
