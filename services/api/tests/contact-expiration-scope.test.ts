import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { DynamoContactExpiration } from '../src/integrations/contact-expiration.js';

const id = 'd570796b-92c7-41e6-bf13-386ad481278e';
const hash = 'a'.repeat(64);
const now = 1_800_000_000;
const worker = () => new DynamoContactExpiration('contacts', () => now * 1000);

beforeEach(() => dbSend.mockReset());

describe('問い合わせ期限削除の対象限定', () => {
  it('既知のキー組だけ期限を条件付きで削除する', async () => {
    const records = [
      { pk: `CASE#${id}`, sk: 'CASE' },
      { pk: `CODE#${hash}`, sk: 'CODE' },
      { pk: `IDEM#${hash}`, sk: 'RESULT' },
      { pk: `ISSUANCE#${hash}`, sk: '2024-02-29' },
      { pk: `NOTICE#${id}`, sk: 'PENDING' },
      { pk: `NOTICE#${id}`, sk: 'REMINDER#2024-02-29' },
      { pk: `AUDIT#${id}`, sk: `${now}#${id}` },
      { pk: `PROOF#${id}`, sk: 'PROOF' },
      { pk: `GUIDANCE#${id}`, sk: 'ATTEMPT' },
    ].map((item) => ({ ...item, ttlAt: now }));
    dbSend.mockResolvedValueOnce({ Items: records });
    records.forEach(() => dbSend.mockResolvedValueOnce({}));
    expect(await worker().deletePage()).toEqual({ deleted: records.length, changed: 0 });
    for (const [command] of dbSend.mock.calls.slice(1)) {
      expect(command).toBeInstanceOf(DeleteCommand);
      expect(command.input.ConditionExpression).toContain('ttlAt = :ttl AND ttlAt <= :now');
    }
  });

  it('既知の接頭辞でも不正なキーや未知の種別は削除せず、走査成功を返さない', async () => {
    const unknown = [
      { pk: `CASE#${id}`, sk: 'OTHER', purchaseDeletionState: 'pending_review' },
      { pk: 'CASE#invalid', sk: 'CASE' },
      { pk: `CODE#${hash}`, sk: 'OTHER' },
      { pk: 'CODE#invalid', sk: 'CODE' },
      { pk: 'IDEM#invalid', sk: 'RESULT' },
      { pk: `IDEM#${id}`, sk: 'RESULT' },
      { pk: `IDEM#${'A'.repeat(64)}`, sk: 'RESULT' },
      { pk: `ISSUANCE#${hash}`, sk: '2023-02-29' },
      { pk: `NOTICE#${id}`, sk: 'REMINDER#2024-02-30' },
      { pk: `AUDIT#${id}`, sk: 'unknown-legacy-format' },
      { pk: `PROOF#${id}`, sk: 'OTHER' },
      { pk: `GUIDANCE#${id}`, sk: 'OTHER' },
      { pk: 'SUBSCRIPTION#purchase', sk: 'PURCHASE' },
    ];
    for (const item of unknown) {
      dbSend.mockResolvedValueOnce({ Items: [{ ...item, ttlAt: now }] });
      await expect(worker().deletePage()).rejects.toThrow('失効対象が不正');
    }
    expect(dbSend).toHaveBeenCalledTimes(unknown.length);
  });

  it('競合は未削除として返し、障害や応答喪失は削除完了としない', async () => {
    const item = { pk: `CASE#${id}`, sk: 'CASE', ttlAt: now, purchaseDeletionState: 'pending_review' };
    const cancellation = Object.assign(new Error('changed'), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    });
    dbSend.mockResolvedValueOnce({ Items: [item] }).mockRejectedValueOnce(cancellation);
    expect(await worker().deletePage()).toEqual({ deleted: 0, changed: 1 });
    const transaction = dbSend.mock.calls[1]?.[0] as TransactWriteCommand;
    expect(transaction.input.TransactItems?.[0]?.Delete?.ConditionExpression)
      .toContain('purchaseDeletionState = :pending');
    for (const message of ['storage unavailable', 'response lost']) {
      dbSend.mockResolvedValueOnce({ Items: [item] }).mockRejectedValueOnce(new Error(message));
      await expect(worker().deletePage()).rejects.toThrow(message);
    }
  });

  it('ページ中に未知形式があれば事前に拒否し、再走査でも完了を装わない', async () => {
    const known = { pk: `CODE#${hash}`, sk: 'CODE', ttlAt: now };
    const unknown = { pk: `CASE#${id}`, sk: 'OTHER', ttlAt: now };
    const expiration = worker();
    dbSend.mockResolvedValueOnce({ Items: [known, unknown] })
      .mockResolvedValueOnce({ Items: [unknown] });
    await expect(expiration.deletePage()).rejects.toThrow('失効対象が不正');
    await expect(expiration.deletePage()).rejects.toThrow('失効対象が不正');
    expect(dbSend).toHaveBeenCalledTimes(2);
  });

  it('途中の保管障害では先行削除が残ることを許容し、ページ全体の完了を返さない', async () => {
    const first = { pk: `CODE#${hash}`, sk: 'CODE', ttlAt: now };
    const second = { pk: `IDEM#${hash}`, sk: 'RESULT', ttlAt: now };
    dbSend.mockResolvedValueOnce({ Items: [first, second] })
      .mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(worker().deletePage()).rejects.toThrow('storage unavailable');
    expect(dbSend.mock.calls.filter(([command]) => command instanceof DeleteCommand)).toHaveLength(2);
  });

  it('空の最終継続キーを終端として扱う', async () => {
    const item = { pk: `CODE#${hash}`, sk: 'CODE', ttlAt: now };
    dbSend.mockResolvedValueOnce({ Items: [item], LastEvaluatedKey: {} }).mockResolvedValueOnce({});
    await expect(worker().deletePage()).resolves.toEqual({ deleted: 1, changed: 0 });
  });

  it.each([{ pk: `CASE#${id}` }, { pk: '', sk: 'CASE' }, { pk: `CASE#${id}`, sk: '' }])(
    '不正な入力継続キーを走査前に拒否する: %s', async (cursor) => {
      await expect(worker().deletePage(cursor)).rejects.toThrow('走査カーソルが不正');
      expect(dbSend).not.toHaveBeenCalled();
    },
  );

  it('不正または停滞した継続キーでは削除前に失敗を返す', async () => {
    const item = { pk: `CODE#${hash}`, sk: 'CODE', ttlAt: now };
    const cursor = { pk: `CASE#${id}`, sk: 'CASE' };
    const invalid = [null, [], { pk: 42, sk: 'CASE' }, { pk: '', sk: 'CASE' }];
    for (const candidate of invalid) {
      dbSend.mockResolvedValueOnce({ Items: [item], LastEvaluatedKey: candidate });
      await expect(worker().deletePage()).rejects.toThrow('走査カーソルが不正');
    }
    dbSend.mockResolvedValueOnce({ Items: [item], LastEvaluatedKey: cursor });
    await expect(worker().deletePage(cursor)).rejects.toThrow('走査カーソルが停滞');
    expect(dbSend).toHaveBeenCalledTimes(invalid.length + 1);
  });
});
