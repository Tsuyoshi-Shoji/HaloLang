import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { createContactApi } from '../src/handlers/contact-api.js';
import { DynamoContactStore } from '../src/repositories/contact-repository.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import { DynamoContactGuidanceAttempt } from '../src/integrations/contact-guidance-attempt.js';
import { DynamoContactPurchaseDeletionHold } from '../src/integrations/contact-purchase-deletion-hold.js';
import {
  DynamoContactExpiration,
  runContactExpirationCycle,
} from '../src/integrations/contact-expiration.js';
import type { ContactCipher } from '../src/integrations/contact-cipher.js';

const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const actor = '573ae8e5-381b-4faf-82bf-dd44ba4d57f5';
const revision = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const now = 1_800_000_000;
const cipher: ContactCipher = {
  encrypt: async () => ({ ciphertext: Buffer.of(1), encryptedKey: Buffer.of(2), iv: Buffer.of(3), tag: Buffer.of(4) }),
  decrypt: vi.fn(),
};

function auditFrom(command: TransactWriteCommand) {
  const audit = command.input.TransactItems?.find((item) => item.Put?.Item?.pk === `AUDIT#${caseNumber}`)?.Put?.Item;
  expect(audit).toBeDefined();
  expect(Object.keys(audit!).sort()).toEqual(['actor', 'createdAt', 'operation', 'pk', 'sk', 'ttlAt']);
  expect(audit).toMatchObject({ actor, createdAt: now, ttlAt: now + 90 * 86_400 });
  return audit;
}

beforeEach(() => dbSend.mockReset());

