import { createHash } from 'node:crypto';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { StoreBilling, type VerifiedPurchase } from '../src/integrations/store-billing.js';
import { PlanChangeMonitor } from '../src/integrations/plan-change-monitor.js';
import { SubscriptionRepository } from '../src/repositories/subscription-repository.js';
import type {
  PlanChangeIntentCipher,
  PurchaseReferenceCipher,
} from '../src/integrations/purchase-reference-cipher.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';
const migrationAudit = {
  runId: '4dd53b3f-dc2a-4b89-8b48-71a7d47b406e',
  retainUntilMs: 4_102_444_800_000,
};
const purchase = { store: 'apple', reference: '12345' } as const;
const purchaseLookup = new StoreBilling('test-binding-secret'.repeat(2))
  .purchaseLookup(purchase.store, purchase.reference);
const migrationProof = {
  pk: 'OWNER#device:38bf5f3d-b8d6-4f3e-83d3-0294603a80a8',
  sk: 'SUBSCRIPTION#apple#standard',
  store: 'apple',
  referenceCiphertext: Buffer.from('enc:12345'),
  purchaseLookup,
};
const verified: VerifiedPurchase = {
  plan: 'standard',
  reference: purchase.reference,
  productId: 'halolang.standard',
  purchaseDate: Date.now() - 60_000,
  expiresAt: Date.now() + 60_000,
  state: 'active',
  entitled: true,
};

function setup(intentTtlMs = 5 * 60_000) {
  const billing = new StoreBilling('test-binding-secret'.repeat(2));
  vi.spyOn(billing, 'verify').mockResolvedValue(verified);
  const acknowledge = vi.spyOn(billing, 'acknowledge').mockResolvedValue();
  const cipher: PurchaseReferenceCipher & PlanChangeIntentCipher = {
    encrypt: vi.fn(async (reference) => Buffer.from(`enc:${reference}`)),
    decrypt: vi.fn(async (ciphertext) => Buffer.from(ciphertext).toString('utf8').slice(4)),
    encryptIntentToken: vi.fn(async (token) => Buffer.from(`intent:${token}`)),
    decryptIntentToken: vi.fn(async (ciphertext) =>
      Buffer.from(ciphertext).toString('utf8').slice('intent:'.length)),
  };
  return {
    repository: new SubscriptionRepository(
      billing, 'subscriptions', cipher, undefined, undefined, intentTtlMs,
    ),
    billing,
    cipher,
    acknowledge,
  };
}

function assumeSalesAcceptanceForRegression(repository: SubscriptionRepository) {
  vi.spyOn(repository as unknown as { hasVerifiedSalesAcceptance(): boolean },
    'hasVerifiedSalesAcceptance').mockReturnValue(true);
}

it('仮に受付条件が実装された場合、sales の on と未設定を区別する', async () => {
  send.mockReset().mockResolvedValueOnce({ Item: { switch: 'sales', state: 'on' } })
    .mockResolvedValueOnce({});
  const { repository } = setup();
  assumeSalesAcceptanceForRegression(repository);

  await expect(repository.salesOpen()).resolves.toBe(true);
  await expect(repository.salesOpen()).resolves.toBe(false);
  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof GetCommand)) throw new Error('Expected switch lookup');
  expect(command.input.Key).toEqual({ pk: 'FEATURE_SWITCH', sk: 'sales' });
});

it.each([
  { item: { switch: 'sales', state: 'on', revision: 'r1' } },
  { item: { switch: 'sales', state: 'off', revision: 'r2' } },
  { item: undefined },
])('活動の受付保証が未実装なら sales の on・off・不在は販売停止を返す', async ({ item }) => {
  const { repository } = setup();
  send.mockReset().mockResolvedValueOnce(item ? { Item: item } : {});
  await expect(repository.salesOpen()).resolves.toBe(false);
  expect(send).toHaveBeenCalledOnce();
});

it('sales スイッチの取得失敗または不正値は fail closed の不明状態を返す', async () => {
  send.mockReset()
    .mockResolvedValueOnce({ Item: { switch: 'chatFree', state: 'on' } })
    .mockRejectedValueOnce(new Error('DynamoDB unavailable'));
  const { repository } = setup();

  await expect(repository.salesOpen()).resolves.toBeUndefined();
  await expect(repository.salesOpen()).resolves.toBeUndefined();
});

it('仮に対応証拠と受付条件が確立した場合、現行購入に結び付く intent を発行する', async () => {
  const { repository, billing } = setup();
  assumeSalesAcceptanceForRegression(repository);
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified,
    nextChange: { status: 'none' },
  });
  const head = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#HEAD#apple',
    store: 'apple',
    currentLookup: purchaseLookup,
    purchaseDate: verified.purchaseDate,
    recordVersion: 'head-revision',
  };
  const current = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
    state: 'active',
    productId: 'halolang.standard',
    purchaseDate: verified.purchaseDate,
    expiresAt: verified.expiresAt,
  };
  send.mockReset()
    .mockResolvedValueOnce({ Items: [head, current] })
    .mockResolvedValueOnce({});
  await expect(repository.entitlement(subject, 'apple')).resolves.toMatchObject({
    plan: 'standard',
    entitled: true,
    nextChange: { status: 'none' },
  });
  send.mockReset()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [head, current] })
    .mockResolvedValueOnce({ Items: [head, current] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { switch: 'sales', state: 'on', revision: 'sales-r1' } })
    .mockResolvedValueOnce({});

  const result = await repository.issuePlanChangeIntent(
    subject, 'ios', 'premium', 'idempotency-key-123456',
  );
  expect(result).toMatchObject({ status: 'issued' });
  expect(result.intentId).toHaveLength(43);
  const command: unknown = send.mock.calls[5]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const transactions = command.input.TransactItems ?? [];
  expect(transactions).toHaveLength(6);
  expect(transactions.some((item) =>
    item.ConditionCheck?.Key?.sk === 'sales' &&
    item.ConditionCheck.ExpressionAttributeValues?.[':revision'] === 'sales-r1',
  )).toBe(true);
  const intent = transactions.find((item) =>
    item.Put?.Item?.sk === 'PLAN_CHANGE_INTENT#apple#head-revision',
  )?.Put?.Item;
  expect(intent).toMatchObject({
    store: 'apple',
    sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision',
    sourcePlan: 'standard',
    targetPlan: 'premium',
    status: 'issued',
    salesRevision: 'sales-r1',
  });
  expect(intent).not.toHaveProperty('reference');
  expect(transactions.find((item) =>
    item.Put?.Item?.sk?.startsWith('PLAN_CHANGE_IDEMPOTENCY#'),
  )?.Put?.Item?.intentKeySk).toBe('PLAN_CHANGE_INTENT#apple#head-revision');
  expect(transactions.find((item) =>
    item.Put?.Item?.sk === `PLAN_CHANGE_INTENT_ID#${createHash('sha256')
      .update(result.intentId).digest('hex')}`,
  )?.Put?.Item?.intentKeySk).toBe('PLAN_CHANGE_INTENT#apple#head-revision');
});

it('intent TTL 設定がない場合は購入照会や発行を行わない', async () => {
  const { billing, cipher } = setup();
  const repository = new SubscriptionRepository(
    billing, 'subscriptions', cipher, undefined, undefined, undefined,
  );
  assumeSalesAcceptanceForRegression(repository);
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  send.mockReset().mockResolvedValueOnce({});

  await expect(repository.issuePlanChangeIntent(
    subject, 'ios', 'premium', 'idempotency-key-123456',
  )).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toBeInstanceOf(GetCommand);
  expect(billing.verify).not.toHaveBeenCalled();
  expect(cipher.encryptIntentToken).not.toHaveBeenCalled();
});

it('TTL 未設定でも開始済み変更の同一キー照会は維持する', async () => {
  const { billing, cipher } = setup();
  const repository = new SubscriptionRepository(
    billing, 'subscriptions', cipher, undefined, undefined, undefined,
  );
  const key = 'idempotency-key-123456';
  send.mockReset().mockResolvedValueOnce({ Item: {
    store: 'apple', targetPlan: 'premium',
    idempotencyHash: createHash('sha256').update(key).digest('hex'),
    intentIdCiphertext: Buffer.from('intent:stored-intent-id'),
    intentIdHash: 'stored-hash', status: 'awaiting_store', expiresAtMs: Date.now() + 30_000,
  } });
  await expect(repository.issuePlanChangeIntent(subject, 'ios', 'premium', key))
    .resolves.toMatchObject({ intentId: 'stored-intent-id', status: 'awaiting_store' });
  expect(send).toHaveBeenCalledOnce();
  expect(billing.verify).not.toHaveBeenCalled();
});

it.each(['ios', 'android'] as const)(
  '対応証拠が未確立なら %s の新規変更許可を発行しない',
  async (platform) => {
    const { repository, billing, cipher } = setup();
    send.mockReset().mockResolvedValueOnce({});
    await expect(repository.issuePlanChangeIntent(
      subject, platform, 'premium', 'idempotency-key-123456',
    )).rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(GetCommand);
    expect(billing.verify).not.toHaveBeenCalled();
    expect(cipher.encryptIntentToken).not.toHaveBeenCalled();
  },
);

it('仮にストア対応証拠が確立しても、活動の受付保証なしでは変更許可を発行しない', async () => {
  const { repository, billing, cipher } = setup();
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  send.mockReset().mockResolvedValueOnce({});
  await expect(repository.issuePlanChangeIntent(
    subject, 'ios', 'premium', 'idempotency-key-123456',
  )).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledOnce();
  expect(billing.verify).not.toHaveBeenCalled();
  expect(cipher.encryptIntentToken).not.toHaveBeenCalled();
});

it('仮にストア対応証拠が確立しても、活動の受付保証なしでは旧 issued を再送しない', async () => {
  const { repository } = setup();
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const key = 'idempotency-key-123456';
  send.mockReset().mockResolvedValueOnce({ Item: {
    store: 'apple', targetPlan: 'premium',
    idempotencyHash: createHash('sha256').update(key).digest('hex'),
    intentIdCiphertext: Buffer.from('intent:stored-intent-id'),
    intentIdHash: 'stored-hash', status: 'issued', expiresAtMs: Date.now() + 30_000,
  } });
  await expect(repository.issuePlanChangeIntent(subject, 'ios', 'premium', key))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledOnce();
});

it.each(['ios', 'android'] as const)(
  '対応証拠が未確立なら保存済み %s issued 許可の再送も起動に使えない',
  async (platform) => {
    const { repository } = setup();
    const key = 'idempotency-key-123456';
    const hash = createHash('sha256').update(key).digest('hex');
    send.mockReset().mockResolvedValueOnce({ Item: {
      store: platform === 'ios' ? 'apple' : 'google', targetPlan: 'premium',
      idempotencyHash: hash, intentIdCiphertext: Buffer.from('intent:stored-intent-id'),
      intentIdHash: 'stored-hash', status: 'issued', expiresAtMs: Date.now() + 30_000,
    } });
    await expect(repository.issuePlanChangeIntent(subject, platform, 'premium', key))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each(['awaiting_store', 'completed', 'reconcile_required'] as const)(
  '保存済み %s の同一キー照会は新規発行停止中も維持する',
  async (status) => {
    const { repository } = setup();
    const key = 'idempotency-key-123456';
    const hash = createHash('sha256').update(key).digest('hex');
    send.mockReset().mockResolvedValueOnce({ Item: {
      store: 'apple', targetPlan: 'premium', idempotencyHash: hash,
      intentIdCiphertext: Buffer.from('intent:stored-intent-id'),
      intentIdHash: 'stored-hash', status, expiresAtMs: Date.now() + 30_000,
    } });
    await expect(repository.issuePlanChangeIntent(subject, 'ios', 'premium', key))
      .resolves.toMatchObject({ intentId: 'stored-intent-id', status });
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each(['issued', 'awaiting_store'] as const)(
  '対応証拠が未確立なら %s による外部ストア起動要求は拒否する',
  async (status) => {
    const { repository } = setup();
    const intentId = 'c'.repeat(43);
    send.mockReset()
      .mockResolvedValueOnce({ Items: [{
        pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
        store: 'apple', currentLookup: purchaseLookup,
        purchaseDate: verified.purchaseDate, recordVersion: 'head-revision',
      }] })
      .mockResolvedValueOnce({ Item: {
        intentIdHash: createHash('sha256').update(intentId).digest('hex'),
        sourceLookup: purchaseLookup, sourceRecordVersion: 'head-revision',
        idempotencyHash: 'a'.repeat(64), expiresAtMs: Date.now() + 60_000, status,
      } });
    await expect(repository.markPlanChangeAwaitingStore(subject, 'ios', intentId))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
  },
);

it('仮にストア対応証拠が確立しても、活動の受付保証なしではストア起動を許可しない', async () => {
  const { repository } = setup();
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const intentId = 'c'.repeat(43);
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
      store: 'apple', currentLookup: purchaseLookup,
      purchaseDate: verified.purchaseDate, recordVersion: 'head-revision',
    }] })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: createHash('sha256').update(intentId).digest('hex'),
      sourceLookup: purchaseLookup, sourceRecordVersion: 'head-revision',
      idempotencyHash: 'a'.repeat(64), expiresAtMs: Date.now() + 60_000, status: 'issued',
    } });
  await expect(repository.markPlanChangeAwaitingStore(subject, 'ios', intentId))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
});

it('仮に対応証拠と受付条件が確立した場合、同じキーの再送は保存済み許可を返す', async () => {
  const { repository } = setup();
  assumeSalesAcceptanceForRegression(repository);
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const key = 'idempotency-key-123456';
  const hash = createHash('sha256').update(key).digest('hex');
  send.mockReset().mockResolvedValueOnce({ Item: {
    store: 'apple',
    targetPlan: 'premium',
    idempotencyHash: hash,
    intentIdCiphertext: Buffer.from('intent:stored-intent-id'),
    intentIdHash: 'stored-hash',
    status: 'issued',
    expiresAtMs: Date.now() + 30_000,
  } });

  await expect(repository.issuePlanChangeIntent(subject, 'ios', 'premium', key))
    .resolves.toEqual({
      intentId: 'stored-intent-id',
      status: 'issued',
      expiresAtMs: expect.any(Number),
    });
  expect(send).toHaveBeenCalledOnce();
});

it('期限切れ intent は削除せず idempotency と一緒に照合保留へ移す', async () => {
  const { repository } = setup();
  const key = 'idempotency-key-123456';
  const hash = createHash('sha256').update(key).digest('hex');
  send.mockReset()
    .mockResolvedValueOnce({ Item: {
      store: 'apple',
      targetPlan: 'premium',
      idempotencyHash: hash,
      intentIdHash: 'stored-hash',
      intentIdCiphertext: Buffer.from('intent:stored-intent-id'),
      intentKeySk: 'PLAN_CHANGE_INTENT#apple#old-revision',
      status: 'awaiting_store',
      expiresAtMs: Date.now() - 10,
    } })
    .mockResolvedValueOnce({});

  await expect(repository.issuePlanChangeIntent(subject, 'ios', 'premium', key))
    .resolves.toMatchObject({
      intentId: 'stored-intent-id',
      status: 'reconcile_required',
    });
  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems).toHaveLength(2);
  expect(command.input.TransactItems?.every((item) =>
    item.Update?.ExpressionAttributeValues?.[':reconcile'] === 'reconcile_required',
  )).toBe(true);
});

it('仮に対応証拠と受付条件が確立した場合、intent 遷移の通信障害を競合へ変換しない', async () => {
  const { repository } = setup();
  assumeSalesAcceptanceForRegression(repository);
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const intentId = 'g'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const head = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#HEAD#apple',
    store: 'apple',
    currentLookup: purchaseLookup,
    purchaseDate: verified.purchaseDate,
    recordVersion: 'head-revision',
  };
  const intent = {
    pk: `OWNER#device:${subject}`,
    sk: 'PLAN_CHANGE_INTENT#apple#head-revision',
    store: 'apple',
    sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision',
    targetPlan: 'premium',
    idempotencyHash: 'idempotency-hash',
    intentIdHash,
    status: 'issued',
    expiresAtMs: Date.now() + 60_000,
  };
  const outage = new Error('DynamoDB unavailable');
  send.mockReset()
    .mockResolvedValueOnce({ Items: [head] })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { switch: 'sales', state: 'on', revision: 'sales-r1' } })
    .mockRejectedValueOnce(outage);

  await expect(repository.markPlanChangeAwaitingStore(subject, 'ios', intentId))
    .rejects.toBe(outage);
});

it('仮に対応証拠と受付条件が確立した場合、intent 遷移の条件競合を conflict として返す', async () => {
  const { repository } = setup();
  assumeSalesAcceptanceForRegression(repository);
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const intentId = 'h'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const head = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#HEAD#apple',
    store: 'apple',
    currentLookup: purchaseLookup,
    purchaseDate: verified.purchaseDate,
    recordVersion: 'head-revision',
  };
  const intent = {
    pk: `OWNER#device:${subject}`,
    sk: 'PLAN_CHANGE_INTENT#apple#head-revision',
    store: 'apple',
    sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision',
    targetPlan: 'premium',
    idempotencyHash: 'idempotency-hash',
    intentIdHash,
    status: 'issued',
    expiresAtMs: Date.now() + 60_000,
  };
  const conditionalFailure = Object.assign(new Error('transaction canceled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: [
      { Code: 'ConditionalCheckFailed' },
      { Code: 'None' },
      { Code: 'None' },
      { Code: 'None' },
    ],
  });
  send.mockReset()
    .mockResolvedValueOnce({ Items: [head] })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { switch: 'sales', state: 'on', revision: 'sales-r1' } })
    .mockRejectedValueOnce(conditionalFailure)
    .mockResolvedValueOnce({});

  await expect(repository.markPlanChangeAwaitingStore(subject, 'ios', intentId))
    .rejects.toMatchObject({ statusCode: 409 });
});

it.each(['issued', 'awaiting_store'])(
  '期限切れの %s 許可はストア画面起動や購入登録をせず、照合保留にする',
  async (status) => {
    const { repository, billing, acknowledge } = setup();
    const intentId = 'c'.repeat(43);
    const expiresAtMs = Date.now() - 1;
    const intentIdHash = createHash('sha256').update(intentId).digest('hex');
    send.mockReset()
      .mockResolvedValueOnce({ Items: [{
        pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
        store: 'apple', currentLookup: purchaseLookup,
        purchaseDate: verified.purchaseDate, recordVersion: 'head-revision',
      }] })
      .mockResolvedValueOnce({ Item: {
        intentIdHash, sourceLookup: purchaseLookup,
        sourceRecordVersion: 'head-revision', idempotencyHash: 'key-hash',
        expiresAtMs, status,
      } })
      .mockResolvedValueOnce({});

    await expect(repository.markPlanChangeAwaitingStore(subject, 'ios', intentId))
      .rejects.toMatchObject({ statusCode: 503 });
    const command: unknown = send.mock.calls[2]?.[0];
    if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
    const operations = command.input.TransactItems ?? [];
    expect(operations).toHaveLength(2);
    expect(operations.map((operation) => operation.Update?.Key?.sk)).toEqual([
      'PLAN_CHANGE_INTENT#apple#head-revision',
      'PLAN_CHANGE_IDEMPOTENCY#key-hash',
    ]);
    for (const operation of operations) {
      expect(operation.Update?.ExpressionAttributeValues).toMatchObject({
        ':reconcile': 'reconcile_required',
        ':expiresAtMs': expiresAtMs,
      });
      expect(operation.Update?.ConditionExpression).toContain('#status = :issued OR #status = :awaiting');
    }
    expect(operations[1]?.Update?.ExpressionAttributeValues).toMatchObject({
      ':intentIdHash': intentIdHash,
      ':intentKeySk': 'PLAN_CHANGE_INTENT#apple#head-revision',
    });
    expect(billing.verify).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
  },
);

it('期限切れ許可の照合保留で書き込みが競合したら成功扱いしない', async () => {
  const { repository, acknowledge } = setup();
  const intentId = 'c'.repeat(43);
  const conflict = Object.assign(new Error('競合'), { name: 'TransactionCanceledException' });
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
      store: 'apple', currentLookup: purchaseLookup,
      purchaseDate: verified.purchaseDate, recordVersion: 'head-revision',
    }] })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: createHash('sha256').update(intentId).digest('hex'),
      sourceLookup: purchaseLookup, sourceRecordVersion: 'head-revision',
      idempotencyHash: 'key-hash', expiresAtMs: Date.now() - 1,
      status: 'awaiting_store',
    } })
    .mockRejectedValueOnce(conflict);

  await expect(repository.markPlanChangeAwaitingStore(subject, 'ios', intentId))
    .rejects.toBe(conflict);
  expect(send).toHaveBeenCalledTimes(3);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('期限切れ後に届いた検証済み変更購入も旧権利を更新せず照合保留にする', async () => {
  const { repository, billing, acknowledge } = setup();
  const intentId = 'c'.repeat(43);
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, plan: 'premium', productId: 'halolang.premium',
  });
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
      store: 'apple', currentLookup: purchaseLookup,
      purchaseDate: verified.purchaseDate, recordVersion: 'head-revision',
    }] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: {
      intentIdHash: createHash('sha256').update(intentId).digest('hex'),
      sourceLookup: purchaseLookup, sourceRecordVersion: 'head-revision',
      idempotencyHash: 'key-hash', expiresAtMs: Date.now() - 1,
      status: 'awaiting_store',
    } })
    .mockResolvedValueOnce({});

  await expect(repository.register(subject, purchase, false, 'apple', intentId))
    .rejects.toMatchObject({ statusCode: 503 });
  const command: unknown = send.mock.calls[3]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems).toHaveLength(2);
  expect(command.input.TransactItems?.every((item) =>
    item.Update?.ExpressionAttributeValues?.[':reconcile'] === 'reconcile_required',
  )).toBe(true);
  expect(acknowledge).not.toHaveBeenCalled();
});

it.each(['unknown', 'not-entitled', 'exception'] as const)(
  '変更購入の検証が %s の場合、許可と冪等記録を原子的に照合保留にする',
  async (failure) => {
    const { repository, billing, acknowledge } = setup();
    const intentId = 'c'.repeat(43);
    const intentIdHash = createHash('sha256').update(intentId).digest('hex');
    const intentKeySk = 'PLAN_CHANGE_INTENT#apple#head-revision';
    const idempotencyHash = 'a'.repeat(64);
    const binding = {
      intentIdHash, store: 'apple', sourceLookup: purchaseLookup,
      sourceRecordVersion: 'head-revision', targetPlan: 'premium',
    };
    if (failure === 'exception') vi.mocked(billing.verify).mockRejectedValue(new Error('store unavailable'));
    else if (failure === 'unknown') vi.mocked(billing.verify).mockResolvedValue(undefined);
    else vi.mocked(billing.verify).mockResolvedValue({ ...verified, entitled: false, state: 'canceled' });
    send.mockReset()
      .mockResolvedValueOnce({ Item: { ...binding, intentKeySk } })
      .mockResolvedValueOnce({ Item: { ...binding, idempotencyHash, status: 'awaiting_store' } })
      .mockResolvedValueOnce({});

    await expect(repository.register(subject, purchase, false, 'apple', intentId))
      .rejects.toMatchObject({ statusCode: 503 });
    const command: unknown = send.mock.calls[2]?.[0];
    if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
    expect(command.input.TransactItems).toHaveLength(3);
    expect(command.input.TransactItems?.[0]?.ConditionCheck?.Key?.sk)
      .toBe(`PLAN_CHANGE_INTENT_ID#${intentIdHash}`);
    expect(command.input.TransactItems?.slice(1).map((item) => item.Update?.Key?.sk)).toEqual([
      intentKeySk, `PLAN_CHANGE_IDEMPOTENCY#${idempotencyHash}`,
    ]);
    expect(command.input.TransactItems?.slice(1).every((item) =>
      item.Update?.ExpressionAttributeValues?.[':expected'] === 'awaiting_store' &&
      item.Update.ExpressionAttributeValues[':reconcile'] === 'reconcile_required',
    )).toBe(true);
    expect(acknowledge).not.toHaveBeenCalled();
  },
);

it('照合保留への遷移が競合した場合は購入を更新せず失敗する', async () => {
  const { repository, billing, acknowledge } = setup();
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const binding = {
    intentIdHash, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision', targetPlan: 'premium',
  };
  vi.mocked(billing.verify).mockResolvedValue(undefined);
  const conflict = new Error('transaction conflict');
  send.mockReset()
    .mockResolvedValueOnce({ Item: { ...binding, intentKeySk: 'PLAN_CHANGE_INTENT#apple#head-revision' } })
    .mockResolvedValueOnce({ Item: { ...binding, idempotencyHash: 'a'.repeat(64), status: 'issued' } })
    .mockRejectedValueOnce(conflict);
  await expect(repository.register(subject, purchase, true, 'apple', intentId)).rejects.toBe(conflict);
  expect(send).toHaveBeenCalledTimes(3);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('変更許可の対応関係が不明な場合は保留記録や購入を更新しない', async () => {
  const { repository, billing, acknowledge } = setup();
  vi.mocked(billing.verify).mockResolvedValue(undefined);
  send.mockReset().mockResolvedValueOnce({});
  await expect(repository.register(subject, purchase, true, 'apple', 'c'.repeat(43)))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toBeInstanceOf(GetCommand);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('旧クライアントで決済後の issued 許可はストア検証後も照合保留し権利を更新しない', async () => {
  const { repository, billing, acknowledge } = setup();
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intentKeySk = 'PLAN_CHANGE_INTENT#apple#head-revision';
  const binding = {
    intentIdHash, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision', targetPlan: 'premium',
  };
  const locator = { ...binding, intentKeySk };
  const intent = { ...binding, idempotencyHash: 'a'.repeat(64), status: 'issued',
    expiresAtMs: Date.now() + 60_000 };
  const head = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple', store: 'apple',
    currentLookup: purchaseLookup, purchaseDate: verified.purchaseDate, recordVersion: 'head-revision',
  };
  const previous = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard', store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup, plan: 'standard',
    purchaseDate: verified.purchaseDate, recordVersion: 'old-version',
  };
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, plan: 'premium', productId: 'halolang.premium',
  });
  let transaction: TransactWriteCommand | undefined;
  send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof QueryCommand) return { Items: [head, previous] };
    if (command instanceof GetCommand) {
      if (command.input.Key?.sk === `PLAN_CHANGE_INTENT_ID#${intentIdHash}`) return { Item: locator };
      if (command.input.Key?.sk === intentKeySk) return { Item: intent };
    }
    if (command instanceof TransactWriteCommand) {
      transaction = command;
      return {};
    }
    throw new Error('unexpected command');
  });
  await expect(repository.register(subject, purchase, false, 'apple', intentId))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(transaction?.input.TransactItems?.some((item) => item.Put || item.Delete)).toBe(false);
  expect(transaction?.input.TransactItems?.find((item) => item.Update?.Key?.sk === intentKeySk)
    ?.Update?.ExpressionAttributeValues?.[':reason']).toBe('intent_binding_unverified');
  expect(acknowledge).not.toHaveBeenCalled();
});