describe('問い合わせの保持期間と最小化', () => {
  it('受付に本文・返信先・請求コードの平文を残さず、受付と通知を30日で失効させる', async () => {
    const api = createContactApi(new DynamoContactStore('contacts'), cipher, 'a'.repeat(32), () => now * 1000);
    const requestCode = 'z'.repeat(43);
    dbSend.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const response = await api({
      method: 'POST', path: '/v1/public/contact', idempotencyKey: revision,
      body: JSON.stringify({ category: 'privacy_request', message: 'private message', replyTo: 'private@example.com', requestCode, locale: 'ja' }),
    });
    expect(response?.statusCode).toBe(202);
    const transaction = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    const [contact, idem, notice] = transaction.input.TransactItems!;
    expect(contact?.Put?.Item?.ttlAt).toBe(now + 30 * 86_400);
    expect(notice?.Put?.Item?.ttlAt).toBe(now + 30 * 86_400);
    expect(idem?.Put?.Item?.ttlAt).toBe(now + 86_400);
    const saved = JSON.stringify(transaction.input);
    expect(saved).not.toContain('private message');
    expect(saved).not.toContain('private@example.com');
    expect(saved).not.toContain(requestCode);
  });

  it('未完の保留・案内・手動削除の監査はケース付きで操作後90日、機微情報を含まない', async () => {
    const item = {
      category: 'privacy_request', status: 'in_progress', revision, createdAt: now - 60, ttlAt: now + 60,
      matchedDeviceId: 'private-device', codeHash: 'a'.repeat(64),
    };
    const hold = new DynamoContactPurchaseDeletionHold('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: item }).mockResolvedValueOnce({});
    await hold.record(caseNumber, actor, revision);
    const holdAudit = auditFrom(dbSend.mock.calls[1]?.[0] as TransactWriteCommand);
    expect(holdAudit?.operation).toBe('hold_purchase_deletion');

    const attempts = new DynamoContactGuidanceAttempt('contacts', () => now * 1000);
    dbSend.mockResolvedValueOnce({});
    await attempts.claim(caseNumber, actor, revision, now + 60);
    const claim = dbSend.mock.calls[2]?.[0] as TransactWriteCommand;
    expect(auditFrom(claim)?.operation).toBe('prepare_guidance');
    const guidance = claim.input.TransactItems?.find((value) => value.Put?.Item?.pk === `GUIDANCE#${caseNumber}`)?.Put?.Item;
    expect(guidance?.ttlAt).toBe(now + 60);
    expect(Object.keys(guidance!).sort()).toEqual(['pk', 'sk', 'state', 'token', 'ttlAt', 'workOrder', 'workQueue']);

    const admin = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: { ...item, purchaseDeletionState: 'pending_review' } }).mockResolvedValueOnce({});
    await admin.remove(caseNumber, actor);
    const deletion = dbSend.mock.calls[4]?.[0] as TransactWriteCommand;
    expect(auditFrom(deletion)?.operation).toBe('delete');
    const aggregate = deletion.input.TransactItems?.find((value) => value.Update?.Key?.pk === 'CONTACT_METRICS');
    expect(JSON.stringify(aggregate)).not.toContain(caseNumber);
    expect(JSON.stringify(aggregate)).not.toContain('private-device');
    expect(JSON.stringify(aggregate)).not.toContain(item.codeHash);
  });

  it('完了済み請求だけに最小限の90日証跡を残す', async () => {
    const admin = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: { createdAt: now - 60 } }).mockResolvedValueOnce({});
    await admin.complete(caseNumber, actor, 'unable_to_verify');
    const command = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    const proof = command.input.TransactItems?.find((item) => item.Put?.Item?.pk === `PROOF#${caseNumber}`)?.Put?.Item;
    expect(proof).toEqual({
      pk: `PROOF#${caseNumber}`, sk: 'PROOF', caseNumber, category: 'privacy_request',
      completedAt: now, result: 'unable_to_verify', ttlAt: now + 90 * 86_400,
    });
    expect(auditFrom(command)?.operation).toBe('complete');
  });

  it('失効処理は各レコードの期限を条件付きで確認し、先に90日監査を削除しない', async () => {
    const records = [
      { pk: `GUIDANCE#${caseNumber}`, sk: 'ATTEMPT', ttlAt: now },
      { pk: `AUDIT#${caseNumber}`, sk: `${now}#${actor}`, ttlAt: now },
      { pk: `PROOF#${caseNumber}`, sk: 'PROOF', ttlAt: now },
    ];
    dbSend.mockResolvedValueOnce({ Items: records }).mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const expiration = new DynamoContactExpiration('contacts', () => now * 1000);
    expect(await expiration.deletePage()).toEqual({ deleted: 3, changed: 0 });
    const scan = dbSend.mock.calls[0]?.[0] as ScanCommand;
    expect(scan.input.FilterExpression).toBe('ttlAt <= :now');
    for (const [command] of dbSend.mock.calls.slice(1)) {
      const deletion = command as DeleteCommand;
      expect(deletion.input.ConditionExpression).toContain('ttlAt = :ttl AND ttlAt <= :now');
    }
  });

  it('30日ちょうどで管理詳細を拒否し復号しない', async () => {
    const decrypt = vi.fn();
    const admin = new DynamoContactAdminStore(
      'contacts',
      { ...cipher, decrypt },
      () => now * 1000,
    );
    dbSend.mockResolvedValueOnce({
      Item: { ttlAt: now, revision, encrypted: {} },
    });
    await expect(admin.detail(caseNumber, actor)).rejects.toThrow();
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('復号や一覧の途中で期限を越えた場合も内容を返さない', async () => {
    let time = (now - 1) * 1000;
    const admin = new DynamoContactAdminStore(
      'contacts',
      {
        ...cipher,
        decrypt: async () => {
          time = now * 1000;
          return '{"message":"private"}';
        },
      },
      () => time,
    );
    dbSend
      .mockResolvedValueOnce({
        Item: { ttlAt: now, revision, encrypted: {} },
      })
      .mockResolvedValueOnce({});
    await expect(admin.detail(caseNumber, actor)).rejects.toThrow();
    time = (now - 1) * 1000;
    dbSend
      .mockResolvedValueOnce({
        Items: [{ pk: `CASE#${caseNumber}`, sk: 'CASE' }],
      })
      .mockResolvedValueOnce({ Item: { caseNumber, ttlAt: now } })
      .mockImplementationOnce(async () => {
        time = now * 1000;
        return {};
      });
    await expect(admin.list(actor)).rejects.toThrow();
  });

  it('管理詳細の監査中に期限を越えた場合は復号もしない', async () => {
    let time = (now - 1) * 1000;
    const decrypt = vi.fn();
    const admin = new DynamoContactAdminStore(
      'contacts',
      { ...cipher, decrypt },
      () => time,
    );
    dbSend
      .mockResolvedValueOnce({
        Item: { ttlAt: now, revision, encrypted: {} },
      })
      .mockImplementationOnce(async () => {
        time = now * 1000;
        return {};
      });
    await expect(admin.detail(caseNumber, actor)).rejects.toThrow();
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('期限削除の競合と途中障害を再走査し匿名の遅延だけを返す', async () => {
    const cursor = { pk: `CASE#${caseNumber}`, sk: 'CASE' };
    const expiration = {
      deletePageWithMetrics: vi
        .fn()
        .mockResolvedValueOnce({
          deleted: 1,
          changed: 1,
          oldestDelaySeconds: 86400,
          cursor,
        })
        .mockRejectedValueOnce(new Error('private@example.com'))
        .mockResolvedValueOnce({
          deleted: 1,
          changed: 0,
          oldestDelaySeconds: 90 * 86400,
        })
        .mockResolvedValueOnce({
          deleted: 1,
          changed: 0,
          oldestDelaySeconds: 0,
        }),
    };
    const first = await runContactExpirationCycle({
      expiration,
      maxPages: 2,
    });
    expect(first.summary).toEqual({
      deleted: 1,
      changed: 1,
      oldestDelaySeconds: 86400,
      scanFailed: true,
      complete: false,
      retryRequired: true,
    });
    expect(first.checkpoint.cursor).toEqual(cursor);
    expect(JSON.stringify(first.summary)).not.toContain(caseNumber);
    expect(JSON.stringify(first.summary)).not.toContain('private@example.com');

    const second = await runContactExpirationCycle({
      expiration,
      maxPages: 1,
      checkpoint: first.checkpoint,
    });
    expect(second.summary).toMatchObject({
      complete: true,
      retryRequired: true,
      oldestDelaySeconds: 90 * 86400,
    });
    expect(expiration.deletePageWithMetrics).toHaveBeenNthCalledWith(3, cursor);

    const third = await runContactExpirationCycle({
      expiration,
      maxPages: 1,
      checkpoint: second.checkpoint,
    });
    expect(third.summary).toMatchObject({
      complete: true,
      retryRequired: false,
    });
    expect(expiration.deletePageWithMetrics).toHaveBeenNthCalledWith(4, undefined);
  });

  it('TTLを大幅に越えた期限切れも能動削除し遅延を測定する', async () => {
    dbSend
      .mockResolvedValueOnce({
        Items: [{ pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt: now - 100 * 86400 }],
      })
      .mockResolvedValueOnce({});
    const result = await runContactExpirationCycle({
      expiration: new DynamoContactExpiration('contacts', () => now * 1000),
      maxPages: 1,
    });
    expect(result.summary).toEqual({
      deleted: 1,
      changed: 0,
      oldestDelaySeconds: 100 * 86400,
      scanFailed: false,
      complete: true,
      retryRequired: false,
    });
    expect(dbSend.mock.calls[1]?.[0]).toBeInstanceOf(DeleteCommand);
  });

  it('途中まで削除したページの障害は同じページから安全にやり直す', async () => {
    const first = { pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt: now };
    const second = { pk: `CODE#${'a'.repeat(64)}`, sk: 'CODE', ttlAt: now };
    const expiration = new DynamoContactExpiration('contacts', () => now * 1000);
    dbSend
      .mockResolvedValueOnce({ Items: [first, second] })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('private@example.com'))
      .mockResolvedValueOnce({ Items: [second] })
      .mockResolvedValueOnce({});
    const failed = await runContactExpirationCycle({
      expiration,
      maxPages: 1,
    });
    expect(failed.summary).toMatchObject({
      scanFailed: true,
      complete: false,
      retryRequired: true,
    });
    const retried = await runContactExpirationCycle({
      expiration,
      maxPages: 1,
      checkpoint: failed.checkpoint,
    });
    expect(retried.summary).toMatchObject({
      deleted: 1,
      complete: true,
      retryRequired: true,
    });
    expect(
      (dbSend.mock.calls[3]?.[0] as ScanCommand).input.ExclusiveStartKey,
    ).toBeUndefined();
  });
});