it('検証不能の変更を保留後、監視が収集し配送失敗から同じ ID で回復する', async () => {
  const { repository, billing, acknowledge } = setup();
  vi.mocked(billing.verify).mockResolvedValue(undefined);
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intentKeySk = 'PLAN_CHANGE_INTENT#apple#head-revision';
  const binding = {
    intentIdHash, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision', targetPlan: 'premium',
  };
  const intent = { ...binding, sk: intentKeySk, idempotencyHash: 'a'.repeat(64),
    status: 'awaiting_store', expiresAtMs: 2000 };
  const locator = { ...binding, intentKeySk };
  const idempotency = { status: 'awaiting_store' };
  let monitorRecord: Record<string, unknown> | undefined;
  let now = 1000;
  send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof GetCommand) {
      const sk = String(command.input.Key?.sk);
      if (sk === `PLAN_CHANGE_INTENT_ID#${intentIdHash}`) return { Item: locator };
      if (sk === intentKeySk) return { Item: intent };
      if (sk === 'RUN') return { Item: monitorRecord };
    }
    if (command instanceof TransactWriteCommand) {
      expect(intent.status).toBe('awaiting_store');
      expect(idempotency.status).toBe('awaiting_store');
      intent.status = 'reconcile_required';
      idempotency.status = 'reconcile_required';
      return {};
    }
    if (command instanceof ScanCommand) {
      return { Items: [{ sk: intent.sk, status: intent.status, expiresAtMs: intent.expiresAtMs }] };
    }
    if (command instanceof PutCommand) {
      monitorRecord = { ...command.input.Item };
      return {};
    }
    if (command instanceof UpdateCommand && monitorRecord) {
      const values = command.input.ExpressionAttributeValues;
      if (values?.[':pending']) {
        monitorRecord.status = 'delivering';
        monitorRecord.leaseOwner = values[':owner'];
        monitorRecord.leaseUntilMs = values[':until'];
      } else {
        expect(monitorRecord.leaseOwner).toBe(values?.[':owner']);
        monitorRecord.status = 'delivered';
        monitorRecord.ttlAt = values?.[':ttlAt'];
        monitorRecord.retainUntilMs = values?.[':retainUntilMs'];
        delete monitorRecord.leaseOwner;
        delete monitorRecord.leaseUntilMs;
      }
      return {};
    }
    throw new Error('unexpected command');
  });
  await expect(repository.register(subject, purchase, false, 'apple', intentId))
    .rejects.toMatchObject({ statusCode: 503 });
  const notify = vi.fn().mockRejectedValueOnce(new Error('delivery unavailable')).mockResolvedValueOnce(undefined);
  const monitor = new PlanChangeMonitor('subscriptions', { send: notify }, 4, 10_000, 5000, 20_000, () => now);
  const runId = '57f26d92-1b14-4c80-a591-d085c7d26629';
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(monitorRecord?.status).toBe('delivering');
  expect(monitorRecord).not.toHaveProperty('ttlAt');
  now += 10_000;
  await expect(monitor.run(runId, 1000, 100_000)).resolves.toMatchObject({ reconcileRequired: 1 });
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
  expect(monitorRecord?.status).toBe('delivered');
  expect(JSON.stringify(notify.mock.calls)).not.toContain(subject);
  expect(JSON.stringify(notify.mock.calls)).not.toContain(intentId);
  expect(acknowledge).not.toHaveBeenCalled();
});

it.each([
  { reason: 'verification_unknown', from: 'awaiting_store' },
  { reason: 'verification_unknown', from: 'issued' },
  { reason: 'expired', from: 'awaiting_store' },
])('対応証拠がない照合保留はストア検証後も復旧しない: $reason/$from', async ({ reason, from }) => {
  const { repository, billing, acknowledge } = setup();
  const now = Date.now();
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intentKeySk = 'PLAN_CHANGE_INTENT#apple#head-revision';
  const intent = {
    intentIdHash, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision', targetPlan: 'premium',
    idempotencyHash: 'a'.repeat(64), status: 'reconcile_required',
    reconcileReason: reason, reconcileFromStatus: from,
    createdAtMs: now - 2000, storeStartedAtMs: now - 1000, expiresAtMs: now + 60_000,
  };
  const locator = {
    intentIdHash, intentKeySk, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'head-revision', targetPlan: 'premium',
  };
  const head = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple', store: 'apple',
    currentLookup: purchaseLookup, purchaseDate: now - 5000, recordVersion: 'head-revision',
  };
  const previous = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard', store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
    plan: 'standard', purchaseDate: now - 5000, recordVersion: 'old-version',
  };
  const change = { ...verified, plan: 'premium' as const, productId: 'halolang.premium', purchaseDate: now };
  vi.mocked(billing.verify).mockResolvedValue(change);
  send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof QueryCommand) return { Items: [head, previous] };
    if (command instanceof GetCommand) {
      if (command.input.Key?.sk === `PLAN_CHANGE_INTENT_ID#${intentIdHash}`) return { Item: locator };
      if (command.input.Key?.sk === intentKeySk) return { Item: intent };
    }
    throw new Error('unexpected command');
  });
  await expect(repository.register(subject, purchase, false, 'apple', intentId)).rejects.toThrow();
  expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
  expect(acknowledge).not.toHaveBeenCalled();
});

it.each(['apple', 'google'] as const)(
  '%s の開始前・境界・別購入は許可との対応証拠なしでは照合保留を解除しない',
  async (store) => {
    const now = Date.now();
    const old = store === 'apple' ? '12345' : 'old-token';
    const next = store === 'apple' ? '12345' : 'new-token';
    for (const [label, date, unrelated, expired] of [
      ['発行前', now - 2001, false, false],
      ['発行時', now - 2000, false, false],
      ['起動直前', now - 1001, false, false],
      ['起動時', now - 1000, false, false],
      ['起動後', now - 999, false, false],
      ['期限直前', now + 59_999, false, false],
      ['期限時', now + 60_000, false, false],
      ['期限後', now + 60_001, false, false],
      ['期限到来後の照会', now - 999, false, true],
      ['別購入', now - 999, true, false],
    ] as const) {
      const { repository, billing, acknowledge } = setup();
      const intentId = 'c'.repeat(43);
      const intentIdHash = createHash('sha256').update(intentId).digest('hex');
      const oldLookup = billing.purchaseLookup(store, old);
      const intentKeySk = `PLAN_CHANGE_INTENT#${store}#head-revision`;
      const binding = {
        intentIdHash, store, sourceLookup: oldLookup,
        sourceRecordVersion: 'head-revision', targetPlan: 'premium',
      };
      const intent = {
        ...binding, idempotencyHash: 'a'.repeat(64), status: 'reconcile_required',
        reconcileReason: 'verification_unknown', reconcileFromStatus: 'awaiting_store',
        createdAtMs: now - 2000, storeStartedAtMs: now - 1000,
        expiresAtMs: expired ? now : now + 60_000,
      };
      const locator = { ...binding, intentKeySk };
      const head = {
        pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#HEAD#${store}`, store,
        currentLookup: oldLookup, purchaseDate: now - 5000, recordVersion: 'head-revision',
      };
      const previous = {
        pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#${store}#standard`, store,
        referenceCiphertext: Buffer.from(`enc:${old}`), purchaseLookup: oldLookup,
        plan: 'standard', purchaseDate: now - 5000, recordVersion: 'old-version',
      };
      const submitted = unrelated ? (store === 'apple' ? '67890' : 'different-token') : next;
      vi.mocked(billing.verify).mockResolvedValue({
        ...verified, plan: 'premium', productId: 'halolang.premium', reference: submitted,
        purchaseDate: date, ...(store === 'google' && !unrelated ? { replacesReference: old } : {}),
      });
      send.mockReset().mockImplementation(async (command: unknown) => {
        if (command instanceof QueryCommand) return { Items: [head, previous] };
        if (command instanceof GetCommand) {
          if (command.input.Key?.sk === `PLAN_CHANGE_INTENT_ID#${intentIdHash}`) return { Item: locator };
          if (command.input.Key?.sk === intentKeySk) return { Item: intent };
        }
        throw new Error(`unexpected command: ${label}`);
      });
      await expect(repository.register(subject, { store, reference: submitted }, false, store, intentId))
        .rejects.toThrow();
      expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand), label).toBe(false);
      expect(intent.status, label).toBe('reconcile_required');
      expect(acknowledge, label).not.toHaveBeenCalled();
    }
  },
);

it.each(['apple', 'google'] as const)(
  '%s の起動確認前後の購入時刻だけでは開始済み許可を消費しない',
  async (store) => {
    const now = Date.now();
    const old = store === 'apple' ? '12345' : 'old-token';
    const next = store === 'apple' ? '12345' : 'new-token';
    for (const purchaseDate of [now - 1001, now - 1000, now - 999]) {
      const { repository, billing, acknowledge } = setup();
      const intentId = 'c'.repeat(43);
      const intentIdHash = createHash('sha256').update(intentId).digest('hex');
      const oldLookup = billing.purchaseLookup(store, old);
      const intentKeySk = `PLAN_CHANGE_INTENT#${store}#head-revision`;
      const binding = {
        intentIdHash, store, sourceLookup: oldLookup,
        sourceRecordVersion: 'head-revision', targetPlan: 'premium',
      };
      const intent = {
        ...binding, idempotencyHash: 'a'.repeat(64), status: 'awaiting_store',
        createdAtMs: now - 2000, storeStartedAtMs: now - 1000, expiresAtMs: now + 60_000,
      };
      const locator = { ...binding, intentKeySk };
      const head = {
        pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#HEAD#${store}`, store,
        currentLookup: oldLookup, purchaseDate: now - 5000, recordVersion: 'head-revision',
      };
      const previous = {
        pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#${store}#standard`, store,
        referenceCiphertext: Buffer.from(`enc:${old}`), purchaseLookup: oldLookup,
        plan: 'standard', purchaseDate: now - 5000, recordVersion: 'old-version',
      };
      vi.mocked(billing.verify).mockResolvedValue({
        ...verified, plan: 'premium', productId: 'halolang.premium', reference: next, purchaseDate,
        ...(store === 'google' ? { replacesReference: old } : {}),
      });
      let transaction: TransactWriteCommand | undefined;
      send.mockReset().mockImplementation(async (command: unknown) => {
        if (command instanceof QueryCommand) return { Items: [head, previous] };
        if (command instanceof GetCommand) {
          if (command.input.Key?.sk === `PLAN_CHANGE_INTENT_ID#${intentIdHash}`) return { Item: locator };
          if (command.input.Key?.sk === intentKeySk) return { Item: intent };
        }
        if (command instanceof TransactWriteCommand) {
          transaction = command;
          return {};
        }
        throw new Error('unexpected command');
      });
      await expect(repository.register(subject, { store, reference: next }, false, store, intentId))
        .rejects.toMatchObject({ statusCode: 503 });
      expect(transaction?.input.TransactItems?.some((item) => item.Put || item.Delete)).toBe(false);
      expect(transaction?.input.TransactItems?.find((item) => item.Update?.Key?.sk === intentKeySk)
        ?.Update?.ExpressionAttributeValues?.[':reason']).toBe('intent_binding_unverified');
      expect(acknowledge).not.toHaveBeenCalled();
    }
  },
);

it('販売停止中は未登録の購入を拒否する', async () => {
  send.mockReset().mockResolvedValueOnce({ Items: [] });
  const { repository, acknowledge } = setup();

  await expect(repository.register(subject, purchase, false, 'apple')).rejects.toMatchObject({ statusCode: 403 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0]).toBeInstanceOf(QueryCommand);
  expect(acknowledge).not.toHaveBeenCalled();
});

it.each(['apple', 'google'] as const)(
  'sales on を直接渡されても活動の受付保証なしでは %s の新規購入を登録しない',
  async (store) => {
    const { repository, billing, acknowledge } = setup();
    const value = { store, reference: store === 'apple' ? '12345' : 'google-token' };
    vi.mocked(billing.verify).mockResolvedValue({ ...verified, reference: value.reference });
    send.mockReset().mockResolvedValueOnce({ Items: [] });
    await expect(repository.register(subject, value, true, store))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(QueryCommand);
    expect(acknowledge).not.toHaveBeenCalled();
  },
);

it('sales スイッチを取得できない場合も未登録購入を拒否し、サービス利用不可を返す', async () => {
  send.mockReset()
    .mockRejectedValueOnce(new Error('DynamoDB unavailable'))
    .mockResolvedValueOnce({ Items: [] });
  const { repository } = setup();
  const salesOpen = await repository.salesOpen();

  await expect(repository.register(subject, purchase, salesOpen, 'apple'))
    .rejects.toMatchObject({ statusCode: 503 });
});

it('販売停止中でも以前に登録した同一購入の復元を許可し、参照を暗号文で保存する', async () => {
  send.mockReset()
    .mockResolvedValueOnce({
      Items: [{
        pk: `OWNER#device:${subject}`,
        sk: 'SUBSCRIPTION#apple#standard',
        store: 'apple',
        referenceCiphertext: Buffer.from('enc:12345'),
        purchaseLookup,
      }],
    })
    .mockResolvedValueOnce({});
  const { repository, acknowledge } = setup();

  await repository.register(subject, purchase, false, 'apple');

  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const put = command.input.TransactItems?.find((item) => 'Put' in item);
  const purchasePut = put && 'Put' in put ? put.Put : undefined;
  if (!purchasePut) throw new Error('Expected purchase record');
  expect(purchasePut.Item).toMatchObject({
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
    productId: 'halolang.standard',
    state: 'active',
  });
  expect(purchasePut.Item).not.toHaveProperty('reference');
  expect(acknowledge).toHaveBeenCalledWith(verified);
});

it('sales 読取不能でも検証済みの既存購入は復元できる', async () => {
  const { repository, acknowledge } = setup();
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
      store: 'apple', referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
    }] })
    .mockResolvedValueOnce({});
  await expect(repository.register(subject, purchase, undefined, 'apple')).resolves.toBeUndefined();
  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems?.some((item) =>
    item.ConditionCheck?.Key?.pk === 'FEATURE_SWITCH',
  )).toBe(false);
  expect(acknowledge).toHaveBeenCalledWith(verified);
});

it('仮に受付条件が実装された場合、検証済み権利の保存後に acknowledge する', async () => {
  send.mockReset().mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({});
  const { repository, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);

  await repository.register(subject, purchase, true, 'apple');

  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const put = command.input.TransactItems?.find((item) => 'Put' in item);
  const purchasePut = put && 'Put' in put ? put.Put : undefined;
  if (!purchasePut) throw new Error('Expected purchase record');
  expect(purchasePut.Item).toMatchObject({
    referenceCiphertext: Buffer.from('enc:12345'),
    expiresAt: verified.expiresAt,
    purchaseDate: verified.purchaseDate,
  });
  const switchCheck = command.input.TransactItems?.find(
    (item) => item.ConditionCheck?.TableName === 'subscriptions' &&
      item.ConditionCheck.Key?.pk === 'FEATURE_SWITCH',
  );
  expect(switchCheck?.ConditionCheck?.ExpressionAttributeValues).toMatchObject({
    ':sales': 'sales',
    ':on': 'on',
  });
  expect(acknowledge).toHaveBeenCalledOnce();
});

it('仮に受付条件が実装された場合、Google 購入を保存してから acknowledge する', async () => {
  const replacement = { store: 'google', reference: 'replacement-token' } as const;
  const current: VerifiedPurchase = {
    ...verified,
    plan: 'premium',
    productId: 'halolang.premium',
    reference: replacement.reference,
    acknowledgeProduct: 'halolang.premium',
  };
  send.mockReset()
    .mockResolvedValueOnce({ Items: [] })
    .mockResolvedValueOnce({});
  const { repository, billing, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);
  vi.mocked(billing.verify).mockResolvedValue(current);

  await repository.register(subject, replacement, true, 'google');

  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const put = command.input.TransactItems?.find((item) => 'Put' in item)?.Put;
  expect(put?.Item).toMatchObject({
    sk: 'SUBSCRIPTION#google#premium',
    store: 'google',
    plan: 'premium',
    referenceCiphertext: Buffer.from('enc:replacement-token'),
    purchaseLookup: billing.purchaseLookup('google', 'replacement-token'),
  });
  expect(acknowledge).toHaveBeenCalledWith(current);
});

it('仮に受付条件が実装された場合、同プランのトークン置換は読取記録を条件にする', async () => {
  const { repository, billing, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);
  const old = 'old-token';
  const next = 'new-token';
  const lookup = billing.purchaseLookup('google', old);
  const replacement: VerifiedPurchase = {
    ...verified,
    reference: next,
    replacesReference: old,
  };
  vi.mocked(billing.verify).mockResolvedValue(replacement);
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#google#standard',
    store: 'google',
    referenceCiphertext: Buffer.from(`enc:${old}`),
    purchaseLookup: lookup,
    recordVersion: 'version-before',
    purchaseDate: verified.purchaseDate,
  }] }).mockResolvedValueOnce({});

  await repository.register(subject, { store: 'google', reference: next }, true, 'google');

  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const put = command.input.TransactItems?.find((item) => item.Put)?.Put;
  expect(put?.ConditionExpression).toContain('recordVersion = :previousVersion');
  expect(put?.ExpressionAttributeValues).toMatchObject({
    ':previousVersion': 'version-before',
    ':previousLookup': lookup,
  });
  expect(put?.Item?.referenceCiphertext).toEqual(Buffer.from(`enc:${next}`));
  expect(acknowledge).toHaveBeenCalledWith(replacement);
});

it('遅れて届いた旧トークンは、同じプランの新トークンを上書きしない', async () => {
  const { repository, billing, acknowledge } = setup();
  const old = 'old-token';
  const next = 'new-token';
  const stale: VerifiedPurchase = {
    ...verified,
    reference: old,
    purchaseDate: 1000,
  };
  vi.mocked(billing.verify).mockResolvedValue(stale);
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#google#standard',
    store: 'google',
    referenceCiphertext: Buffer.from(`enc:${next}`),
    purchaseLookup: billing.purchaseLookup('google', next),
    recordVersion: 'new-version',
    purchaseDate: 2000,
  }] });

  await expect(repository.register(subject, { store: 'google', reference: old }, true, 'google'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('仮に受付条件が実装された場合、新規購入の登録競合では acknowledge しない', async () => {
  const conflict = Object.assign(new Error('transaction canceled'), { name: 'TransactionCanceledException' });
  send.mockReset().mockResolvedValueOnce({ Items: [] }).mockRejectedValueOnce(conflict);
  const { repository, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);
  await expect(repository.register(subject, purchase, true, 'apple')).rejects.toBe(conflict);
  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems?.find((item) => item.Put)?.Put?.ConditionExpression)
    .toBe('attribute_not_exists(pk)');
  expect(acknowledge).not.toHaveBeenCalled();
});

it('購入記録の走査が途中で終わった場合は登録も acknowledge もしない', async () => {
  send.mockReset().mockResolvedValueOnce({
    Items: [],
    LastEvaluatedKey: { pk: `OWNER#device:${subject}`, sk: 'cursor' },
  });
  const { repository, acknowledge } = setup();
  await expect(repository.register(subject, purchase, true, 'apple'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('連携していない有効な旧購入がある場合、別トークンを上書きしない', async () => {
  const { repository, billing, acknowledge } = setup();
  const old = 'old-token';
  const next = 'new-token';
  vi.mocked(billing.verify)
    .mockResolvedValueOnce({ ...verified, reference: next, purchaseDate: 3000 })
    .mockResolvedValueOnce({ ...verified, reference: old, purchaseDate: 1000 });
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#google#standard',
    store: 'google',
    referenceCiphertext: Buffer.from(`enc:${old}`),
    purchaseLookup: billing.purchaseLookup('google', old),
    recordVersion: 'old-version',
    purchaseDate: 1000,
  }] });

  await expect(repository.register(subject, { store: 'google', reference: next }, true, 'google'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(acknowledge).not.toHaveBeenCalled();
});

it('仮に受付条件が実装された場合、期限切れ後の新規購入を競合防止して登録する', async () => {
  const { repository, billing, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);
  const old = 'old-token';
  const next = 'new-token';
  const incoming = { ...verified, reference: next, purchaseDate: 3000 };
  vi.mocked(billing.verify)
    .mockResolvedValueOnce(incoming)
    .mockResolvedValueOnce({
      ...verified, reference: old, purchaseDate: 1000, state: 'expired', entitled: false,
    });
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#google#standard',
    store: 'google',
    referenceCiphertext: Buffer.from(`enc:${old}`),
    purchaseLookup: billing.purchaseLookup('google', old),
    recordVersion: 'old-version',
    purchaseDate: 1000,
  }] }).mockResolvedValueOnce({});

  await repository.register(subject, { store: 'google', reference: next }, true, 'google');
  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems?.find((item) => item.Put)?.Put?.ConditionExpression)
    .toContain('recordVersion = :previousVersion');
  expect(acknowledge).toHaveBeenCalledWith(incoming);
});

it('仮に受付条件が実装された場合、購入の置換競合では acknowledge しない', async () => {
  const { repository, billing, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);
  const old = 'old-token';
  const next = 'new-token';
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, reference: next, replacesReference: old,
  });
  const conflict = Object.assign(new Error('transaction canceled'), { name: 'TransactionCanceledException' });
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#google#standard',
    store: 'google',
    referenceCiphertext: Buffer.from(`enc:${old}`),
    purchaseLookup: billing.purchaseLookup('google', old),
    recordVersion: 'old-version',
    purchaseDate: 1000,
  }] }).mockRejectedValueOnce(conflict);

  await expect(repository.register(subject, { store: 'google', reference: next }, true, 'google'))
    .rejects.toBe(conflict);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('仮に対応証拠が確立した場合、Google の旧記録と現在購入を同一トランザクションで切り替える', async () => {
  const { repository, billing, acknowledge } = setup();
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const old = 'old-token';
  const next = 'new-token';
  const oldLookup = billing.purchaseLookup('google', old);
  const nextLookup = billing.purchaseLookup('google', next);
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intent = {
    pk: `OWNER#device:${subject}`,
    sk: 'PLAN_CHANGE_INTENT#google#head-version',
    store: 'google',
    sourceLookup: oldLookup,
    sourceRecordVersion: 'head-version',
    targetPlan: 'premium',
    idempotencyHash: 'idempotency-hash',
    intentIdHash,
    status: 'issued',
    createdAtMs: 1000,
    expiresAtMs: Date.now() + 60_000,
  };
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, plan: 'premium', reference: next, replacesReference: old,
    productId: 'halolang.premium', purchaseDate: 2000,
  });
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#google',
      store: 'google', currentLookup: oldLookup, purchaseDate: 1000, recordVersion: 'head-version',
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard',
      store: 'google', referenceCiphertext: Buffer.from(`enc:${old}`),
      purchaseLookup: oldLookup, purchaseDate: 1000, recordVersion: 'old-version',
      plan: 'standard',
    },
  ] })
    .mockResolvedValueOnce({ Item: {
      intentIdHash,
      intentKeySk: intent.sk,
      store: 'google',
      sourceLookup: oldLookup,
      sourceRecordVersion: 'head-version',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: {
      intentIdHash,
      intentKeySk: intent.sk,
      store: 'google',
      sourceLookup: oldLookup,
      sourceRecordVersion: 'head-version',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: { switch: 'sales', state: 'on', revision: 'sales-r1' } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { ...intent, status: 'awaiting_store' } })
    .mockResolvedValueOnce({});

  await repository.register(
    subject,
    { store: 'google', reference: next },
    false,
    'google',
    intentId,
  );
  const command: unknown = send.mock.calls[8]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const headPut = command.input.TransactItems?.find(
    (item) => item.Put?.Item?.sk === 'SUBSCRIPTION#HEAD#google',
  )?.Put;
  expect(headPut?.ConditionExpression).toBe('recordVersion = :previousVersion');
  expect(headPut?.ExpressionAttributeValues?.[':previousVersion']).toBe('head-version');
  expect(headPut?.Item?.currentLookup).toBe(nextLookup);
  expect(command.input.TransactItems?.find(
    (item) => item.Put?.Item?.sk === 'SUBSCRIPTION#google#premium',
  )?.Put?.Item?.referenceCiphertext).toEqual(Buffer.from(`enc:${next}`));
  expect(command.input.TransactItems?.some(
    (item) => item.ConditionCheck?.Key?.pk === 'FEATURE_SWITCH',
  )).toBe(false);
  expect(command.input.TransactItems?.some(
    (item) => item.Update?.Key?.sk === 'PLAN_CHANGE_IDEMPOTENCY#idempotency-hash',
  )).toBe(true);
  const idempotencyUpdate = command.input.TransactItems?.find(
    (item) => item.Update?.Key?.sk === 'PLAN_CHANGE_IDEMPOTENCY#idempotency-hash',
  )?.Update;
  expect(idempotencyUpdate?.ConditionExpression).toContain('#status = :awaiting');
  expect(acknowledge).toHaveBeenCalledOnce();
});

it('仮に対応証拠が確立した場合、Apple の同一元購入 ID の変更を旧プラン行から置き換える', async () => {
  const { repository, billing, acknowledge } = setup();
  vi.spyOn(repository as unknown as { hasVerifiedPlanChangeBinding(): boolean },
    'hasVerifiedPlanChangeBinding').mockReturnValue(true);
  const change = {
    ...verified,
    plan: 'premium',
    productId: 'halolang.premium',
    purchaseDate: Date.now(),
    nextChange: { status: 'none' },
  } as const;
  const intentId = 'a'.repeat(43);
  const idempotencyHash = 'apple-change-idempotency';
  const currentHead = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#HEAD#apple',
    store: 'apple',
    currentLookup: purchaseLookup,
    purchaseDate: verified.purchaseDate,
    recordVersion: 'apple-head',
  };
  const currentPurchase = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
    productId: 'halolang.standard',
    state: 'active',
    purchaseDate: verified.purchaseDate,
    expiresAt: verified.expiresAt,
    recordVersion: 'old-apple-record',
  };
  const intent = {
    pk: `OWNER#device:${subject}`,
    sk: 'PLAN_CHANGE_INTENT#apple#apple-head',
    store: 'apple',
    sourceLookup: purchaseLookup,
    sourceRecordVersion: 'apple-head',
    targetPlan: 'premium',
    idempotencyHash,
    intentIdHash: createHash('sha256').update(intentId).digest('hex'),
    status: 'issued',
    createdAtMs: change.purchaseDate - 1000,
    expiresAtMs: Date.now() + 60_000,
  };
  vi.mocked(billing.verify).mockResolvedValue(change);
  send.mockReset()
    .mockResolvedValueOnce({ Items: [currentHead, currentPurchase] })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: intent.intentIdHash,
      intentKeySk: intent.sk,
      store: 'apple',
      sourceLookup: purchaseLookup,
      sourceRecordVersion: 'apple-head',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: intent.intentIdHash,
      intentKeySk: intent.sk,
      store: 'apple',
      sourceLookup: purchaseLookup,
      sourceRecordVersion: 'apple-head',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: { switch: 'sales', state: 'on', revision: 'sales-r1' } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { ...intent, status: 'awaiting_store' } })
    .mockResolvedValueOnce({});

  await repository.register(
    subject,
    { store: 'apple', reference: '12345' },
    false,
    'apple',
    intentId,
  );
  const command: unknown = send.mock.calls[8]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const operations = command.input.TransactItems ?? [];
  expect(operations.some(
    (item) => item.Delete?.Key?.sk === 'SUBSCRIPTION#apple#standard',
  )).toBe(true);
  expect(operations.find(
    (item) => item.Put?.Item?.sk === 'SUBSCRIPTION#apple#premium',
  )?.Put?.Item?.purchaseLookup).toBe(purchaseLookup);
  expect(operations.find(
    (item) => item.Put?.Item?.sk === 'SUBSCRIPTION#HEAD#apple',
  )?.Put?.Item?.currentLookup).toBe(purchaseLookup);
  expect(acknowledge).toHaveBeenCalledWith(change);
});

it('Google の旧購入と関連する変更も許可との対応証拠がなければ保留する', async () => {
  const { repository, billing, acknowledge } = setup();
  const old = 'old-token';
  const next = 'new-token';
  const oldLookup = billing.purchaseLookup('google', old);
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intent = {
    pk: `OWNER#device:${subject}`,
    sk: 'PLAN_CHANGE_INTENT#google#head-version',
    store: 'google',
    sourceLookup: oldLookup,
    sourceRecordVersion: 'head-version',
    targetPlan: 'premium',
    idempotencyHash: 'a'.repeat(64),
    intentIdHash,
    status: 'awaiting_store',
    createdAtMs: 1000,
    expiresAtMs: Date.now() + 60_000,
  };
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, plan: 'premium', reference: next, replacesReference: old,
    productId: 'halolang.premium', purchaseDate: 2000,
  });
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#google',
      store: 'google', currentLookup: oldLookup, purchaseDate: 1000, recordVersion: 'head-version',
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard',
      store: 'google', referenceCiphertext: Buffer.from(`enc:${old}`),
      purchaseLookup: oldLookup, purchaseDate: 1000, recordVersion: 'old-version',
      plan: 'standard',
    },
  ] })
    .mockResolvedValueOnce({ Item: {
      intentIdHash,
      intentKeySk: intent.sk,
      store: 'google',
      sourceLookup: oldLookup,
      sourceRecordVersion: 'head-version',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: {
      intentIdHash,
      intentKeySk: intent.sk,
      store: 'google',
      sourceLookup: oldLookup,
      sourceRecordVersion: 'head-version',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: {
      intentIdHash, intentKeySk: intent.sk, store: 'google',
      sourceLookup: oldLookup, sourceRecordVersion: 'head-version', targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({});

  await expect(repository.register(
    subject,
    { store: 'google', reference: next },
    false,
    'google',
    intentId,
  )).rejects.toMatchObject({ statusCode: 503 });
  const command: unknown = send.mock.calls[8]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems?.some((item) => item.Put || item.Delete)).toBe(false);
  expect(command.input.TransactItems?.find((item) =>
    item.Update?.Key?.sk === intent.sk,
  )?.Update?.ExpressionAttributeValues?.[':reason']).toBe('intent_binding_unverified');
  expect(acknowledge).not.toHaveBeenCalled();
});

it('Apple の同一元購入 ID による変更も許可との対応証拠がなければ保留する', async () => {
  const { repository, billing, acknowledge } = setup();
  const change = {
    ...verified,
    plan: 'premium',
    productId: 'halolang.premium',
    purchaseDate: Date.now(),
    nextChange: { status: 'none' },
  } as const;
  const intentId = 'a'.repeat(43);
  const idempotencyHash = 'b'.repeat(64);
  const currentHead = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#HEAD#apple',
    store: 'apple',
    currentLookup: purchaseLookup,
    purchaseDate: verified.purchaseDate,
    recordVersion: 'apple-head',
  };
  const currentPurchase = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
    productId: 'halolang.standard',
    state: 'active',
    purchaseDate: verified.purchaseDate,
    expiresAt: verified.expiresAt,
    recordVersion: 'old-apple-record',
  };
  const intent = {
    pk: `OWNER#device:${subject}`,
    sk: 'PLAN_CHANGE_INTENT#apple#apple-head',
    store: 'apple',
    sourceLookup: purchaseLookup,
    sourceRecordVersion: 'apple-head',
    targetPlan: 'premium',
    idempotencyHash,
    intentIdHash: createHash('sha256').update(intentId).digest('hex'),
    status: 'awaiting_store',
    createdAtMs: change.purchaseDate - 1000,
    expiresAtMs: Date.now() + 60_000,
  };
  vi.mocked(billing.verify).mockResolvedValue(change);
  send.mockReset()
    .mockResolvedValueOnce({ Items: [currentHead, currentPurchase] })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: intent.intentIdHash,
      intentKeySk: intent.sk,
      store: 'apple',
      sourceLookup: purchaseLookup,
      sourceRecordVersion: 'apple-head',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: intent.intentIdHash,
      intentKeySk: intent.sk,
      store: 'apple',
      sourceLookup: purchaseLookup,
      sourceRecordVersion: 'apple-head',
      targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({ Item: {
      intentIdHash: intent.intentIdHash, intentKeySk: intent.sk, store: 'apple',
      sourceLookup: purchaseLookup, sourceRecordVersion: 'apple-head', targetPlan: 'premium',
    } })
    .mockResolvedValueOnce({ Item: intent })
    .mockResolvedValueOnce({});

  await expect(repository.register(
    subject,
    { store: 'apple', reference: '12345' },
    false,
    'apple',
    intentId,
  )).rejects.toMatchObject({ statusCode: 503 });
  const command: unknown = send.mock.calls[8]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const operations = command.input.TransactItems ?? [];
  expect(operations.some((item) => item.Put || item.Delete)).toBe(false);
  expect(operations.find((item) => item.Update?.Key?.sk === intent.sk)
    ?.Update?.ExpressionAttributeValues?.[':reason']).toBe('intent_binding_unverified');
  expect(acknowledge).not.toHaveBeenCalled();
});

it('完了応答を失った変更は同じ intent と購入に限って新 head の照会前に冪等成功する', async () => {
  const { repository, billing, acknowledge } = setup();
  const old = 'old-token';
  const next = 'new-token';
  const intentId = 'd'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const oldLookup = billing.purchaseLookup('google', old);
  const nextLookup = billing.purchaseLookup('google', next);
  const intentKeySk = 'PLAN_CHANGE_INTENT#google#previous-head';
  const locator = {
    intentIdHash,
    intentKeySk,
    store: 'google',
    sourceLookup: oldLookup,
    sourceRecordVersion: 'previous-head',
    targetPlan: 'premium',
  };
  const completedIntent = {
    ...locator,
    pk: `OWNER#device:${subject}`,
    sk: intentKeySk,
    idempotencyHash: 'completed-idempotency',
    status: 'completed',
    completedPurchaseLookup: nextLookup,
    completedPurchaseDate: 2000,
    completedAtMs: Date.now(),
  };
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified,
    plan: 'premium',
    reference: next,
    replacesReference: old,
    productId: 'halolang.premium',
    purchaseDate: 2000,
  });
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`,
      sk: 'SUBSCRIPTION#HEAD#google',
      store: 'google',
      currentLookup: nextLookup,
      purchaseDate: 2000,
      recordVersion: 'new-head',
    }] })
    .mockResolvedValueOnce({ Item: locator })
    .mockResolvedValueOnce({ Item: completedIntent });

  await expect(repository.register(
    subject, { store: 'google', reference: next }, false, 'google', intentId,
  )).resolves.toBeUndefined();
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
  expect(acknowledge).toHaveBeenCalledOnce();
});

it('完了済み intent は異なる購入で再送しても成功せず購入を acknowledge しない', async () => {
  const { repository, billing, acknowledge } = setup();
  const intentId = 'e'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intentKeySk = 'PLAN_CHANGE_INTENT#google#previous-head';
  const locator = {
    intentIdHash,
    intentKeySk,
    store: 'google',
    sourceLookup: billing.purchaseLookup('google', 'old-token'),
    sourceRecordVersion: 'previous-head',
    targetPlan: 'premium',
  };
  const completedIntent = {
    ...locator,
    pk: `OWNER#device:${subject}`,
    sk: intentKeySk,
    status: 'completed',
    completedPurchaseLookup: billing.purchaseLookup('google', 'original-token'),
    completedPurchaseDate: 2000,
    completedAtMs: Date.now(),
  };
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified,
    plan: 'premium',
    reference: 'different-token',
    productId: 'halolang.premium',
    purchaseDate: 2000,
  });
  send.mockReset()
    .mockResolvedValueOnce({ Items: [] })
    .mockResolvedValueOnce({ Item: locator })
    .mockResolvedValueOnce({ Item: completedIntent });

  await expect(repository.register(
    subject, { store: 'google', reference: 'different-token' }, false, 'google', intentId,
  )).rejects.toMatchObject({ statusCode: 409 });
  expect(send).toHaveBeenCalledTimes(3);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('完了済み Google 許可の同一トークンは ack 失敗後も再検証して再試行できる', async () => {
  const { repository, billing, acknowledge } = setup();
  const reference = 'completed-google-token';
  const intentId = 'd'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const lookup = billing.purchaseLookup('google', reference);
  const binding = {
    intentIdHash, intentKeySk: 'PLAN_CHANGE_INTENT#google#previous-head', store: 'google',
    sourceLookup: billing.purchaseLookup('google', 'old-token'),
    sourceRecordVersion: 'previous-head', targetPlan: 'premium',
  };
  const completed = {
    ...binding, status: 'completed', completedPurchaseLookup: lookup,
    completedPurchaseDate: 2000, completedAtMs: 3000,
  };
  const pending = {
    ...verified, plan: 'premium' as const, productId: 'halolang.premium',
    reference, purchaseDate: 2000, acknowledgeProduct: 'halolang.premium',
  };
  vi.mocked(billing.verify).mockResolvedValue(pending);
  acknowledge.mockRejectedValueOnce(new Error('acknowledge unavailable'));
  send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof QueryCommand) return { Items: [] };
    if (!(command instanceof GetCommand)) throw new Error('Unexpected write or sales lookup');
    if (command.input.Key?.sk === `PLAN_CHANGE_INTENT_ID#${intentIdHash}`) return { Item: binding };
    if (command.input.Key?.sk === binding.intentKeySk) return { Item: completed };
    throw new Error('Unexpected lookup');
  });

  const retry = () => repository.register(
    subject, { store: 'google', reference }, false, 'google', intentId,
  );
  await expect(retry()).rejects.toThrow('acknowledge unavailable');
  await expect(retry()).resolves.toBeUndefined();
  expect(billing.verify).toHaveBeenCalledTimes(2);
  expect(billing.verify).toHaveBeenCalledWith(subject, { store: 'google', reference });
  expect(acknowledge).toHaveBeenCalledTimes(2);
  expect(acknowledge).toHaveBeenCalledWith(pending);
  expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
});

it.each([
  { reference: '67890', stored: true, success: true },
  { reference: '11111', stored: true, success: false },
  { reference: '67890', stored: false, success: false },
])('Apple の完了済み変更は元購入 ID が共通でも元の取引を照合する: $reference/$stored', async ({
  reference, stored, success,
}) => {
  const { repository, billing, acknowledge } = setup();
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intentKeySk = 'PLAN_CHANGE_INTENT#apple#old-head';
  const binding = {
    intentIdHash, intentKeySk, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'old-head', targetPlan: 'premium',
  };
  const completed = {
    ...binding, status: 'completed', completedPurchaseLookup: purchaseLookup,
    completedPurchaseDate: 2000, completedAtMs: 3000,
    ...(stored ? { completedRequestLookup: billing.purchaseLookup('apple', '67890') } : {}),
  };
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, plan: 'premium', productId: 'halolang.premium',
    reference: '12345', purchaseDate: 2000,
  });
  send.mockReset().mockResolvedValueOnce({ Items: [] })
    .mockResolvedValueOnce({ Item: binding }).mockResolvedValueOnce({ Item: completed });
  const request = repository.register(subject, { store: 'apple', reference }, false, 'apple', intentId);
  if (success) {
    await expect(request).resolves.toBeUndefined();
    expect(acknowledge).toHaveBeenCalledOnce();
  } else {
    await expect(request).rejects.toMatchObject({ statusCode: stored ? 409 : 503 });
    expect(acknowledge).not.toHaveBeenCalled();
  }
  expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
});

it('旧 Apple 完了許可の取引照合が不能でも、同じ既存購入は許可なしで復元できる', async () => {
  const { repository, billing, acknowledge } = setup();
  const intentId = 'c'.repeat(43);
  const intentIdHash = createHash('sha256').update(intentId).digest('hex');
  const intentKeySk = 'PLAN_CHANGE_INTENT#apple#old-head';
  const binding = {
    intentIdHash, intentKeySk, store: 'apple', sourceLookup: purchaseLookup,
    sourceRecordVersion: 'old-head', targetPlan: 'premium',
  };
  const paid = {
    ...verified, plan: 'premium' as const, productId: 'halolang.premium', purchaseDate: 2000,
  };
  vi.mocked(billing.verify).mockResolvedValue(paid);
  const current = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
    plan: 'premium', purchaseDate: 2000,
  };
  send.mockReset().mockResolvedValueOnce({ Items: [current] })
    .mockResolvedValueOnce({ Item: binding }).mockResolvedValueOnce({ Item: {
      ...binding, status: 'completed', completedPurchaseLookup: purchaseLookup,
      completedPurchaseDate: 2000, completedAtMs: 3000,
    } });
  await expect(repository.register(subject, purchase, false, 'apple', intentId))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(acknowledge).not.toHaveBeenCalled();

  send.mockReset().mockResolvedValueOnce({ Items: [current] }).mockResolvedValueOnce({});
  await expect(repository.register(subject, purchase, false, 'apple')).resolves.toBeUndefined();
  expect(acknowledge).toHaveBeenCalledOnce();
});

it('別端末では完了済み intent を再送しても成功しない', async () => {
  const { repository, acknowledge } = setup();
  send.mockReset()
    .mockResolvedValueOnce({ Items: [] })
    .mockResolvedValueOnce({});

  await expect(repository.register(
    'other-device', { store: 'google', reference: 'new-token' }, false, 'google', 'f'.repeat(43),
  )).rejects.toMatchObject({ statusCode: 409 });
  expect(send).toHaveBeenCalledTimes(2);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('新しいプランへの変更後は別プランの旧トークンを再登録しない', async () => {
  const { repository, billing, acknowledge } = setup();
  const old = 'old-token';
  const next = 'new-token';
  vi.mocked(billing.verify).mockResolvedValue({ ...verified, reference: old, purchaseDate: 1000 });
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#google',
      store: 'google', currentLookup: billing.purchaseLookup('google', next),
      purchaseDate: 2000, recordVersion: 'head-version',
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard', store: 'google',
      referenceCiphertext: Buffer.from(`enc:${old}`),
      purchaseLookup: billing.purchaseLookup('google', old), purchaseDate: 1000,
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#premium', store: 'google',
      referenceCiphertext: Buffer.from(`enc:${next}`),
      purchaseLookup: billing.purchaseLookup('google', next), purchaseDate: 2000,
    },
  ] });

  await expect(repository.register(subject, { store: 'google', reference: old }, true, 'google'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(acknowledge).not.toHaveBeenCalled();
});

it('仮に受付条件が実装された場合、未登録の新旧プランの同時登録を防ぐ', async () => {
  const { repository, billing, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);
  const old = 'old-token';
  const next = 'new-token';
  let releaseOld: (result: VerifiedPurchase) => void = () => { throw new Error('Not initialized'); };
  const delayed = new Promise<VerifiedPurchase>((resolve) => { releaseOld = resolve; });
  const newer = {
    ...verified, plan: 'premium', productId: 'halolang.premium',
    reference: next, replacesReference: old, purchaseDate: 2000,
  } as const;
  vi.mocked(billing.verify).mockImplementation(async (_subject, value) =>
    value.reference === old ? delayed : newer);
  let headCreated = false;
  send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof QueryCommand) return { Items: [] };
    if (!(command instanceof TransactWriteCommand)) throw new Error('Unexpected command');
    const headPut = command.input.TransactItems?.find(
      (item) => item.Put?.Item?.sk === 'SUBSCRIPTION#HEAD#google',
    )?.Put;
    if (!headPut || headPut.ConditionExpression !== 'attribute_not_exists(pk)') {
      throw new Error('Expected conditional head creation');
    }
    if (headCreated) throw Object.assign(new Error('transaction canceled'), { name: 'TransactionCanceledException' });
    headCreated = true;
    return {};
  });

  const olderRequest = repository.register(subject, { store: 'google', reference: old }, true, 'google');
  await vi.waitFor(() => expect(billing.verify).toHaveBeenCalledWith(
    subject, { store: 'google', reference: old },
  ));
  await repository.register(subject, { store: 'google', reference: next }, true, 'google');
  releaseOld({ ...verified, reference: old, purchaseDate: 1000 });
  await expect(olderRequest).rejects.toMatchObject({ name: 'TransactionCanceledException' });
  expect(acknowledge).toHaveBeenCalledOnce();
  expect(acknowledge).toHaveBeenCalledWith(newer);
});

it('権利照会は現在購入だけを再検証し、別プランの古い記録を無視する', async () => {
  const { repository, billing } = setup();
  const old = 'old-token';
  const next = 'new-token';
  const nextLookup = billing.purchaseLookup('google', next);
  const current = {
    ...verified, reference: next, plan: 'standard', purchaseDate: 2000,
  } as const;
  vi.mocked(billing.verify).mockResolvedValue(current);
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#google',
      store: 'google', currentLookup: nextLookup, purchaseDate: 2000, recordVersion: 'v1',
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#premium', store: 'google',
      referenceCiphertext: Buffer.from(`enc:${old}`), purchaseLookup: billing.purchaseLookup('google', old),
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard', store: 'google',
      referenceCiphertext: Buffer.from(`enc:${next}`), purchaseLookup: nextLookup,
      state: current.state, productId: current.productId, purchaseDate: current.purchaseDate,
      expiresAt: current.expiresAt,
    },
  ] });
  await expect(repository.plan(subject, 'google')).resolves.toBe('standard');
  expect(billing.verify).toHaveBeenCalledOnce();
  expect(billing.verify).toHaveBeenCalledWith(subject, { store: 'google', reference: next });
});

it('認証された対象ストアの権利だけを返し、逆ストアの購入を検証しない', async () => {
  const { repository, billing } = setup();
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
      store: 'apple', currentLookup: purchaseLookup, purchaseDate: verified.purchaseDate,
      recordVersion: 'apple-head',
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard', store: 'apple',
      referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
      state: verified.state, productId: verified.productId, purchaseDate: verified.purchaseDate,
      expiresAt: verified.expiresAt,
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#premium', store: 'google',
      referenceCiphertext: Buffer.from('enc:google-token'),
      purchaseLookup: billing.purchaseLookup('google', 'google-token'),
    },
  ] });

  await expect(repository.entitlement(subject, 'apple')).resolves.toEqual({
    store: 'apple',
    plan: 'standard',
    purchaseState: 'active',
    entitled: true,
    expiresAtMs: verified.expiresAt,
    nextChange: { status: 'unknown' },
  });
  expect(billing.verify).toHaveBeenCalledOnce();
  expect(billing.verify).toHaveBeenCalledWith(subject, purchase);
});

it('platform 不明または local では有料権利を返さない', async () => {
  const { repository } = setup();

  await expect(repository.entitlementForPlatform(subject, 'local'))
    .rejects.toMatchObject({ statusCode: 403 });
  await expect(repository.entitlementForPlatform(subject, 'unknown'))
    .rejects.toMatchObject({ statusCode: 503 });
  await expect(repository.plan(subject)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).not.toHaveBeenCalled();
});

it.each([
  { sk: 'SUBSCRIPTION#apple#standard' },
  { sk: 'SUBSCRIPTION#apple#standard', store: 'google' },
])('不正な購入記録を未登録の Free 権利として扱わない', async (item) => {
  const { repository, billing } = setup();
  send.mockReset().mockResolvedValueOnce({ Items: [item] });

  await expect(repository.entitlement(subject, 'apple'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(billing.verify).not.toHaveBeenCalled();
});

it('購入検証結果が不明なら既存記録を期限切れにせず照会を失敗させる', async () => {
  const { repository, billing } = setup();
  vi.mocked(billing.verify).mockResolvedValue(undefined);
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard', store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup, state: 'active',
  }] });

  await expect(repository.entitlement(subject, 'apple'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledOnce();
});

it('未許可のプラン変更をストア検証結果だけで権利へ反映しない', async () => {
  const { repository, billing } = setup();
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified,
    plan: 'premium',
    productId: 'halolang.premium',
  });
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
    state: 'active',
    productId: 'halolang.standard',
    purchaseDate: verified.purchaseDate,
    expiresAt: verified.expiresAt,
  }] });

  await expect(repository.entitlement(subject, 'apple'))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledOnce();
});

it('認証済みストアと購入申告の不一致を保存前に拒否する', async () => {
  const { repository } = setup();

  await expect(repository.register(subject, { store: 'google', reference: 'google-token' }, true, 'apple'))
    .rejects.toMatchObject({ statusCode: 403 });
  expect(send).not.toHaveBeenCalled();
});

it('現在購入の期限切れ記録と管理レコードの削除期限を同じ取引で更新する', async () => {
  const { repository, billing } = setup();
  const expiredAt = Date.now() - 60_000;
  const expired = { ...verified, state: 'expired', entitled: false, expiresAt: expiredAt } as const;
  vi.mocked(billing.verify).mockResolvedValue(expired);
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
      store: 'apple', currentLookup: purchaseLookup, purchaseDate: verified.purchaseDate,
      recordVersion: 'head-version',
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard', store: 'apple',
      referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup, recordVersion: 'purchase-version',
    },
  ] }).mockResolvedValueOnce({});
  await expect(repository.plan(subject, 'apple')).resolves.toBe('free');
  const transaction: unknown = send.mock.calls[1]?.[0];
  if (!(transaction instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const updates = transaction.input.TransactItems?.map((item) => item.Update);
  expect(updates).toHaveLength(2);
  for (const update of updates ?? []) {
    expect(update?.ExpressionAttributeValues?.[':ttlAt'])
      .toBe(Math.floor(expiredAt / 1000) + 365 * 24 * 60 * 60);
  }
  expect(updates?.[1]?.ConditionExpression).toContain('recordVersion = :previousVersion');
});

it('現在購入が再び有効なら購入記録と管理レコードの削除期限を解除する', async () => {
  const { repository } = setup();
  send.mockReset().mockResolvedValueOnce({ Items: [
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#apple',
      store: 'apple', currentLookup: purchaseLookup, purchaseDate: verified.purchaseDate,
      recordVersion: 'head-version', ttlAt: 123,
    },
    {
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard', store: 'apple',
      referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
      recordVersion: 'purchase-version', ttlAt: 123,
    },
  ] }).mockResolvedValueOnce({});
  await expect(repository.plan(subject, 'apple')).resolves.toBe('standard');
  const transaction: unknown = send.mock.calls[1]?.[0];
  if (!(transaction instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const updates = transaction.input.TransactItems?.map((item) => item.Update);
  expect(updates).toHaveLength(2);
  for (const update of updates ?? []) expect(update?.UpdateExpression).toContain('REMOVE ttlAt');
});

it('管理レコードに対応する購入記録がなければ Free と判断しない', async () => {
  const { repository, billing } = setup();
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#HEAD#google',
    store: 'google', currentLookup: billing.purchaseLookup('google', 'new-token'),
    purchaseDate: 2000, recordVersion: 'head-version',
  }] });
  await expect(repository.plan(subject, 'google')).rejects.toMatchObject({ statusCode: 503 });
  expect(billing.verify).not.toHaveBeenCalled();
});

it('仮に受付条件が実装された場合、販売停止による条件競合で acknowledge しない', async () => {
  const stopped = Object.assign(new Error('transaction canceled'), { name: 'TransactionCanceledException' });
  send.mockReset().mockResolvedValueOnce({ Items: [] }).mockRejectedValueOnce(stopped);
  const { repository, acknowledge } = setup();
  assumeSalesAcceptanceForRegression(repository);

  await expect(repository.register(subject, purchase, true, 'apple')).rejects.toThrow('transaction canceled');
  expect(acknowledge).not.toHaveBeenCalled();
});

it('Apple の更新取引 ID は検証済み元取引 ID で照合・暗号化する', async () => {
  send.mockReset()
    .mockResolvedValueOnce({
      Items: [{
        pk: `OWNER#device:${subject}`,
        sk: 'SUBSCRIPTION#apple#standard',
        store: 'apple',
        referenceCiphertext: Buffer.from('enc:12345'),
        purchaseLookup,
      }],
    })
    .mockResolvedValueOnce({});
  const { repository, cipher } = setup();

  await repository.register(subject, { store: 'apple', reference: '67890' }, false, 'apple');

  expect(cipher.encrypt).toHaveBeenCalledWith('12345');
  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  expect(command.input.TransactItems?.find((item) => item.Put)?.Put?.Item?.referenceCiphertext)
    .toEqual(Buffer.from('enc:12345'));
});

it('既存の平文購入参照は権利照会時に暗号化して平文属性を除去する', async () => {
  const legacyItem = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    reference: purchase.reference,
  };
  send.mockReset()
    .mockResolvedValueOnce({ Items: [legacyItem] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});
  const { repository, billing, cipher } = setup();

  await expect(repository.plan(subject, 'apple')).resolves.toBe('standard');

  expect(cipher.encrypt).toHaveBeenCalledWith(purchase.reference);
  expect(billing.verify).toHaveBeenCalledWith(subject, purchase);
  const migration: unknown = send.mock.calls[1]?.[0];
  if (!(migration instanceof UpdateCommand)) throw new Error('Expected legacy migration');
  expect(migration.input.UpdateExpression).toContain('REMOVE #reference');
  expect(migration.input.ConditionExpression).toContain('#reference = :reference');
  expect(migration.input.ExpressionAttributeValues?.[':reference']).toBe(purchase.reference);
});

it('購入移行の棚卸しは全ページを確認し書き換えない', async () => {
  const key = { pk: 'cursor', sk: 'cursor' };
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
      store: 'apple', reference: purchase.reference,
    }], LastEvaluatedKey: key })
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
      store: 'apple', referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
    }] });
  const { repository, cipher } = setup();
  await expect(repository.migratePurchaseLookups(false)).resolves.toEqual({
    scanned: 2, needsMigration: 1, migrated: 0,
  });
  const second: unknown = send.mock.calls[1]?.[0];
  if (!(second instanceof ScanCommand)) throw new Error('Expected scan');
  expect(second.input.ExclusiveStartKey).toEqual(key);
  expect(second.input.FilterExpression).toContain('NOT begins_with(sk, :head)');
  expect(second.input.ExpressionAttributeValues?.[':head']).toBe('SUBSCRIPTION#HEAD#');
  expect(cipher.encrypt).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(2);
});

it('移行では平文と検索キーのない暗号文を条件付き更新する', async () => {
  const items = [migrationProof,
    { pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
      store: 'apple', reference: purchase.reference },
    { pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
      store: 'apple', referenceCiphertext: Buffer.from('enc:12345') },
  ];
  send.mockReset().mockResolvedValueOnce({ Items: items })
    .mockResolvedValueOnce({ Items: items }).mockResolvedValueOnce({}).mockResolvedValueOnce({});
  const { repository } = setup();
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).resolves.toEqual({
    scanned: 3, needsMigration: 2, migrated: 2,
  });
  const first: unknown = send.mock.calls[2]?.[0];
  const second: unknown = send.mock.calls[3]?.[0];
  if (!(first instanceof TransactWriteCommand) || !(second instanceof TransactWriteCommand)) {
    throw new Error('Expected audited transactions');
  }
  expect(first.input.TransactItems?.[0]?.Update?.ConditionExpression).toContain('#reference = :reference');
  expect(second.input.TransactItems?.[0]?.Update?.ConditionExpression).toContain('referenceCiphertext = :ciphertext');
  expect(second.input.TransactItems?.[0]?.Update?.ConditionExpression).toContain('attribute_not_exists(#reference)');
  for (const command of [first, second]) {
    const proof = command.input.TransactItems?.[2]?.ConditionCheck;
    expect(proof?.Key).toEqual({ pk: migrationProof.pk, sk: migrationProof.sk });
    expect(proof?.ConditionExpression).toContain('referenceCiphertext = :ciphertext');
    expect(proof?.ConditionExpression).toContain('#store = :store');
    expect(proof?.ConditionExpression).toContain('purchaseLookup = :lookup');
    expect(proof?.ExpressionAttributeValues?.[':store']).toBe('apple');
    expect(proof?.ExpressionAttributeValues?.[':lookup']).toBe(purchaseLookup);
    const audit = command.input.TransactItems?.[1]?.Put?.Item;
    expect(audit).toMatchObject({
      pk: 'AUDIT#purchase-migration', runId: migrationAudit.runId, store: 'apple',
    });
    expect(JSON.stringify(audit)).not.toContain(subject);
    expect(JSON.stringify(audit)).not.toContain(`"${purchase.reference}"`);
  }
});

it('不正な購入記録があれば棚卸しでも失敗として止める', async () => {
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', reference: purchase.reference, referenceCiphertext: Buffer.from('enc:12345'),
  }] });
  const { repository } = setup();
  await expect(repository.migratePurchaseLookups(false)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
});

it('暗号文と既存検索キーの不一致は棚卸しでも検知し、変更しない', async () => {
  const { repository } = setup();
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup: 'different',
  }] });
  await expect(repository.migratePurchaseLookups(false)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  { reference: purchase.reference },
  { referenceCiphertext: Buffer.from('enc:12345') },
])('別秘密鍵で作った既存検索キーは棚卸し・移行とも停止する', async (referenceData) => {
  const { repository } = setup();
  const oldLookup = new StoreBilling('another-binding-secret'.repeat(2))
    .purchaseLookup('apple', purchase.reference);
  expect(oldLookup).not.toBe(purchaseLookup);
  const record = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', ...referenceData, purchaseLookup: oldLookup,
  };
  for (const apply of [false, true]) {
    send.mockReset().mockResolvedValueOnce({ Items: [record] });
    await expect(repository.migratePurchaseLookups(apply, apply ? migrationAudit : undefined))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledTimes(1);
  }
});

it('復号不能やストアとキーの不一致は棚卸しでも成功させない', async () => {
  const { repository, cipher } = setup();
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', referenceCiphertext: Buffer.from('broken'),
  }] });
  vi.mocked(cipher.decrypt).mockRejectedValueOnce(new Error('復号失敗'));
  await expect(repository.migratePurchaseLookups(false)).rejects.toThrow('復号失敗');
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard',
    store: 'apple', reference: purchase.reference,
  }] });
  await expect(repository.migratePurchaseLookups(false)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
});

it('監査指定がないか期限切れなら読み取りや移行を始めない', async () => {
  const { repository } = setup();
  send.mockReset();
  await expect(repository.migratePurchaseLookups(true)).rejects.toMatchObject({ statusCode: 503 });
  await expect(repository.migratePurchaseLookups(true, {
    ...migrationAudit, retainUntilMs: Date.now() - 1,
  })).rejects.toMatchObject({ statusCode: 503 });
  expect(send).not.toHaveBeenCalled();
});

it('検索キーの検証証拠がなければ適用を拒否する', async () => {
  const { repository } = setup();
  for (const items of [
    [],
    [{ pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
      store: 'apple', reference: purchase.reference }],
    [migrationProof, { pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard',
      store: 'google', reference: 'google-token' }],
  ]) {
    send.mockReset().mockResolvedValueOnce({ Items: items });
    await expect(repository.migratePurchaseLookups(true, migrationAudit))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(send).toHaveBeenCalledTimes(1);
  }
});

it('全ページの棚卸しと同一ストアの照合が完了してから条件付き更新する', async () => {
  const { repository } = setup();
  const target = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', reference: purchase.reference,
  };
  const cursor = { pk: 'cursor', sk: 'cursor' };
  send.mockReset()
    .mockResolvedValueOnce({ Items: [target], LastEvaluatedKey: cursor })
    .mockResolvedValueOnce({ Items: [migrationProof] })
    .mockResolvedValueOnce({ Items: [target], LastEvaluatedKey: cursor })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [migrationProof] });
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).resolves.toEqual({
    scanned: 2, needsMigration: 1, migrated: 1,
  });
  expect(send.mock.calls[0]?.[0]).toBeInstanceOf(ScanCommand);
  expect(send.mock.calls[1]?.[0]).toBeInstanceOf(ScanCommand);
  expect(send.mock.calls[2]?.[0]).toBeInstanceOf(ScanCommand);
  const transaction: unknown = send.mock.calls[3]?.[0];
  if (!(transaction instanceof TransactWriteCommand)) throw new Error('Expected audited transaction');
  expect(transaction.input.TransactItems?.[2]?.ConditionCheck?.Key)
    .toEqual({ pk: migrationProof.pk, sk: migrationProof.sk });
});

it('後続ページに不整合があれば検証済み前ページも更新しない', async () => {
  const { repository } = setup();
  const target = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', reference: purchase.reference,
  };
  send.mockReset()
    .mockResolvedValueOnce({ Items: [migrationProof, target], LastEvaluatedKey: { pk: 'p', sk: 's' } })
    .mockResolvedValueOnce({ Items: [{ ...migrationProof, purchaseLookup: 'different' }] });
  await expect(repository.migratePurchaseLookups(true, migrationAudit))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.every(([command]) => command instanceof ScanCommand)).toBe(true);
});

it('棚卸し中の読み取りエラーは更新前に停止する', async () => {
  const { repository } = setup();
  const failure = new Error('scan failed');
  send.mockReset()
    .mockResolvedValueOnce({ Items: [migrationProof], LastEvaluatedKey: { pk: 'p', sk: 's' } })
    .mockRejectedValueOnce(failure);
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).rejects.toBe(failure);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.every(([command]) => command instanceof ScanCommand)).toBe(true);
});

it('証拠レコードの競合で条件付きトランザクションが失敗したら更新を完了扱いしない', async () => {
  const { repository } = setup();
  const target = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', reference: purchase.reference,
  };
  const conflict = Object.assign(new Error('proof changed'), { name: 'TransactionCanceledException' });
  send.mockReset().mockResolvedValueOnce({ Items: [migrationProof, target] })
    .mockResolvedValueOnce({ Items: [migrationProof, target] }).mockRejectedValueOnce(conflict);
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).rejects.toBe(conflict);
  const transaction: unknown = send.mock.calls[2]?.[0];
  if (!(transaction instanceof TransactWriteCommand)) throw new Error('Expected audited transaction');
  const proof = transaction.input.TransactItems?.[2]?.ConditionCheck;
  expect(proof?.ExpressionAttributeValues?.[':lookup']).toBe(purchaseLookup);
  expect(proof?.ExpressionAttributeValues?.[':ciphertext']).toEqual(migrationProof.referenceCiphertext);
  expect(send).toHaveBeenCalledTimes(3);
});

it('二度目の走査中に証拠のないストアが現れたらそれ以降を更新しない', async () => {
  const { repository } = setup();
  const target = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', reference: purchase.reference,
  };
  const lateTarget = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#premium',
    store: 'google', reference: 'google-token',
  };
  send.mockReset().mockResolvedValueOnce({ Items: [migrationProof, target] })
    .mockResolvedValueOnce({ Items: [migrationProof, target, lateTarget] })
    .mockResolvedValueOnce({});
  await expect(repository.migratePurchaseLookups(true, migrationAudit))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2]?.[0]).toBeInstanceOf(TransactWriteCommand);
});

it('証拠自身の検索キーが棚卸し後に失われたら新しいキーを書かない', async () => {
  const { repository } = setup();
  const anchor = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', reference: purchase.reference, purchaseLookup,
  };
  send.mockReset().mockResolvedValueOnce({ Items: [anchor] })
    .mockResolvedValueOnce({ Items: [{ ...anchor, purchaseLookup: undefined }] });
  await expect(repository.migratePurchaseLookups(true, migrationAudit))
    .rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(2);
});

it('証拠自身の移行後に強整合な再検証が失敗したら後続を更新しない', async () => {
  const { repository } = setup();
  const anchor = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', reference: purchase.reference, purchaseLookup,
  };
  const target = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', reference: '67890',
  };
  send.mockReset().mockResolvedValueOnce({ Items: [anchor, target] })
    .mockResolvedValueOnce({ Items: [anchor, target] })
    .mockResolvedValueOnce({}).mockResolvedValueOnce({});
  await expect(repository.migratePurchaseLookups(true, migrationAudit))
    .rejects.toMatchObject({ statusCode: 503 });
  const transaction: unknown = send.mock.calls[2]?.[0];
  if (!(transaction instanceof TransactWriteCommand)) throw new Error('Expected audited transaction');
  expect(transaction.input.TransactItems).toHaveLength(2);
  const read: unknown = send.mock.calls[3]?.[0];
  if (!(read instanceof GetCommand)) throw new Error('Expected consistent read');
  expect(read.input.ConsistentRead).toBe(true);
  expect(send).toHaveBeenCalledTimes(4);
});

it('途中失敗後は完了済み記録を再変更せず、残りだけを監査と原子的に移行する', async () => {
  const { repository } = setup();
  const first = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', reference: purchase.reference,
  };
  const second = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
    store: 'apple', reference: '67890',
  };
  const failure = Object.assign(new Error('transaction failed'), { name: 'TransactionCanceledException' });
  send.mockReset().mockResolvedValueOnce({ Items: [migrationProof, first, second] })
    .mockResolvedValueOnce({ Items: [migrationProof, first, second] })
    .mockResolvedValueOnce({}).mockRejectedValueOnce(failure);
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).rejects.toBe(failure);
  const firstTx: unknown = send.mock.calls[2]?.[0];
  if (!(firstTx instanceof TransactWriteCommand)) throw new Error('Expected audited transaction');
  expect(firstTx.input.TransactItems).toHaveLength(3);
  const write = firstTx.input.TransactItems?.[0]?.Update;
  expect(write?.UpdateExpression).not.toMatch(/state|expiresAt|recordVersion|ttlAt/);
  const migratedFirst = {
    ...first, reference: undefined, referenceCiphertext: Buffer.from('enc:12345'), purchaseLookup,
  };
  send.mockReset().mockResolvedValueOnce({ Items: [migrationProof, migratedFirst, second] })
    .mockResolvedValueOnce({ Items: [migrationProof, migratedFirst, second] }).mockResolvedValueOnce({});
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).resolves.toEqual({
    scanned: 3, needsMigration: 1, migrated: 1,
  });
  expect(send).toHaveBeenCalledTimes(3);
  const remaining: unknown = send.mock.calls[2]?.[0];
  if (!(remaining instanceof TransactWriteCommand)) throw new Error('Expected audited transaction');
  expect(remaining.input.TransactItems?.[0]?.Update?.Key?.sk).toBe(second.sk);
});

it('移行中の競合は成功扱いせず後続の購入を更新しない', async () => {
  const conflict = Object.assign(new Error('conflict'), { name: 'ConditionalCheckFailedException' });
  const items = [migrationProof,
    { pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
      store: 'apple', reference: purchase.reference },
    { pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#premium',
      store: 'apple', referenceCiphertext: Buffer.from('enc:12345') },
  ];
  send.mockReset().mockResolvedValueOnce({ Items: items })
    .mockResolvedValueOnce({ Items: items }).mockRejectedValueOnce(conflict);
  const { repository } = setup();
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).rejects.toBe(conflict);
  expect(send).toHaveBeenCalledTimes(3);
});

it('既存検索キーが平文参照と異なる場合は上書きしない', async () => {
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', reference: purchase.reference, purchaseLookup: 'different',
  }] });
  const { repository } = setup();
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);
});

it('一致する既存検索キーを持つ平文参照は検索キーの競合を検出して移行する', async () => {
  const item = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', reference: purchase.reference, purchaseLookup,
  };
  send.mockReset().mockResolvedValueOnce({ Items: [item] })
    .mockResolvedValueOnce({ Items: [item] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: {
      ...item, reference: undefined, referenceCiphertext: Buffer.from('enc:12345'),
    } });
  const { repository } = setup();
  await expect(repository.migratePurchaseLookups(true, migrationAudit)).resolves.toMatchObject({ migrated: 1 });
  const update: unknown = send.mock.calls[2]?.[0];
  if (!(update instanceof TransactWriteCommand)) throw new Error('Expected audited transaction');
  expect(update.input.TransactItems?.[0]?.Update?.ConditionExpression).toContain('purchaseLookup = :previousLookup');
  expect(update.input.TransactItems?.[0]?.Update?.ExpressionAttributeValues?.[':previousLookup']).toBe(purchaseLookup);
  expect(update.input.TransactItems).toHaveLength(2);
  const read: unknown = send.mock.calls[3]?.[0];
  if (!(read instanceof GetCommand)) throw new Error('Expected consistent read');
  expect(read.input.ConsistentRead).toBe(true);
});

it('検索キーのない暗号化済み購入は照会時に検索キーを追加する', async () => {
  send.mockReset()
    .mockResolvedValueOnce({ Items: [{
      pk: `OWNER#device:${subject}`,
      sk: 'SUBSCRIPTION#apple#standard',
      store: 'apple',
      referenceCiphertext: Buffer.from('enc:12345'),
      state: verified.state,
      productId: verified.productId,
      purchaseDate: verified.purchaseDate,
      expiresAt: verified.expiresAt,
    }] })
    .mockResolvedValueOnce({});
  const { repository } = setup();

  await expect(repository.plan(subject, 'apple')).resolves.toBe('standard');
  const migration: unknown = send.mock.calls[1]?.[0];
  if (!(migration instanceof UpdateCommand)) throw new Error('Expected index migration');
  expect(migration.input.ExpressionAttributeValues?.[':lookup']).toBe(purchaseLookup);
  expect(migration.input.ConditionExpression).toContain('referenceCiphertext');
});

it('期限切れ購入の権利を拒否し、失効時刻から1年後の削除期限を設定する', async () => {
  const expiredAt = Date.now() - 60_000;
  const expired = { ...verified, state: 'expired', entitled: false, expiresAt: expiredAt } as const;
  send.mockReset()
    .mockResolvedValueOnce({
      Items: [{
        pk: `OWNER#device:${subject}`,
        sk: 'SUBSCRIPTION#apple#standard',
        store: 'apple',
        referenceCiphertext: Buffer.from('enc:12345'),
        purchaseLookup,
        state: 'active',
        productId: verified.productId,
        purchaseDate: verified.purchaseDate,
        expiresAt: verified.expiresAt,
      }],
    })
    .mockResolvedValueOnce({});
  const { repository, billing } = setup();
  vi.mocked(billing.verify).mockResolvedValue(expired);

  await expect(repository.plan(subject, 'apple')).resolves.toBe('free');

  const command: unknown = send.mock.calls[1]?.[0];
  if (!(command instanceof UpdateCommand)) throw new Error('Expected expiration update');
  expect(command.input.ExpressionAttributeValues).toMatchObject({
    ':state': 'expired',
    ':ttlAt': Math.floor(expiredAt / 1000) + 365 * 24 * 60 * 60,
  });
});

it('権利更新は読取時のバージョンを条件とし、競合したら上書きしない', async () => {
  const conflict = Object.assign(new Error('conditional failure'), { name: 'ConditionalCheckFailedException' });
  send.mockReset().mockResolvedValueOnce({ Items: [{
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    recordVersion: 'original-version',
  }] }).mockRejectedValueOnce(conflict);
  const { repository } = setup();

  await expect(repository.plan(subject, 'apple')).rejects.toThrow('conditional failure');
  const update: unknown = send.mock.calls[1]?.[0];
  if (!(update instanceof UpdateCommand)) throw new Error('Expected conditional update');
  expect(update.input.ConditionExpression).toContain('recordVersion = :previousVersion');
  expect(update.input.ExpressionAttributeValues?.[':previousVersion']).toBe('original-version');
});

it.each([undefined, {}])('署名検証済みストア通知は登録済み購入を再検証して更新し、通知 ID で冪等化する (%s)', async (lastKey) => {
  const item = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
  };
  send.mockReset()
    .mockResolvedValueOnce({}) // notification marker lookup
    .mockResolvedValueOnce({}) // acquire notification lease
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }], LastEvaluatedKey: lastKey }) // HMAC lookup GSI
    .mockResolvedValueOnce({ Item: item }) // purchase record lookup
    .mockResolvedValueOnce({}) // legacy purchase has no head
    .mockResolvedValueOnce({}) // entitlement refresh
    .mockResolvedValueOnce({}) // mark notification completed
    .mockResolvedValueOnce({ Item: { status: 'done' } });
  const { repository, billing } = setup();

  await repository.applyNotification({ store: 'apple', id: 'notice-1', reference: '12345' });
  await repository.applyNotification({ store: 'apple', id: 'notice-1', reference: '12345' });

  expect(billing.verify).toHaveBeenCalledOnce();
  const lookup = send.mock.calls[2]?.[0];
  if (!(lookup instanceof QueryCommand)) throw new Error('Expected HMAC purchase lookup');
  expect(lookup.input.IndexName).toBe('PurchaseLookupIndex');
  expect(lookup.input.ExpressionAttributeValues?.[':lookup']).not.toBe('12345');
  const update = send.mock.calls[5]?.[0];
  if (!(update instanceof UpdateCommand)) throw new Error('Expected entitlement refresh');
  expect(update.input.ExpressionAttributeValues).toMatchObject({
    ':state': 'active',
    ':productId': 'halolang.standard',
  });
  const completion = send.mock.calls[6]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ConditionExpression).toContain('leaseOwner = :owner');
  expect(send).toHaveBeenCalledTimes(8);
  expect(send.mock.calls.some(([command]) =>
    command instanceof GetCommand && command.input.Key?.pk === 'FEATURE_SWITCH',
  )).toBe(false);
});

it('返金取消の通知は再検証した revoked を記録し、取消時刻から削除期限を設定して ack しない', async () => {
  const revokedAt = Date.now() - 30_000;
  const item = {
    pk: `OWNER#device:${subject}`,
    sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple',
    referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup,
    plan: 'standard',
    state: 'active',
    recordVersion: 'record-v1',
  };
  send.mockReset()
    .mockResolvedValueOnce({}) // notification marker lookup
    .mockResolvedValueOnce({}) // acquire notification lease
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] }) // HMAC lookup GSI
    .mockResolvedValueOnce({ Item: item }) // purchase record lookup
    .mockResolvedValueOnce({}) // legacy purchase has no head
    .mockResolvedValueOnce({}) // entitlement refresh
    .mockResolvedValueOnce({}); // mark notification completed
  const { repository, billing, acknowledge } = setup();
  vi.mocked(billing.verify).mockResolvedValue({
    ...verified, state: 'revoked', entitled: false, revokedAt,
  });

  await repository.applyNotification({ store: 'apple', id: 'notice-refund', reference: '12345' });

  expect(acknowledge).not.toHaveBeenCalled();
  const update: unknown = send.mock.calls[5]?.[0];
  if (!(update instanceof UpdateCommand)) throw new Error('Expected revocation refresh');
  expect(update.input.ConditionExpression).toContain('recordVersion = :previousVersion');
  expect(update.input.ExpressionAttributeValues).toMatchObject({
    ':state': 'revoked',
    ':previousVersion': 'record-v1',
    ':ttlAt': Math.floor(revokedAt / 1000) + 365 * 24 * 60 * 60,
  });
  const completion: unknown = send.mock.calls[6]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ExpressionAttributeValues?.[':done']).toBe('done');
  expect(send).toHaveBeenCalledTimes(7);
});

it('登録済み Google 購入の通知は再検証し、ack 失敗時は完了せず再試行する', async () => {
  const { repository, billing, acknowledge } = setup();
  const reference = 'registered-google-token';
  const lookup = billing.purchaseLookup('google', reference);
  const item = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#premium',
    store: 'google', referenceCiphertext: Buffer.from(`enc:${reference}`),
    purchaseLookup: lookup, plan: 'premium', recordVersion: 'record-v1',
  };
  const head = {
    store: 'google', currentLookup: lookup, purchaseDate: 2000, recordVersion: 'head-v1',
  };
  const pending = {
    ...verified, plan: 'premium' as const, productId: 'halolang.premium',
    reference, purchaseDate: 2000, acknowledgeProduct: 'halolang.premium',
  };
  vi.mocked(billing.verify).mockResolvedValue(pending);
  acknowledge.mockRejectedValueOnce(new Error('acknowledge unavailable'));
  send.mockReset()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] })
    .mockResolvedValueOnce({ Item: item })
    .mockResolvedValueOnce({ Item: head })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { status: 'processing', leaseUntil: 1 } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] })
    .mockResolvedValueOnce({ Item: item })
    .mockResolvedValueOnce({ Item: head })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});

  const notification = { store: 'google', id: 'notice-google-ack', reference } as const;
  await expect(repository.applyNotification(notification)).rejects.toThrow('acknowledge unavailable');
  expect(send).toHaveBeenCalledTimes(6);
  expect(send.mock.calls[5]?.[0]).toBeInstanceOf(TransactWriteCommand);
  await expect(repository.applyNotification(notification)).resolves.toBeUndefined();
  expect(billing.verify).toHaveBeenCalledTimes(2);
  expect(billing.verify).toHaveBeenCalledWith(subject, { store: 'google', reference });
  expect(acknowledge).toHaveBeenCalledTimes(2);
  expect(acknowledge).toHaveBeenCalledWith(pending);
  const completion: unknown = send.mock.calls[12]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ExpressionAttributeValues?.[':done']).toBe('done');
  expect(completion.input.ConditionExpression).toContain('leaseOwner = :owner');
});

it('置換済み購入への通知は現在の権利を更新せず完了する', async () => {
  const { repository, billing, acknowledge } = setup();
  const item = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#google#standard',
    store: 'google', referenceCiphertext: Buffer.from('enc:old-token'),
    purchaseLookup: billing.purchaseLookup('google', 'old-token'),
  };
  send.mockReset()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] })
    .mockResolvedValueOnce({ Item: item })
    .mockResolvedValueOnce({ Item: {
      store: 'google', currentLookup: billing.purchaseLookup('google', 'new-token'),
      purchaseDate: 2000, recordVersion: 'head-version',
    } })
    .mockResolvedValueOnce({});

  await repository.applyNotification({ store: 'google', id: 'notice-old', reference: 'old-token' });
  expect(billing.verify).not.toHaveBeenCalled();
  expect(acknowledge).not.toHaveBeenCalled();
  const completion: unknown = send.mock.calls[5]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ExpressionAttributeValues?.[':done']).toBe('done');
});

it('通知時に購入インデックスが未反映なら完了記録を残さず再送を要求する', async () => {
  send.mockReset().mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({ Items: [] });
  const { repository } = setup();

  await expect(repository.applyNotification({
    store: 'apple', id: 'notice-early', reference: '12345',
  })).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(3);
});

it('通知の購入検索でカーソルが循環した場合は完了せず、再送時に全ページを再検証する', async () => {
  const { repository, billing } = setup();
  const first = { pk: 'owner-1', sk: 'subscription-1', purchaseLookup };
  const second = { pk: 'owner-2', sk: 'subscription-2', purchaseLookup };
  const item = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup, plan: 'standard',
  };
  send.mockReset()
    .mockResolvedValueOnce({}).mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: first })
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: second })
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: { ...first } })
    .mockResolvedValueOnce({ Item: { status: 'processing', leaseUntil: 1 } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: first })
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] })
    .mockResolvedValueOnce({ Item: item }).mockResolvedValueOnce({})
    .mockResolvedValueOnce({}).mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { status: 'done' } });

  const notification = { store: 'apple', id: 'notice-cursor', reference: '12345' } as const;
  await expect(repository.applyNotification(notification)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(5);
  expect(billing.verify).not.toHaveBeenCalled();
  await expect(repository.applyNotification(notification)).resolves.toBeUndefined();
  await expect(repository.applyNotification(notification)).resolves.toBeUndefined();
  expect(billing.verify).toHaveBeenCalledOnce();
  const next: unknown = send.mock.calls[8]?.[0];
  if (!(next instanceof QueryCommand)) throw new Error('Expected paginated query');
  expect(next.input.ExclusiveStartKey).toEqual(first);
  const completion: unknown = send.mock.calls[12]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ExpressionAttributeValues?.[':done']).toBe('done');
});

it('購入を検証済みでも後続ページの停滞を通知完了としない', async () => {
  const { repository, billing } = setup();
  const cursor = { pk: 'owner', sk: 'subscription', purchaseLookup };
  const item = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup, plan: 'standard',
  };
  send.mockReset().mockResolvedValueOnce({}).mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }], LastEvaluatedKey: cursor })
    .mockResolvedValueOnce({ Item: item }).mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor });
  await expect(repository.applyNotification({
    store: 'apple', id: 'notice-after-match', reference: '12345',
  })).rejects.toMatchObject({ statusCode: 503 });
  expect(billing.verify).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(7);
});

it.each([
  null,
  { pk: 'owner', sk: 'subscription' },
  { pk: 'owner', sk: 'subscription', purchaseLookup: 'different' },
])('通知の購入検索で不正なカーソルは完了せず拒否する', async (cursor) => {
  const { repository, billing } = setup();
  send.mockReset().mockResolvedValueOnce({}).mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor });
  await expect(repository.applyNotification({
    store: 'apple', id: 'notice-invalid-cursor', reference: '12345',
  })).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(3);
  expect(billing.verify).not.toHaveBeenCalled();
});

it('未登録通知は保留し、登録とインデックス反映後の再送で権利を検証する', async () => {
  const { repository, billing, acknowledge } = setup();
  const registered = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup, plan: 'standard',
  };
  send.mockReset()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [] })
    .mockResolvedValueOnce({ Item: { status: 'processing', leaseUntil: 1 } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: registered.pk, sk: registered.sk }] })
    .mockResolvedValueOnce({ Item: registered })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});
  const notification = { store: 'apple', id: 'notice-before-registration', reference: '12345' } as const;
  await expect(repository.applyNotification(notification)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(3);
  expect(billing.verify).not.toHaveBeenCalled();
  expect(acknowledge).not.toHaveBeenCalled();
  await expect(repository.applyNotification(notification)).resolves.toBeUndefined();
  expect(billing.verify).toHaveBeenCalledOnce();
  const completion: unknown = send.mock.calls[9]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ExpressionAttributeValues?.[':done']).toBe('done');
  expect(completion.input.ConditionExpression).toContain('leaseOwner = :owner');
});

it('通知の検証不能は完了にせず、リース期限後の再送で再検証する', async () => {
  const { repository, billing, acknowledge } = setup();
  vi.mocked(billing.verify).mockResolvedValueOnce(undefined).mockResolvedValueOnce(verified);
  const item = {
    pk: `OWNER#device:${subject}`, sk: 'SUBSCRIPTION#apple#standard',
    store: 'apple', referenceCiphertext: Buffer.from('enc:12345'),
    purchaseLookup, plan: 'standard',
  };
  send.mockReset()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] })
    .mockResolvedValueOnce({ Item: item })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: { status: 'processing', leaseUntil: 1 } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [{ pk: item.pk, sk: item.sk }] })
    .mockResolvedValueOnce({ Item: item })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});

  const notification = { store: 'apple', id: 'notice-retry', reference: '12345' } as const;
  await expect(repository.applyNotification(notification)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(5);
  expect(acknowledge).not.toHaveBeenCalled();
  await expect(repository.applyNotification(notification)).resolves.toBeUndefined();
  const lease: unknown = send.mock.calls[6]?.[0];
  if (!(lease instanceof UpdateCommand)) throw new Error('Expected notification lease');
  expect(lease.input.ConditionExpression).toContain('leaseUntil < :now');
  const completion: unknown = send.mock.calls[11]?.[0];
  if (!(completion instanceof UpdateCommand)) throw new Error('Expected notification completion');
  expect(completion.input.ExpressionAttributeValues?.[':done']).toBe('done');
  expect(billing.verify).toHaveBeenCalledTimes(2);
});

it('処理中の同一通知は再送を求め、処理の同時実行を防ぐ', async () => {
  const conflict = Object.assign(new Error('lease taken'), { name: 'ConditionalCheckFailedException' });
  send.mockReset()
    .mockResolvedValueOnce({ Item: { status: 'processing' } })
    .mockRejectedValueOnce(conflict);
  const { repository, billing } = setup();

  await expect(repository.applyNotification({
    store: 'apple', id: 'notice-1', reference: '12345',
  })).rejects.toMatchObject({ statusCode: 503 });
  expect(billing.verify).not.toHaveBeenCalled();
  const lock = send.mock.calls[1]?.[0];
  if (!(lock instanceof UpdateCommand)) throw new Error('Expected notification lease');
  expect(lock.input.ConditionExpression).toContain('leaseUntil < :now');
});
