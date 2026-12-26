import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { errors } from '../domain/api-error.js';
import { isUuid } from '../domain/chat-request.js';
import { isDeviceId } from '../security/device-token.js';
import {
  type Plan,
  type PaidPlan,
  type NextPlanChange,
  type PurchaseReference,
  type Store,
  type VerifiedPurchase,
  type VerifiedStoreNotification,
  StoreBilling,
  paidPlans,
  stores,
  storeForPlatform,
  validPurchaseReference,
} from '../integrations/store-billing.js';
import type {
  PlanChangeIntentCipher,
  PurchaseReferenceCipher,
} from '../integrations/purchase-reference-cipher.js';
import { guardKey } from './user-operations-repository.js';

const RETENTION_SECONDS = 365 * 24 * 60 * 60;
const NOTIFICATION_RETENTION_SECONDS = 90 * 24 * 60 * 60;
const NOTIFICATION_LEASE_SECONDS = 180;
const HEAD_PREFIX = 'SUBSCRIPTION#HEAD#';
const PLAN_CHANGE_INTENT_ID_PREFIX = 'PLAN_CHANGE_INTENT_ID#';

function transactionCancellationCode(error: unknown, index: number): string | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') {
    return undefined;
  }
  const reasons = (error as Error & { CancellationReasons?: unknown }).CancellationReasons;
  if (!Array.isArray(reasons)) return undefined;
  const reason = reasons[index];
  if (!reason || typeof reason !== 'object' ||
      !('Code' in reason) || typeof reason.Code !== 'string') return undefined;
  return reason.Code;
}

export type PurchaseEntitlement = {
  readonly store: Store;
  readonly plan: Plan;
  readonly purchaseState: 'none' | 'pending' | VerifiedPurchase['state'];
  readonly entitled: boolean;
  readonly expiresAtMs: number | null;
  readonly nextChange: NextPlanChange;
};
export type PlanChangeIntent = {
  readonly intentId: string;
  readonly status: 'issued' | 'awaiting_store' | 'completed' | 'reconcile_required';
  readonly expiresAtMs: number;
};

export type PurchaseMigrationAudit = {
  readonly runId: string;
  readonly retainUntilMs: number;
};

type PurchaseMigrationProof = {
  readonly pk: string;
  readonly sk: string;
  readonly store: Store;
  readonly lookup: string;
  readonly reference?: string;
  readonly referenceCiphertext?: Uint8Array;
};

type StoreHead = {
  readonly store: Store;
  readonly currentLookup: string;
  readonly purchaseDate: number;
  readonly recordVersion: string;
  readonly ttlAt?: number;
};

function readHead(item: Record<string, unknown>, store: Store): StoreHead {
  if (item.store !== store || typeof item.currentLookup !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.currentLookup) ||
      typeof item.purchaseDate !== 'number' || !Number.isFinite(item.purchaseDate) ||
      typeof item.recordVersion !== 'string' || !item.recordVersion ||
      (item.ttlAt !== undefined && (typeof item.ttlAt !== 'number' || !Number.isFinite(item.ttlAt)))) {
    throw errors.unavailable();
  }
  return {
    store,
    currentLookup: item.currentLookup,
    purchaseDate: item.purchaseDate,
    recordVersion: item.recordVersion,
    ...(typeof item.ttlAt === 'number' ? { ttlAt: item.ttlAt } : {}),
  };
}

function purchasePlan(item: Record<string, unknown>, store: Store): PaidPlan | undefined {
  const plans = ['standard', 'premium'] as const;
  const fromKey = typeof item.sk === 'string'
    ? plans.find((plan) => item.sk === `SUBSCRIPTION#${store}#${plan}`)
    : undefined;
  if (item.plan !== undefined &&
      (typeof item.plan !== 'string' || !plans.includes(item.plan as PaidPlan))) {
    throw errors.unavailable();
  }
  const stored = item.plan as PaidPlan | undefined;
  if (stored && fromKey && stored !== fromKey) throw errors.unavailable();
  return stored ?? fromKey;
}

function verifiedNextChange(value: NextPlanChange | undefined): NextPlanChange {
  const nextChange = value ?? { status: 'unknown' };
  if (nextChange.status === 'none' || nextChange.status === 'unknown') return nextChange;
  if (nextChange.status === 'scheduled' && paidPlans.includes(nextChange.plan) &&
      Number.isSafeInteger(nextChange.effectiveAtMs)) return nextChange;
  throw errors.unavailable();
}

function validVerifiedPurchase(store: Store, purchase: VerifiedPurchase): boolean {
  return paidPlans.includes(purchase.plan) &&
    validPurchaseReference(store, purchase.reference) &&
    typeof purchase.productId === 'string' && purchase.productId.length > 0 &&
    Number.isSafeInteger(purchase.purchaseDate) &&
    Number.isSafeInteger(purchase.expiresAt) &&
    typeof purchase.entitled === 'boolean' &&
    ['active', 'grace', 'canceled', 'billing_issue', 'expired', 'revoked']
      .includes(purchase.state) &&
    (purchase.revokedAt === undefined || Number.isSafeInteger(purchase.revokedAt));
}

function recoverableVerificationHold(intent: Record<string, unknown>): boolean {
  return intent.status === 'reconcile_required' &&
    intent.reconcileReason === 'verification_unknown' &&
    intent.reconcileFromStatus === 'awaiting_store' &&
    typeof intent.idempotencyHash === 'string' && /^[a-f0-9]{64}$/.test(intent.idempotencyHash) &&
    Number.isSafeInteger(intent.createdAtMs) &&
    Number.isSafeInteger(intent.storeStartedAtMs) &&
    Number.isSafeInteger(intent.expiresAtMs) &&
    Number(intent.createdAtMs) >= 0 &&
    Number(intent.storeStartedAtMs) >= Number(intent.createdAtMs) &&
    Number(intent.storeStartedAtMs) < Number(intent.expiresAtMs);
}

export class SubscriptionRepository {
  constructor(
    readonly billing: StoreBilling,
    private readonly table: string,
    private readonly cipher: PurchaseReferenceCipher & PlanChangeIntentCipher,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
    private readonly featureSwitchTable = table,
    private readonly planChangeIntentTtlMs?: number,
  ) {}

  async salesOpen(): Promise<boolean | undefined> {
    let Item: Record<string, unknown> | undefined;
    try {
      ({ Item } = await this.client.send(new GetCommand({
        TableName: this.featureSwitchTable,
        Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
        ConsistentRead: true,
      })));
    } catch {
      return undefined;
    }
    if (!Item) return false;
    if (Item.switch !== 'sales' || (Item.state !== 'on' && Item.state !== 'off')) return undefined;
    return Item.state === 'on' && this.hasVerifiedSalesAcceptance();
  }

  async plan(subject: string, store?: Store): Promise<Plan> {
    if (!store) throw errors.unavailable();
    return (await this.entitlement(subject, store)).plan;
  }

  async entitlement(subject: string, store: Store): Promise<PurchaseEntitlement> {
    const { Items, LastEvaluatedKey } = await this.client.send(new QueryCommand({
      TableName: this.table,
      ConsistentRead: true,
      KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':owner': `OWNER#device:${subject}`, ':prefix': 'SUBSCRIPTION#' },
      Limit: 7,
    }));
    if (LastEvaluatedKey) throw errors.unavailable();
    let head: StoreHead | undefined;
    for (const item of Items ?? []) {
      if (typeof item.sk !== 'string' || !item.sk.startsWith(HEAD_PREFIX)) continue;
      const headStore = stores.find((value) => item.sk === `${HEAD_PREFIX}${value}`);
      if (!headStore) throw errors.unavailable();
      if (headStore !== store) continue;
      if (head) throw errors.unavailable();
      head = readHead(item, store);
    }

    let matched = false;
    const results: VerifiedPurchase[] = [];
    for (const item of Items ?? []) {
      if (typeof item.sk === 'string' && item.sk.startsWith(HEAD_PREFIX)) continue;
      if (!stores.some((candidate) => item.store === candidate) ||
          typeof item.sk !== 'string' ||
          !item.sk.startsWith(`SUBSCRIPTION#${item.store}#`)) throw errors.unavailable();
      if (item.store !== store) continue;
      const purchase = await this.readPurchase(item);
      if (purchase.store !== store) continue;
      if (head) {
        if (head.currentLookup !== this.billing.purchaseLookup(purchase.store, purchase.reference)) {
          continue;
        }
        if (matched) continue;
        matched = true;
      }
      const verified = await this.billing.verify(subject, purchase);
      if (!verified || !validVerifiedPurchase(store, verified) ||
          purchasePlan(item, store) !== verified.plan) throw errors.unavailable();
      await this.refreshRecord(item, verified, head);
      if (verified.acknowledgeProduct) await this.billing.acknowledge(verified);
      results.push(verified);
    }
    if (head && !matched) throw errors.unavailable();
    if (results.length === 0) {
      return {
        store,
        plan: 'free',
        purchaseState: 'none',
        entitled: false,
        expiresAtMs: null,
        nextChange: { status: 'none' },
      };
    }
    results.sort((left, right) =>
      Number(right.entitled) - Number(left.entitled) ||
      Number(right.plan === 'premium') - Number(left.plan === 'premium') ||
      right.purchaseDate - left.purchaseDate);
    const current = results[0];
    if (!current || !Number.isSafeInteger(current.expiresAt) ||
        !Number.isSafeInteger(current.purchaseDate)) throw errors.unavailable();
    return {
      store,
      plan: current.entitled ? current.plan : 'free',
      purchaseState: current.state,
      entitled: current.entitled,
      expiresAtMs: current.expiresAt,
      nextChange: verifiedNextChange(current.nextChange),
    };
  }

  async entitlementForPlatform(
    subject: string,
    platform: unknown,
  ): Promise<PurchaseEntitlement> {
    const store = storeForPlatform(platform);
    if (!store) {
      if (platform === 'local') throw errors.notAvailable();
      throw errors.unavailable();
    }
    return this.entitlement(subject, store);
  }

  async issuePlanChangeIntent(
    subject: string,
    platform: unknown,
    targetPlan: PaidPlan,
    idempotencyKey: string,
  ): Promise<PlanChangeIntent> {
    const store = storeForPlatform(platform);
    if (!store) {
      if (platform === 'local') throw errors.notAvailable();
      throw errors.unavailable();
    }
    if (!['standard', 'premium'].includes(targetPlan) ||
        typeof idempotencyKey !== 'string' ||
        !/^[A-Za-z0-9._~-]{16,128}$/.test(idempotencyKey)) {
      throw errors.validation();
    }
    const owner = `OWNER#device:${subject}`;
    const idempotencyHash = createHash('sha256').update(idempotencyKey).digest('hex');
    const idempotencyKeyValue = {
      pk: owner,
      sk: `PLAN_CHANGE_IDEMPOTENCY#${idempotencyHash}`,
    };
    const existingIdempotency = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: idempotencyKeyValue,
      ConsistentRead: true,
    }));
    if (existingIdempotency.Item) {
      const item = existingIdempotency.Item;
      if (item.store !== store || item.targetPlan !== targetPlan ||
          item.idempotencyHash !== idempotencyHash ||
          !(item.intentIdCiphertext instanceof Uint8Array) ||
          !['issued', 'awaiting_store', 'completed', 'reconcile_required'].includes(String(item.status)) ||
          typeof item.expiresAtMs !== 'number') {
        throw errors.conflict('IDEMPOTENCY_KEY_REUSED');
      }
      if (item.expiresAtMs <= Date.now() &&
          (item.status === 'issued' || item.status === 'awaiting_store')) {
        if (typeof item.intentKeySk !== 'string' ||
            !item.intentKeySk.startsWith(`PLAN_CHANGE_INTENT#${store}#`)) {
          throw errors.unavailable();
        }
        try {
          await this.client.send(new TransactWriteCommand({
            TransactItems: [
              { Update: {
                TableName: this.table,
                Key: { pk: owner, sk: item.intentKeySk },
                UpdateExpression: 'SET #status = :reconcile, reconcileRequiredAtMs = :now',
                ConditionExpression: 'intentIdHash = :intentIdHash AND (#status = :issued OR #status = :awaiting)',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':reconcile': 'reconcile_required',
                  ':now': Date.now(),
                  ':intentIdHash': item.intentIdHash,
                  ':issued': 'issued',
                  ':awaiting': 'awaiting_store',
                },
              } },
              { Update: {
                TableName: this.table,
                Key: idempotencyKeyValue,
                UpdateExpression: 'SET #status = :reconcile',
                ConditionExpression: 'idempotencyHash = :hash AND expiresAtMs = :expiresAtMs AND (#status = :issued OR #status = :awaiting)',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':reconcile': 'reconcile_required',
                  ':hash': idempotencyHash,
                  ':expiresAtMs': item.expiresAtMs,
                  ':issued': 'issued',
                  ':awaiting': 'awaiting_store',
                },
              } },
            ],
          }));
        } catch {
          throw errors.unavailable();
        }
        return {
          intentId: await this.cipher.decryptIntentToken(item.intentIdCiphertext),
          status: 'reconcile_required',
          expiresAtMs: item.expiresAtMs,
        };
      }
      if (item.status === 'issued' &&
          (!this.hasVerifiedPlanChangeBinding() || !this.hasVerifiedSalesAcceptance())) {
        throw errors.unavailable();
      }
      return {
        intentId: await this.cipher.decryptIntentToken(item.intentIdCiphertext),
        status: item.status as PlanChangeIntent['status'],
        expiresAtMs: item.expiresAtMs,
      };
    }

    if (!this.hasVerifiedPlanChangeBinding() || !this.hasVerifiedSalesAcceptance()) {
      throw errors.unavailable();
    }
    const ttlMs = this.planChangeIntentTtlMs;
    if (!Number.isSafeInteger(ttlMs) || !ttlMs || ttlMs < 1) {
      throw errors.unavailable();
    }
    const entitlement = await this.entitlement(subject, store);
    if (!entitlement.entitled || entitlement.plan === 'free' ||
        entitlement.plan === targetPlan || entitlement.nextChange.status !== 'none') {
      throw errors.conflict('PLAN_CHANGE_UNAVAILABLE');
    }

    const { Items, LastEvaluatedKey } = await this.client.send(new QueryCommand({
      TableName: this.table,
      ConsistentRead: true,
      KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':owner': owner, ':prefix': 'SUBSCRIPTION#' },
      Limit: 7,
    }));
    if (LastEvaluatedKey) throw errors.unavailable();
    let head: StoreHead | undefined;
    let currentItem: Record<string, unknown> | undefined;
    let currentPurchase: PurchaseReference | undefined;
    for (const item of Items ?? []) {
      if (item.sk === `${HEAD_PREFIX}${store}`) {
        if (head) throw errors.unavailable();
        head = readHead(item, store);
      }
    }
    if (!head) throw errors.conflict('PLAN_CHANGE_UNAVAILABLE');
    for (const item of Items ?? []) {
      if (typeof item.sk !== 'string' || item.sk.startsWith(HEAD_PREFIX) || item.store !== store) continue;
      const purchase = await this.readPurchase(item);
      if (this.billing.purchaseLookup(store, purchase.reference) === head.currentLookup) {
        if (currentItem) throw errors.unavailable();
        currentItem = item;
        currentPurchase = purchase;
      }
    }
    if (!currentItem || !currentPurchase ||
        purchasePlan(currentItem, store) !== entitlement.plan ||
        (typeof currentItem.recordVersion !== 'string' && currentItem.recordVersion !== undefined)) {
      throw errors.unavailable();
    }

    const now = Date.now();
    const expiresAtMs = now + ttlMs;
    const intentId = randomBytes(32).toString('base64url');
    const intentIdCiphertext = await this.cipher.encryptIntentToken(intentId);
    const intentIdHash = createHash('sha256').update(intentId).digest('hex');
    const intentKey = {
      pk: owner,
      sk: `PLAN_CHANGE_INTENT#${store}#${head.recordVersion}`,
    };
    const priorIntent = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: intentKey,
      ConsistentRead: true,
    }));
    if (priorIntent.Item) {
      const item = priorIntent.Item;
      if (item.status !== 'issued' && item.status !== 'awaiting_store') {
        throw errors.conflict('PLAN_CHANGE_RECONCILIATION_REQUIRED');
      }
      if (!Number.isSafeInteger(item.expiresAtMs) ||
          typeof item.idempotencyHash !== 'string') throw errors.unavailable();
      if (Number(item.expiresAtMs) <= Date.now()) {
        const reconcileAt = Date.now();
        await this.client.send(new TransactWriteCommand({
          TransactItems: [
            { Update: {
              TableName: this.table,
              Key: intentKey,
              UpdateExpression: 'SET #status = :reconcile, reconcileRequiredAtMs = :now',
              ConditionExpression: 'idempotencyHash = :hash AND expiresAtMs <= :now AND (#status = :issued OR #status = :awaiting)',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':reconcile': 'reconcile_required',
                ':hash': item.idempotencyHash,
                ':now': reconcileAt,
                ':issued': 'issued',
                ':awaiting': 'awaiting_store',
              },
            } },
            { Update: {
              TableName: this.table,
              Key: {
                pk: owner,
                sk: `PLAN_CHANGE_IDEMPOTENCY#${item.idempotencyHash}`,
              },
              UpdateExpression: 'SET #status = :reconcile',
              ConditionExpression: 'idempotencyHash = :hash AND (#status = :issued OR #status = :awaiting)',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':reconcile': 'reconcile_required',
                ':hash': item.idempotencyHash,
                ':issued': 'issued',
                ':awaiting': 'awaiting_store',
              },
            } },
          ],
        }));
      }
      throw errors.conflict('PLAN_CHANGE_RECONCILIATION_REQUIRED');
    }
    const switchResult = await this.client.send(new GetCommand({
      TableName: this.featureSwitchTable,
      Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
      ConsistentRead: true,
    }));
    const sales = switchResult.Item;
    if (!sales || sales.switch !== 'sales' || sales.state !== 'on') throw errors.notAvailable();
    const salesRevision = sales.revision;
    if (salesRevision !== undefined &&
        (typeof salesRevision !== 'string' || !salesRevision)) throw errors.unavailable();
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { ConditionCheck: {
            TableName: this.table,
            Key: guardKey(subject),
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { ConditionCheck: {
            TableName: this.table,
            Key: { pk: owner, sk: `${HEAD_PREFIX}${store}` },
            ConditionExpression: 'recordVersion = :headVersion AND currentLookup = :lookup',
            ExpressionAttributeValues: {
              ':headVersion': head.recordVersion,
              ':lookup': head.currentLookup,
            },
          } },
          { ConditionCheck: {
            TableName: this.featureSwitchTable,
            Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
            ConditionExpression: salesRevision === undefined
              ? '#switch = :sales AND #state = :on AND attribute_not_exists(revision)'
              : '#switch = :sales AND #state = :on AND revision = :revision',
            ExpressionAttributeNames: { '#switch': 'switch', '#state': 'state' },
            ExpressionAttributeValues: {
              ':sales': 'sales',
              ':on': 'on',
              ...(salesRevision !== undefined ? { ':revision': salesRevision } : {}),
            },
          } },
          { Put: {
            TableName: this.table,
            Item: {
              ...intentKey,
              store,
              sourceLookup: head.currentLookup,
              sourceRecordVersion: head.recordVersion,
              sourcePlan: entitlement.plan,
              targetPlan,
              idempotencyHash,
              intentIdHash,
              intentIdCiphertext,
              status: 'issued',
              createdAtMs: now,
              expiresAtMs,
              ...(typeof salesRevision === 'string' ? { salesRevision } : {}),
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table,
            Item: {
              ...idempotencyKeyValue,
              store,
              targetPlan,
              idempotencyHash,
              intentIdHash,
              intentIdCiphertext,
              intentKeySk: intentKey.sk,
              status: 'issued',
              expiresAtMs,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
          { Put: {
            TableName: this.table,
            Item: {
              pk: owner,
              sk: `${PLAN_CHANGE_INTENT_ID_PREFIX}${intentIdHash}`,
              intentIdHash,
              intentKeySk: intentKey.sk,
              store,
              sourceLookup: head.currentLookup,
              sourceRecordVersion: head.recordVersion,
              targetPlan,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          } },
        ],
      }));
    } catch (error) {
      const retry = await this.client.send(new GetCommand({
        TableName: this.table,
        Key: idempotencyKeyValue,
        ConsistentRead: true,
      }));
      if (retry.Item?.idempotencyHash === idempotencyHash &&
          retry.Item.store === store && retry.Item.targetPlan === targetPlan &&
          retry.Item.intentIdCiphertext instanceof Uint8Array &&
          typeof retry.Item.expiresAtMs === 'number') {
        return {
          intentId: await this.cipher.decryptIntentToken(retry.Item.intentIdCiphertext),
          status: retry.Item.status as PlanChangeIntent['status'],
          expiresAtMs: retry.Item.expiresAtMs,
        };
      }
      if (error instanceof Error && error.name === 'TransactionCanceledException') {
        throw errors.conflict('PLAN_CHANGE_CONFLICT');
      }
      throw error;
    }
    return { intentId, status: 'issued', expiresAtMs };
  }

  async markPlanChangeAwaitingStore(
    subject: string,
    platform: unknown,
    intentId: string,
  ): Promise<void> {
    const store = storeForPlatform(platform);
    if (!store) {
      if (platform === 'local') throw errors.notAvailable();
      throw errors.unavailable();
    }
    if (typeof intentId !== 'string' || intentId.length < 32 || intentId.length > 128) {
      throw errors.validation();
    }
    const { Items, LastEvaluatedKey } = await this.client.send(new QueryCommand({
      TableName: this.table,
      ConsistentRead: true,
      KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: {
        ':owner': `OWNER#device:${subject}`,
        ':prefix': 'SUBSCRIPTION#',
      },
      Limit: 7,
    }));
    if (LastEvaluatedKey) throw errors.unavailable();
    await this.markIntentAwaitingStore(subject, store, Items ?? [], intentId);
  }

  async migratePurchaseLookups(apply: boolean, audit?: PurchaseMigrationAudit): Promise<{
    scanned: number;
    needsMigration: number;
    migrated: number;
  }> {
    if (apply && (!audit || !isUuid(audit.runId) ||
        !Number.isSafeInteger(audit.retainUntilMs) || audit.retainUntilMs <= Date.now())) {
      throw errors.unavailable();
    }
    const proofs = new Map<Store, PurchaseMigrationProof>();
    const requiredStores = new Set<Store>();
    const inventory = await this.scanPurchaseMigrations(async (item, store, _reference, needsMigration) => {
      if (needsMigration) requiredStores.add(store);
      if (typeof item.purchaseLookup === 'string' && !proofs.has(store)) {
        proofs.set(store, this.purchaseMigrationProof(item, store));
      }
    });
    if (!apply) return inventory;
    if (proofs.size === 0 || [...requiredStores].some((store) => !proofs.has(store))) {
      throw errors.unavailable();
    }
    return this.scanPurchaseMigrations(async (item, store, reference, needsMigration) => {
      if (!needsMigration) return;
      const proof = proofs.get(store);
      if (!proof) throw errors.unavailable();
      if (proof.pk === item.pk && proof.sk === item.sk &&
          (typeof proof.reference !== 'string' || item.reference !== proof.reference ||
           item.referenceCiphertext !== undefined || item.purchaseLookup !== proof.lookup)) {
        throw errors.unavailable();
      }
      await this.readPurchase(item, audit, reference, proof);
      if (proof.pk === item.pk && proof.sk === item.sk) {
        const refreshed = await this.client.send(new GetCommand({
          TableName: this.table, Key: { pk: proof.pk, sk: proof.sk }, ConsistentRead: true,
        }));
        if (!refreshed.Item) throw errors.unavailable();
        const checked = await this.inspectPurchaseMigration(refreshed.Item);
        if (checked.store !== store || checked.needsMigration ||
            refreshed.Item.purchaseLookup !== proof.lookup) throw errors.unavailable();
        proofs.set(store, this.purchaseMigrationProof(refreshed.Item, store));
      }
    }, true);
  }

  private async scanPurchaseMigrations(
    visit: (
      item: Record<string, unknown>, store: Store, reference: string, needsMigration: boolean,
    ) => Promise<void>,
    applied = false,
  ): Promise<{ scanned: number; needsMigration: number; migrated: number }> {
    let cursor: Record<string, unknown> | undefined;
    let scanned = 0;
    let needsMigration = 0;
    let migrated = 0;
    do {
      const page = await this.client.send(new ScanCommand({
        TableName: this.table,
        ConsistentRead: true,
        FilterExpression: 'begins_with(pk, :owner) AND begins_with(sk, :subscription) AND NOT begins_with(sk, :head)',
        ProjectionExpression: 'pk, sk, #store, #reference, referenceCiphertext, purchaseLookup',
        ExpressionAttributeNames: { '#store': 'store', '#reference': 'reference' },
        ExpressionAttributeValues: {
          ':owner': 'OWNER#device:',
          ':subscription': 'SUBSCRIPTION#',
          ':head': HEAD_PREFIX,
        },
        Limit: 100,
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
      for (const item of page.Items ?? []) {
        scanned++;
        const checked = await this.inspectPurchaseMigration(item);
        if (checked.needsMigration) needsMigration++;
        await visit(item, checked.store, checked.reference, checked.needsMigration);
        if (applied && checked.needsMigration) migrated++;
      }
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return { scanned, needsMigration, migrated };
  }

  private async inspectPurchaseMigration(item: Record<string, unknown>): Promise<{
    store: Store; reference: string; needsMigration: boolean;
  }> {
    const store = stores.find((value) => value === item.store);
    if (typeof item.pk !== 'string' || !item.pk.startsWith('OWNER#device:') ||
        !isDeviceId(item.pk.slice('OWNER#device:'.length)) ||
        typeof item.sk !== 'string' || !store ||
        !paidPlans.some((plan) => item.sk === `SUBSCRIPTION#${store}#${plan}`)) throw errors.unavailable();
    const encrypted = item.referenceCiphertext instanceof Uint8Array;
    const plain = typeof item.reference === 'string';
    if ((item.referenceCiphertext !== undefined && !encrypted) ||
        (item.reference !== undefined && !plain) ||
        (encrypted && plain) || (!encrypted && !plain) ||
        (item.purchaseLookup !== undefined &&
          (typeof item.purchaseLookup !== 'string' || !item.purchaseLookup))) throw errors.unavailable();
    const reference = encrypted
      ? await this.cipher.decrypt(item.referenceCiphertext as Uint8Array)
      : item.reference;
    if (typeof reference !== 'string' || !validPurchaseReference(store, reference) ||
        (item.purchaseLookup !== undefined &&
         item.purchaseLookup !== this.billing.purchaseLookup(store, reference))) throw errors.unavailable();
    return { store, reference, needsMigration: !encrypted || item.purchaseLookup === undefined };
  }

  private purchaseMigrationProof(item: Record<string, unknown>, store: Store): PurchaseMigrationProof {
    if (typeof item.pk !== 'string' || typeof item.sk !== 'string' ||
        typeof item.purchaseLookup !== 'string') throw errors.unavailable();
    return {
      pk: item.pk, sk: item.sk, store, lookup: item.purchaseLookup,
      ...(item.referenceCiphertext instanceof Uint8Array
        ? { referenceCiphertext: item.referenceCiphertext }
        : { reference: item.reference as string }),
    };
  }

  async register(
    subject: string,
    purchase: PurchaseReference,
    salesOpen: boolean | undefined,
    expectedStore?: Store,
    intentId?: string,
  ): Promise<void> {
    if (!expectedStore) throw errors.unavailable();
    if (purchase.store !== expectedStore) throw errors.notAvailable();
    if (intentId !== undefined &&
        (typeof intentId !== 'string' || intentId.length < 32 || intentId.length > 128)) {
      throw errors.validation();
    }
    let result: VerifiedPurchase | undefined;
    try {
      result = await this.billing.verify(subject, purchase);
    } catch (error) {
      if (!intentId) throw error;
      await this.holdUnverifiedIntent(subject, purchase.store, intentId);
      throw errors.unavailable();
    }
    if (!result || !validVerifiedPurchase(purchase.store, result) || !result.entitled) {
      if (intentId) {
        await this.holdUnverifiedIntent(subject, purchase.store, intentId);
        throw errors.unavailable();
      }
      if (!result || !validVerifiedPurchase(purchase.store, result)) throw errors.unavailable();
      throw errors.notAvailable();
    }
    const { Items, LastEvaluatedKey } = await this.client.send(new QueryCommand({
      TableName: this.table,
      ConsistentRead: true,
      KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':owner': `OWNER#device:${subject}`, ':prefix': 'SUBSCRIPTION#' },
      Limit: 7,
    }));
    if (LastEvaluatedKey) throw errors.unavailable();
    if (intentId && await this.completedIntentReplay(subject, purchase, intentId, result)) {
      return;
    }
    if (intentId !== undefined) {
      await this.markIntentAwaitingStore(subject, purchase.store, Items ?? [], intentId, true);
    }
    const canonicalPurchase = { store: purchase.store, reference: result.reference };
    const currentLookup = this.billing.purchaseLookup(purchase.store, result.reference);
    const targetKey = `SUBSCRIPTION#${purchase.store}#${result.plan}`;
    let alreadyRegistered = false;
    let target: Record<string, unknown> | undefined;
    let targetPurchase: PurchaseReference | undefined;
    let head: StoreHead | undefined;
    const registeredPurchases: { item: Record<string, unknown>; purchase: PurchaseReference }[] = [];
    for (const item of Items ?? []) {
      if (typeof item.sk === 'string' && item.sk.startsWith(HEAD_PREFIX)) {
        const store = stores.find((value) => item.sk === `${HEAD_PREFIX}${value}`);
        if (!store) throw errors.unavailable();
        const checked = readHead(item, store);
        if (store === purchase.store) {
          if (head) throw errors.unavailable();
          head = checked;
        }
        continue;
      }
      if (item.sk === targetKey) {
        if (item.store !== purchase.store || target) throw errors.unavailable();
        target = item;
      }
      if (item.store !== purchase.store) continue;
      const registered = await this.readPurchase(item);
      registeredPurchases.push({ item, purchase: registered });
      if (item.sk === targetKey) targetPurchase = registered;
      const storedPlan = purchasePlan(item, purchase.store);
      if (registered.reference === canonicalPurchase.reference && storedPlan === result.plan) {
        alreadyRegistered = true;
      }
    }
    let authorizedChange: Record<string, unknown> | undefined;
    let currentForChange: { item: Record<string, unknown>; purchase: PurchaseReference } | undefined;
    const existingResults = new Map<string, Promise<VerifiedPurchase | undefined>>();
    const verifyExisting = async (
      value: PurchaseReference, item: Record<string, unknown>,
    ): Promise<VerifiedPurchase> => {
      let existing = existingResults.get(value.reference);
      if (!existing) {
        existing = this.billing.verify(subject, value);
        existingResults.set(value.reference, existing);
      }
      const verified = await existing;
      if (!verified || !validVerifiedPurchase(value.store, verified) ||
          purchasePlan(item, value.store) !== verified.plan) throw errors.unavailable();
      return verified;
    };
    if (head) {
      const current = registeredPurchases.find(({ purchase: value }) =>
        this.billing.purchaseLookup(value.store, value.reference) === head?.currentLookup);
      if (!current) throw errors.unavailable();
      currentForChange = current;
      const previousPlan = purchasePlan(current.item, purchase.store);
      if (!previousPlan) throw errors.unavailable();
      if (head.currentLookup !== currentLookup &&
          result.replacesReference !== current.purchase.reference) {
        if (result.purchaseDate <= head.purchaseDate) throw errors.unavailable();
        const existing = await verifyExisting(current.purchase, current.item);
        if (existing.entitled || result.purchaseDate <= existing.purchaseDate) throw errors.unavailable();
      }
      if (previousPlan !== result.plan && !intentId) {
        throw errors.conflict('PLAN_CHANGE_INTENT_REQUIRED');
      }
    } else {
      for (const current of registeredPurchases) {
        const previousPlan = purchasePlan(current.item, purchase.store);
        if ((current.purchase.reference === result.reference ||
             current.purchase.reference === result.replacesReference) &&
            previousPlan !== undefined && previousPlan !== result.plan) {
          throw errors.unavailable();
        }
        if (current.purchase.reference === result.reference ||
            current.purchase.reference === result.replacesReference) continue;
        if (typeof current.item.purchaseDate !== 'number' ||
            result.purchaseDate <= current.item.purchaseDate) throw errors.unavailable();
        const existing = await verifyExisting(current.purchase, current.item);
        if (existing.entitled || result.purchaseDate <= existing.purchaseDate) throw errors.unavailable();
      }
    }
    const changedPlan = currentForChange !== undefined &&
      purchasePlan(currentForChange.item, purchase.store) !== result.plan;
    if (changedPlan) {
      if (!intentId || !head || !currentForChange) {
        throw errors.conflict('PLAN_CHANGE_INTENT_REQUIRED');
      }
      const intentKey = {
        pk: `OWNER#device:${subject}`,
        sk: `PLAN_CHANGE_INTENT#${purchase.store}#${head.recordVersion}`,
      };
      const storedIntent = await this.client.send(new GetCommand({
        TableName: this.table,
        Key: intentKey,
        ConsistentRead: true,
      }));
      const intent = storedIntent.Item;
      const intentIdHash = createHash('sha256').update(intentId).digest('hex');
      const now = Date.now();
      const relationMatches = result.reference === currentForChange.purchase.reference ||
        result.replacesReference === currentForChange.purchase.reference;
      if (!intent || intent.store !== purchase.store ||
          intent.sourceLookup !== head.currentLookup ||
          intent.sourceRecordVersion !== head.recordVersion ||
          intent.targetPlan !== result.plan ||
          intent.intentIdHash !== intentIdHash ||
          !Number.isSafeInteger(intent.createdAtMs) ||
          !Number.isSafeInteger(intent.expiresAtMs) ||
          result.purchaseDate < Number(intent.createdAtMs) ||
          result.purchaseDate > Number(intent.expiresAtMs) ||
          now > Number(intent.expiresAtMs) ||
          !relationMatches ||
          (intent.status !== 'issued' && intent.status !== 'awaiting_store' &&
            !recoverableVerificationHold(intent))) {
        if (intent?.intentIdHash === intentIdHash &&
            (intent.status === 'issued' || intent.status === 'awaiting_store')) {
          if (typeof intent.idempotencyHash !== 'string') throw errors.unavailable();
          await this.client.send(new TransactWriteCommand({
            TransactItems: [
              { Update: {
                TableName: this.table,
                Key: intentKey,
                UpdateExpression: 'SET #status = :reconcile, reconcileRequiredAtMs = :now',
                ConditionExpression: 'intentIdHash = :intentIdHash AND (#status = :issued OR #status = :awaiting)',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':reconcile': 'reconcile_required',
                  ':now': now,
                  ':intentIdHash': intentIdHash,
                  ':issued': 'issued',
                  ':awaiting': 'awaiting_store',
                },
              } },
              { Update: {
                TableName: this.table,
                Key: {
                  pk: `OWNER#device:${subject}`,
                  sk: `PLAN_CHANGE_IDEMPOTENCY#${intent.idempotencyHash}`,
                },
                UpdateExpression: 'SET #status = :reconcile',
                ConditionExpression: 'idempotencyHash = :hash AND (#status = :issued OR #status = :awaiting)',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':reconcile': 'reconcile_required',
                  ':hash': intent.idempotencyHash,
                  ':issued': 'issued',
                  ':awaiting': 'awaiting_store',
                },
              } },
            ],
          }));
        }
        throw errors.unavailable();
      }
      if (!this.hasVerifiedPlanChangeBinding()) {
        await this.holdUnverifiedIntent(subject, purchase.store, intentId, 'intent_binding_unverified');
        throw errors.unavailable();
      }
      authorizedChange = { ...intent, ...intentKey };
    } else if (intentId !== undefined) {
      throw errors.conflict('PLAN_CHANGE_INTENT_NOT_REQUIRED');
    }
    if (!alreadyRegistered && !authorizedChange) {
      if (salesOpen === false) throw errors.notAvailable();
      if (salesOpen !== true || !this.hasVerifiedSalesAcceptance()) throw errors.unavailable();
    }
    if (target && targetPurchase && targetPurchase.reference !== result.reference &&
        result.replacesReference !== targetPurchase.reference) {
      if (typeof target.purchaseDate !== 'number' ||
          result.purchaseDate <= target.purchaseDate) throw errors.unavailable();
      const existing = await verifyExisting(targetPurchase, target);
      if (existing.entitled || result.purchaseDate <= existing.purchaseDate) throw errors.unavailable();
    }
    if (target?.recordVersion !== undefined && typeof target.recordVersion !== 'string') {
      throw errors.unavailable();
    }
    const previousLookup = targetPurchase &&
      this.billing.purchaseLookup(targetPurchase.store, targetPurchase.reference);
    if (target && target.purchaseLookup !== undefined &&
        target.purchaseLookup !== previousLookup) throw errors.unavailable();
    const referenceCiphertext = await this.cipher.encrypt(result.reference);
    const now = Date.now();
    const applePlanChangeSource = authorizedChange &&
        purchase.store === 'apple' &&
        currentForChange?.purchase.reference === result.reference &&
        currentForChange.item.sk !== targetKey
      ? currentForChange.item
      : undefined;
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { ConditionCheck: {
          TableName: this.table, Key: guardKey(subject), ConditionExpression: 'attribute_not_exists(pk)',
        } },
        ...(!alreadyRegistered && !authorizedChange ? [{ ConditionCheck: {
          TableName: this.featureSwitchTable,
          Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
          ConditionExpression: '#switch = :sales AND #state = :on',
          ExpressionAttributeNames: { '#switch': 'switch', '#state': 'state' },
          ExpressionAttributeValues: { ':sales': 'sales', ':on': 'on' },
        } }] : []),
        { Put: {
          TableName: this.table,
          ConditionExpression: target
            ? `attribute_exists(pk) AND #store = :previousStore AND purchaseLookup = :previousLookup AND ${typeof target.recordVersion === 'string' ? 'recordVersion = :previousVersion' : 'attribute_not_exists(recordVersion)'}`
            : 'attribute_not_exists(pk)',
          ...(target && targetPurchase ? {
            ExpressionAttributeNames: { '#store': 'store' },
            ExpressionAttributeValues: {
              ':previousStore': targetPurchase.store,
              ':previousLookup': previousLookup,
              ...(typeof target.recordVersion === 'string' ? { ':previousVersion': target.recordVersion } : {}),
            },
          } : {}),
          Item: {
            pk: `OWNER#device:${subject}`,
            sk: `SUBSCRIPTION#${purchase.store}#${result.plan}`,
            store: purchase.store,
            purchaseLookup: this.billing.purchaseLookup(purchase.store, result.reference),
            referenceCiphertext,
            plan: result.plan,
            productId: result.productId,
            purchaseDate: result.purchaseDate,
            expiresAt: result.expiresAt,
            state: result.state,
            verifiedAt: now,
            recordVersion: randomUUID(),
          },
        } },
        ...(applePlanChangeSource ? [{ Delete: {
          TableName: this.table,
          Key: { pk: applePlanChangeSource.pk, sk: applePlanChangeSource.sk },
          ConditionExpression: `#store = :store AND purchaseLookup = :lookup AND ${typeof applePlanChangeSource.recordVersion === 'string' ? 'recordVersion = :previousVersion' : 'attribute_not_exists(recordVersion)'}`,
          ExpressionAttributeNames: { '#store': 'store' },
          ExpressionAttributeValues: {
            ':store': purchase.store,
            ':lookup': head?.currentLookup,
            ...(typeof applePlanChangeSource.recordVersion === 'string'
              ? { ':previousVersion': applePlanChangeSource.recordVersion }
              : {}),
          },
        } }] : []),
        ...(authorizedChange ? [{ Update: {
          TableName: this.table,
          Key: { pk: authorizedChange.pk, sk: authorizedChange.sk },
          UpdateExpression: 'SET #status = :completed, completedAtMs = :now, completedPurchaseLookup = :purchaseLookup, completedRequestLookup = :requestLookup, completedPurchaseDate = :purchaseDate',
          ConditionExpression: authorizedChange.status === 'reconcile_required'
            ? 'intentIdHash = :intentIdHash AND idempotencyHash = :idempotencyHash AND #status = :reconcile AND reconcileReason = :reason AND reconcileFromStatus = :awaiting AND createdAtMs = :createdAtMs AND storeStartedAtMs = :storeStartedAtMs AND expiresAtMs = :expiresAtMs AND sourceLookup = :sourceLookup AND sourceRecordVersion = :sourceVersion AND targetPlan = :targetPlan'
            : 'intentIdHash = :intentIdHash AND (#status = :issued OR #status = :awaiting) AND sourceLookup = :sourceLookup AND sourceRecordVersion = :sourceVersion AND targetPlan = :targetPlan',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':completed': 'completed',
            ':awaiting': 'awaiting_store',
            ...(authorizedChange.status === 'reconcile_required'
              ? { ':reconcile': 'reconcile_required', ':reason': 'verification_unknown',
                ':idempotencyHash': authorizedChange.idempotencyHash,
                ':createdAtMs': authorizedChange.createdAtMs,
                ':storeStartedAtMs': authorizedChange.storeStartedAtMs,
                ':expiresAtMs': authorizedChange.expiresAtMs }
              : { ':issued': 'issued' }),
            ':now': now,
            ':intentIdHash': authorizedChange.intentIdHash,
            ':sourceLookup': authorizedChange.sourceLookup,
            ':sourceVersion': authorizedChange.sourceRecordVersion,
            ':targetPlan': result.plan,
            ':purchaseLookup': currentLookup,
            ':requestLookup': this.billing.purchaseLookup(purchase.store, purchase.reference),
            ':purchaseDate': result.purchaseDate,
          },
        } }, { Update: {
          TableName: this.table,
          Key: {
            pk: authorizedChange.pk,
            sk: `PLAN_CHANGE_IDEMPOTENCY#${authorizedChange.idempotencyHash}`,
          },
          UpdateExpression: 'SET #status = :completed',
          ConditionExpression: authorizedChange.status === 'reconcile_required'
            ? 'idempotencyHash = :idempotencyHash AND #status = :reconcile AND intentIdHash = :intentIdHash AND intentKeySk = :intentKeySk'
            : 'idempotencyHash = :idempotencyHash AND (#status = :issued OR #status = :awaiting)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':completed': 'completed',
            ...(authorizedChange.status === 'reconcile_required'
              ? { ':reconcile': 'reconcile_required', ':intentIdHash': authorizedChange.intentIdHash,
                ':intentKeySk': authorizedChange.sk }
              : { ':issued': 'issued', ':awaiting': 'awaiting_store' }),
            ':idempotencyHash': authorizedChange.idempotencyHash,
          },
        } }] : []),
        { Put: {
          TableName: this.table,
          ConditionExpression: head ? 'recordVersion = :previousVersion' : 'attribute_not_exists(pk)',
          ...(head ? { ExpressionAttributeValues: { ':previousVersion': head.recordVersion } } : {}),
          Item: {
            pk: `OWNER#device:${subject}`,
            sk: `${HEAD_PREFIX}${purchase.store}`,
            store: purchase.store,
            currentLookup,
            purchaseDate: result.purchaseDate,
            recordVersion: randomUUID(),
          },
        } },
      ],
    }));
    await this.billing.acknowledge(result);
  }

  // 現在のストア応答には変更許可との一意な対応を証明できる証拠がない。
  private hasVerifiedPlanChangeBinding(): boolean {
    return false;
  }

  // 活動の真正性・時刻・受付時の原子条件が未実装のため固定で閉じる。
  // 再開には真偽値の変更ではなく、受付トランザクションを含む保証の実装が必要。
  private hasVerifiedSalesAcceptance(): boolean {
    return false;
  }

  private async holdUnverifiedIntent(
    subject: string,
    store: Store,
    intentId: string,
    reason: 'verification_unknown' | 'intent_binding_unverified' = 'verification_unknown',
  ): Promise<void> {
    const owner = `OWNER#device:${subject}`;
    const intentIdHash = createHash('sha256').update(intentId).digest('hex');
    const locatorKey = { pk: owner, sk: `${PLAN_CHANGE_INTENT_ID_PREFIX}${intentIdHash}` };
    const { Item: locator } = await this.client.send(new GetCommand({
      TableName: this.table, Key: locatorKey, ConsistentRead: true,
    }));
    if (!locator || locator.intentIdHash !== intentIdHash || locator.store !== store ||
        typeof locator.intentKeySk !== 'string' ||
        !locator.intentKeySk.startsWith(`PLAN_CHANGE_INTENT#${store}#`)) {
      throw errors.unavailable();
    }
    const key = { pk: owner, sk: locator.intentKeySk };
    const { Item: intent } = await this.client.send(new GetCommand({
      TableName: this.table, Key: key, ConsistentRead: true,
    }));
    if (!intent || intent.intentIdHash !== intentIdHash || intent.store !== store ||
        typeof intent.sourceLookup !== 'string' || !/^[a-f0-9]{64}$/.test(intent.sourceLookup) ||
        typeof intent.sourceRecordVersion !== 'string' || !intent.sourceRecordVersion ||
        (intent.targetPlan !== 'standard' && intent.targetPlan !== 'premium') ||
        intent.sourceLookup !== locator.sourceLookup ||
        intent.sourceRecordVersion !== locator.sourceRecordVersion ||
        intent.targetPlan !== locator.targetPlan || typeof intent.idempotencyHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(intent.idempotencyHash)) {
      throw errors.unavailable();
    }
    if (intent.status === 'completed' || intent.status === 'reconcile_required') return;
    if (intent.status !== 'issued' && intent.status !== 'awaiting_store') throw errors.unavailable();
    const now = Date.now();
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { ConditionCheck: {
          TableName: this.table,
          Key: locatorKey,
          ConditionExpression: 'intentIdHash = :intentIdHash AND intentKeySk = :intentKeySk AND #store = :store AND sourceRecordVersion = :sourceVersion AND sourceLookup = :sourceLookup AND targetPlan = :targetPlan',
          ExpressionAttributeNames: { '#store': 'store' },
          ExpressionAttributeValues: {
            ':intentIdHash': intentIdHash, ':intentKeySk': key.sk, ':store': store,
            ':sourceVersion': intent.sourceRecordVersion, ':sourceLookup': intent.sourceLookup,
            ':targetPlan': intent.targetPlan,
          },
        } },
        { Update: {
          TableName: this.table,
          Key: key,
          UpdateExpression: 'SET #status = :reconcile, reconcileRequiredAtMs = :now, reconcileReason = :reason, reconcileFromStatus = :expected',
          ConditionExpression: 'intentIdHash = :intentIdHash AND idempotencyHash = :hash AND #status = :expected AND #store = :store AND sourceRecordVersion = :sourceVersion AND sourceLookup = :sourceLookup AND targetPlan = :targetPlan',
          ExpressionAttributeNames: { '#status': 'status', '#store': 'store' },
          ExpressionAttributeValues: {
            ':reconcile': 'reconcile_required', ':reason': reason,
            ':now': now, ':intentIdHash': intentIdHash,
            ':hash': intent.idempotencyHash, ':expected': intent.status,
            ':store': store, ':sourceVersion': intent.sourceRecordVersion,
            ':sourceLookup': intent.sourceLookup, ':targetPlan': intent.targetPlan,
          },
        } },
        { Update: {
          TableName: this.table,
          Key: { pk: owner, sk: `PLAN_CHANGE_IDEMPOTENCY#${intent.idempotencyHash}` },
          UpdateExpression: 'SET #status = :reconcile',
          ConditionExpression: 'intentIdHash = :intentIdHash AND idempotencyHash = :hash AND intentKeySk = :intentKeySk AND #status = :expected AND #store = :store AND targetPlan = :targetPlan',
          ExpressionAttributeNames: { '#status': 'status', '#store': 'store' },
          ExpressionAttributeValues: {
            ':reconcile': 'reconcile_required', ':intentIdHash': intentIdHash,
            ':hash': intent.idempotencyHash, ':intentKeySk': key.sk, ':expected': intent.status,
            ':store': store, ':targetPlan': intent.targetPlan,
          },
        } },
      ],
    }));
  }

  private async completedIntentReplay(
    subject: string,
    purchase: PurchaseReference,
    intentId: string,
    result: VerifiedPurchase,
  ): Promise<boolean> {
    const store = purchase.store;
    const owner = `OWNER#device:${subject}`;
    const intentIdHash = createHash('sha256').update(intentId).digest('hex');
    const locatorResult = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: {
        pk: owner,
        sk: `${PLAN_CHANGE_INTENT_ID_PREFIX}${intentIdHash}`,
      },
      ConsistentRead: true,
    }));
    const locator = locatorResult.Item;
    if (!locator) return false;
    if (locator.intentIdHash !== intentIdHash || locator.store !== store ||
        typeof locator.intentKeySk !== 'string' ||
        !locator.intentKeySk.startsWith(`PLAN_CHANGE_INTENT#${store}#`)) {
      throw errors.unavailable();
    }
    const intentResult = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: { pk: owner, sk: locator.intentKeySk },
      ConsistentRead: true,
    }));
    const intent = intentResult.Item;
    if (!intent || intent.intentIdHash !== intentIdHash ||
        intent.store !== store || intent.targetPlan !== locator.targetPlan ||
        intent.sourceLookup !== locator.sourceLookup ||
        intent.sourceRecordVersion !== locator.sourceRecordVersion) {
      throw errors.unavailable();
    }
    if (intent.status !== 'completed') return false;
    const purchaseLookup = this.billing.purchaseLookup(store, result.reference);
    if (intent.targetPlan !== result.plan ||
        intent.completedPurchaseLookup !== purchaseLookup ||
        intent.completedPurchaseDate !== result.purchaseDate ||
        !Number.isSafeInteger(intent.completedAtMs)) {
      throw errors.conflict('PLAN_CHANGE_INTENT_MISMATCH');
    }
    if (intent.completedRequestLookup === undefined) {
      if (store === 'apple' || purchase.reference !== result.reference) throw errors.unavailable();
    } else if (typeof intent.completedRequestLookup !== 'string' ||
        intent.completedRequestLookup !== this.billing.purchaseLookup(store, purchase.reference)) {
      throw errors.conflict('PLAN_CHANGE_INTENT_MISMATCH');
    }
    await this.billing.acknowledge(result);
    return true;
  }

  async applyNotification(notification: VerifiedStoreNotification): Promise<void> {
    if (notification.id.length === 0 || notification.id.length > 128 ||
        (notification.reference !== undefined &&
          !validPurchaseReference(notification.store, notification.reference))) {
      throw errors.validation();
    }
    const notificationKey = {
      pk: `STORE_NOTIFICATION#${notification.store}`,
      sk: createHash('sha256').update(notification.id).digest('hex'),
    };
    const existing = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: notificationKey,
      ConsistentRead: true,
    }));
    if (existing.Item?.status === 'done' ||
        (existing.Item && existing.Item.status === undefined &&
         typeof existing.Item.createdAt === 'number')) return;
    if (existing.Item && existing.Item.status !== 'processing') throw errors.unavailable();

    const now = Math.floor(Date.now() / 1000);
    const owner = randomUUID();
    try {
      await this.client.send(new UpdateCommand({
        TableName: this.table,
        Key: notificationKey,
        UpdateExpression: 'SET #status = :processing, leaseOwner = :owner, leaseUntil = :leaseUntil, createdAt = if_not_exists(createdAt, :now), ttlAt = :ttlAt, #store = :store',
        ConditionExpression: 'attribute_not_exists(pk) OR (#status = :processing AND leaseUntil < :now)',
        ExpressionAttributeNames: { '#status': 'status', '#store': 'store' },
        ExpressionAttributeValues: {
          ':processing': 'processing',
          ':owner': owner,
          ':leaseUntil': now + NOTIFICATION_LEASE_SECONDS,
          ':now': now,
          ':ttlAt': now + NOTIFICATION_RETENTION_SECONDS,
          ':store': notification.store,
        },
      }));
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw errors.unavailable();
      }
      throw error;
    }

    if (notification.reference) {
      let ExclusiveStartKey: Record<string, unknown> | undefined;
      let matched = false;
      const lookup = this.billing.purchaseLookup(notification.store, notification.reference);
      const seenCursors = new Set<string>();
      do {
        const page = await this.client.send(new QueryCommand({
          TableName: this.table,
          IndexName: 'PurchaseLookupIndex',
          KeyConditionExpression: 'purchaseLookup = :lookup',
          ExpressionAttributeValues: {
            ':lookup': lookup,
          },
          ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
        }));
        const nextKey = page.LastEvaluatedKey;
        if (nextKey !== undefined &&
            (nextKey === null || typeof nextKey !== 'object' || Array.isArray(nextKey))) {
          throw errors.unavailable();
        }
        if (nextKey && Object.keys(nextKey).length > 0) {
          const { pk, sk, purchaseLookup } = nextKey;
          if (typeof pk !== 'string' || !pk || typeof sk !== 'string' || !sk ||
              purchaseLookup !== lookup || Object.keys(nextKey).length !== 3) {
            throw errors.unavailable();
          }
          const cursor = JSON.stringify([pk, sk, purchaseLookup]);
          if (seenCursors.has(cursor)) throw errors.unavailable();
          seenCursors.add(cursor);
        }
        for (const candidate of page.Items ?? []) {
          if (typeof candidate.pk !== 'string' || typeof candidate.sk !== 'string' ||
              !candidate.pk.startsWith('OWNER#device:')) continue;
          const current = await this.client.send(new GetCommand({
            TableName: this.table,
            Key: { pk: candidate.pk, sk: candidate.sk },
            ConsistentRead: true,
          }));
          const item = current.Item;
          if (!item || item.store !== notification.store) continue;
          const owner = item.pk;
          if (typeof owner !== 'string' || !owner.startsWith('OWNER#device:')) continue;
          const subject = owner.slice('OWNER#device:'.length);
          const registered = await this.readPurchase(item);
          if (registered.reference !== notification.reference) continue;
          matched = true;
          const headResult = await this.client.send(new GetCommand({
            TableName: this.table,
            Key: { pk: item.pk, sk: `${HEAD_PREFIX}${notification.store}` },
            ConsistentRead: true,
          }));
          const head = headResult.Item ? readHead(headResult.Item, notification.store) : undefined;
          if (head && head.currentLookup !== this.billing.purchaseLookup(registered.store, registered.reference)) {
            continue;
          }
          const verified = await this.billing.verify(subject, registered);
          if (!verified || !validVerifiedPurchase(notification.store, verified) ||
              purchasePlan(item, notification.store) !== verified.plan) {
            throw errors.unavailable();
          }
          await this.refreshRecord(item, verified, head);
          if (verified.acknowledgeProduct) await this.billing.acknowledge(verified);
        }
        ExclusiveStartKey = nextKey && Object.keys(nextKey).length > 0 ? nextKey : undefined;
      } while (ExclusiveStartKey);
      if (!matched) throw errors.unavailable();
    }

    await this.client.send(new UpdateCommand({
      TableName: this.table,
      Key: notificationKey,
      UpdateExpression: 'SET #status = :done, completedAt = :now REMOVE leaseOwner, leaseUntil',
      ConditionExpression: '#status = :processing AND leaseOwner = :owner',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':done': 'done',
        ':processing': 'processing',
        ':owner': owner,
        ':now': Math.floor(Date.now() / 1000),
      },
    }));
  }

  private async markIntentAwaitingStore(
    subject: string,
    store: Store,
    items: readonly Record<string, unknown>[],
    intentId: string,
    allowVerificationRecovery = false,
  ): Promise<void> {
    const headItem = items.find((item) => item.sk === `${HEAD_PREFIX}${store}`);
    if (!headItem) throw errors.conflict('PLAN_CHANGE_INTENT_REQUIRED');
    const head = readHead(headItem, store);
    const key = {
      pk: `OWNER#device:${subject}`,
      sk: `PLAN_CHANGE_INTENT#${store}#${head.recordVersion}`,
    };
    const response = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: key,
      ConsistentRead: true,
    }));
    const intent = response.Item;
    const intentIdHash = createHash('sha256').update(intentId).digest('hex');
    const now = Date.now();
    if (!intent || intent.intentIdHash !== intentIdHash ||
        intent.sourceLookup !== head.currentLookup ||
        intent.sourceRecordVersion !== head.recordVersion ||
        !Number.isSafeInteger(intent.expiresAtMs) ||
        (intent.status !== 'issued' && intent.status !== 'awaiting_store' &&
          !(allowVerificationRecovery && recoverableVerificationHold(intent)))) {
      throw errors.conflict('PLAN_CHANGE_INTENT_UNAVAILABLE');
    }
    if (typeof intent.idempotencyHash !== 'string') throw errors.unavailable();
    const owner = `OWNER#device:${subject}`;
    if (now >= Number(intent.expiresAtMs)) {
      if (intent.status === 'reconcile_required') throw errors.unavailable();
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table,
            Key: key,
            UpdateExpression: 'SET #status = :reconcile, reconcileRequiredAtMs = :now',
            ConditionExpression: 'intentIdHash = :intentIdHash AND expiresAtMs = :expiresAtMs AND (#status = :issued OR #status = :awaiting)',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':reconcile': 'reconcile_required',
              ':now': now,
              ':intentIdHash': intentIdHash,
              ':expiresAtMs': intent.expiresAtMs,
              ':issued': 'issued',
              ':awaiting': 'awaiting_store',
            },
          } },
          { Update: {
            TableName: this.table,
            Key: { pk: owner, sk: `PLAN_CHANGE_IDEMPOTENCY#${intent.idempotencyHash}` },
            UpdateExpression: 'SET #status = :reconcile',
            ConditionExpression: 'idempotencyHash = :hash AND intentIdHash = :intentIdHash AND intentKeySk = :intentKeySk AND expiresAtMs = :expiresAtMs AND (#status = :issued OR #status = :awaiting)',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':reconcile': 'reconcile_required',
              ':hash': intent.idempotencyHash,
              ':intentIdHash': intentIdHash,
              ':intentKeySk': key.sk,
              ':expiresAtMs': intent.expiresAtMs,
              ':issued': 'issued',
              ':awaiting': 'awaiting_store',
            },
          } },
        ],
      }));
      throw errors.unavailable();
    }
    if (!allowVerificationRecovery &&
        (!this.hasVerifiedPlanChangeBinding() || !this.hasVerifiedSalesAcceptance())) {
      throw errors.unavailable();
    }
    if (allowVerificationRecovery && intent.status === 'issued' && !this.hasVerifiedPlanChangeBinding()) {
      await this.holdUnverifiedIntent(subject, store, intentId, 'intent_binding_unverified');
      throw errors.unavailable();
    }
    const locatorKey = {
      pk: owner,
      sk: `${PLAN_CHANGE_INTENT_ID_PREFIX}${intentIdHash}`,
    };
    const locatorItem = {
      ...locatorKey,
      intentIdHash,
      intentKeySk: key.sk,
      store,
      sourceLookup: head.currentLookup,
      sourceRecordVersion: head.recordVersion,
      targetPlan: intent.targetPlan,
    };
    const locatorResponse = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: locatorKey,
      ConsistentRead: true,
    }));
    const existingLocator = locatorResponse.Item;
    if (existingLocator && (
      existingLocator.intentIdHash !== intentIdHash ||
      existingLocator.intentKeySk !== key.sk ||
      existingLocator.store !== store ||
      existingLocator.sourceLookup !== head.currentLookup ||
      existingLocator.sourceRecordVersion !== head.recordVersion ||
      existingLocator.targetPlan !== intent.targetPlan
    )) {
      throw errors.unavailable();
    }
    if (intent.status === 'reconcile_required') {
      if (!existingLocator) throw errors.unavailable();
      return;
    }
    if (intent.status === 'awaiting_store') {
      if (existingLocator) return;
      try {
        await this.client.send(new TransactWriteCommand({
          TransactItems: [
            { ConditionCheck: {
              TableName: this.table,
              Key: key,
              ConditionExpression: 'intentIdHash = :intentIdHash AND #status = :awaiting AND sourceRecordVersion = :sourceVersion',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':intentIdHash': intentIdHash,
                ':awaiting': 'awaiting_store',
                ':sourceVersion': head.recordVersion,
              },
            } },
            { ConditionCheck: {
              TableName: this.table,
              Key: {
                pk: owner,
                sk: `PLAN_CHANGE_IDEMPOTENCY#${intent.idempotencyHash}`,
              },
              ConditionExpression: 'idempotencyHash = :idempotencyHash AND #status = :awaiting',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':idempotencyHash': intent.idempotencyHash,
                ':awaiting': 'awaiting_store',
              },
            } },
            { Put: {
              TableName: this.table,
              Item: locatorItem,
              ConditionExpression: 'attribute_not_exists(pk)',
            } },
          ],
        }));
      } catch (error) {
        const retry = await this.client.send(new GetCommand({
          TableName: this.table,
          Key: locatorKey,
          ConsistentRead: true,
        }));
        if (retry.Item?.intentIdHash === intentIdHash &&
            retry.Item.intentKeySk === key.sk) return;
        if ([0, 1, 2].some((index) =>
          transactionCancellationCode(error, index) === 'ConditionalCheckFailed',
        )) {
          throw errors.conflict('PLAN_CHANGE_INTENT_UNAVAILABLE');
        }
        throw error;
      }
      return;
    }
    const switchResult = await this.client.send(new GetCommand({
      TableName: this.featureSwitchTable,
      Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
      ConsistentRead: true,
    }));
    const sales = switchResult.Item;
    if (!sales || sales.switch !== 'sales' || sales.state !== 'on') {
      throw errors.notAvailable();
    }
    const salesRevision = sales.revision;
    if (salesRevision !== undefined &&
        (typeof salesRevision !== 'string' || !salesRevision)) throw errors.unavailable();
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Update: {
            TableName: this.table,
            Key: key,
            UpdateExpression: 'SET #status = :awaiting, storeStartedAtMs = :now',
            ConditionExpression: 'intentIdHash = :intentIdHash AND #status = :issued AND expiresAtMs >= :now',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':awaiting': 'awaiting_store',
              ':issued': 'issued',
              ':intentIdHash': intentIdHash,
              ':now': now,
            },
          } },
          { Update: {
            TableName: this.table,
            Key: {
              pk: owner,
              sk: `PLAN_CHANGE_IDEMPOTENCY#${intent.idempotencyHash}`,
            },
            UpdateExpression: 'SET #status = :awaiting',
            ConditionExpression: 'idempotencyHash = :idempotencyHash AND #status = :issued',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':awaiting': 'awaiting_store',
              ':issued': 'issued',
              ':idempotencyHash': intent.idempotencyHash,
            },
          } },
          ...(existingLocator ? [] : [{ Put: {
            TableName: this.table,
            Item: locatorItem,
            ConditionExpression: 'attribute_not_exists(pk)',
          } }]),
          { ConditionCheck: {
            TableName: this.featureSwitchTable,
            Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
            ConditionExpression: salesRevision === undefined
              ? '#switch = :sales AND #state = :on AND attribute_not_exists(revision)'
              : '#switch = :sales AND #state = :on AND revision = :revision',
            ExpressionAttributeNames: { '#switch': 'switch', '#state': 'state' },
            ExpressionAttributeValues: {
              ':sales': 'sales',
              ':on': 'on',
              ...(salesRevision !== undefined ? { ':revision': salesRevision } : {}),
            },
          } },
        ],
      }));
    } catch (error) {
      const salesConditionIndex = existingLocator ? 2 : 3;
      if (transactionCancellationCode(error, salesConditionIndex) === 'ConditionalCheckFailed') {
        throw errors.notAvailable();
      }
      if ([0, 1, ...(existingLocator ? [] : [2])].some((index) =>
        transactionCancellationCode(error, index) === 'ConditionalCheckFailed',
      )) {
        if (!existingLocator) {
          const retry = await this.client.send(new GetCommand({
            TableName: this.table,
            Key: locatorKey,
            ConsistentRead: true,
          }));
          if (retry.Item?.intentIdHash === intentIdHash &&
              retry.Item.intentKeySk === key.sk) return;
        }
        throw errors.conflict('PLAN_CHANGE_INTENT_UNAVAILABLE');
      }
      throw error;
    }
  }

  private async readPurchase(
    item: Record<string, unknown>,
    migrationAudit?: PurchaseMigrationAudit,
    validatedReference?: string,
    migrationProof?: PurchaseMigrationProof,
  ): Promise<PurchaseReference> {
    const store = stores.find((candidate) => candidate === item.store);
    if (!store) throw errors.unavailable();
    if (item.referenceCiphertext instanceof Uint8Array) {
      const reference = validatedReference ?? await this.cipher.decrypt(item.referenceCiphertext);
      if (!validPurchaseReference(store, reference)) throw errors.unavailable();
      if (item.purchaseLookup === undefined &&
          typeof item.pk === 'string' && typeof item.sk === 'string') {
        await this.updatePurchaseReference({
          TableName: this.table,
          Key: { pk: item.pk, sk: item.sk },
          UpdateExpression: 'SET purchaseLookup = :lookup',
          ConditionExpression: 'referenceCiphertext = :ciphertext AND attribute_not_exists(#reference) AND attribute_not_exists(purchaseLookup) AND #store = :store',
          ExpressionAttributeNames: { '#store': 'store', '#reference': 'reference' },
          ExpressionAttributeValues: {
            ':ciphertext': item.referenceCiphertext,
            ':lookup': this.billing.purchaseLookup(store, reference),
            ':store': store,
          },
        }, migrationAudit, store, 'add_lookup', migrationProof);
      }
      return { store, reference };
    }
    if (typeof item.reference === 'string' && validPurchaseReference(store, item.reference) &&
        typeof item.pk === 'string' && typeof item.sk === 'string') {
      const previousLookup = item.purchaseLookup;
      if (previousLookup !== undefined &&
          (typeof previousLookup !== 'string' ||
           previousLookup !== this.billing.purchaseLookup(store, item.reference))) throw errors.unavailable();
      const referenceCiphertext = await this.cipher.encrypt(item.reference);
      await this.updatePurchaseReference({
        TableName: this.table,
        Key: { pk: item.pk, sk: item.sk },
        UpdateExpression: 'SET referenceCiphertext = :ciphertext, purchaseLookup = :lookup REMOVE #reference',
        ConditionExpression: `attribute_not_exists(referenceCiphertext) AND #reference = :reference AND #store = :store AND ${previousLookup === undefined ? 'attribute_not_exists(purchaseLookup)' : 'purchaseLookup = :previousLookup'}`,
        ExpressionAttributeNames: { '#reference': 'reference', '#store': 'store' },
        ExpressionAttributeValues: {
          ':ciphertext': referenceCiphertext,
          ':lookup': this.billing.purchaseLookup(store, item.reference),
          ':reference': item.reference,
          ':store': store,
          ...(previousLookup !== undefined ? { ':previousLookup': previousLookup } : {}),
        },
      }, migrationAudit, store, 'encrypt_reference', migrationProof);
      return { store, reference: item.reference };
    }
    throw errors.unavailable();
  }

  private async updatePurchaseReference(
    update: NonNullable<NonNullable<TransactWriteCommandInput['TransactItems']>[number]['Update']>,
    audit: PurchaseMigrationAudit | undefined,
    store: Store,
    operation: 'add_lookup' | 'encrypt_reference',
    proof: PurchaseMigrationProof | undefined,
  ): Promise<void> {
    if (!audit) {
      await this.client.send(new UpdateCommand(update));
      return;
    }
    const now = Date.now();
    if (!isUuid(audit.runId) || !Number.isSafeInteger(audit.retainUntilMs) ||
        audit.retainUntilMs <= now || !proof || proof.store !== store) throw errors.unavailable();
    const sameItem = update.Key?.pk === proof.pk && update.Key?.sk === proof.sk;
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { Update: update },
        { Put: {
          TableName: this.table,
          Item: {
            pk: 'AUDIT#purchase-migration', sk: `${now}#${randomUUID()}`,
            runId: audit.runId, store, operation, occurredAtMs: now,
            ttlAt: Math.floor(audit.retainUntilMs / 1000) + 1,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        } },
        ...(sameItem ? [] : [{ ConditionCheck: {
          TableName: this.table,
          Key: { pk: proof.pk, sk: proof.sk },
          ConditionExpression: proof.referenceCiphertext
            ? '#store = :store AND purchaseLookup = :lookup AND referenceCiphertext = :ciphertext AND attribute_not_exists(#reference)'
            : '#store = :store AND purchaseLookup = :lookup AND #reference = :reference AND attribute_not_exists(referenceCiphertext)',
          ExpressionAttributeNames: { '#store': 'store', '#reference': 'reference' },
          ExpressionAttributeValues: {
            ':store': store, ':lookup': proof.lookup,
            ...(proof.referenceCiphertext
              ? { ':ciphertext': proof.referenceCiphertext }
              : { ':reference': proof.reference }),
          },
        } }]),
      ],
    }));
  }

  private async refreshRecord(
    item: Record<string, unknown>,
    verified: VerifiedPurchase | undefined,
    head?: StoreHead,
  ): Promise<void> {
    if (!verified) throw errors.unavailable();
    const now = Date.now();
    const state = verified.state;
    const expiresAt = verified.expiresAt;
    const purchaseDate = verified.purchaseDate;
    const productId = verified.productId;
    const ttlRequired = state === 'canceled' || state === 'billing_issue' ||
      state === 'expired' || state === 'revoked';
    const ttlAt = ttlRequired
      ? Math.floor((verified.revokedAt ?? expiresAt) / 1000) + RETENTION_SECONDS
      : undefined;
    const unchanged = item.state === state &&
      item.expiresAt === expiresAt &&
      item.purchaseDate === purchaseDate &&
      item.productId === productId &&
      (ttlRequired ? item.ttlAt === ttlAt : item.ttlAt === undefined);
    const headUnchanged = !head || (ttlRequired ? head.ttlAt === ttlAt : head.ttlAt === undefined);
    if (unchanged && headUnchanged) return;

    const values: Record<string, unknown> = {
      ':state': state,
      ':expiresAt': expiresAt,
      ':purchaseDate': purchaseDate,
      ':verifiedAt': now,
      ':recordVersion': randomUUID(),
    };
    const setProduct = ', productId = :productId';
    values[':productId'] = productId;
    const ttlExpression = ttlRequired ? ', ttlAt = :ttlAt' : '';
    if (ttlAt !== undefined) values[':ttlAt'] = ttlAt;
    const previousVersion = typeof item.recordVersion === 'string' ? item.recordVersion : undefined;
    if (previousVersion !== undefined) values[':previousVersion'] = previousVersion;
    const update = {
      TableName: this.table,
      Key: { pk: item.pk, sk: item.sk },
      UpdateExpression: `SET #state = :state, expiresAt = :expiresAt, purchaseDate = :purchaseDate, verifiedAt = :verifiedAt, recordVersion = :recordVersion${setProduct}${ttlExpression}${ttlRequired ? '' : ' REMOVE ttlAt'}`,
      ConditionExpression: previousVersion === undefined
        ? 'attribute_exists(pk) AND attribute_not_exists(recordVersion)'
        : 'attribute_exists(pk) AND recordVersion = :previousVersion',
      ExpressionAttributeNames: { '#state': 'state' },
      ExpressionAttributeValues: values,
    };
    if (!head) {
      await this.client.send(new UpdateCommand(update));
      return;
    }
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        ...(!unchanged ? [{ Update: update }] : []),
        { Update: {
          TableName: this.table,
          Key: { pk: item.pk, sk: `${HEAD_PREFIX}${head.store}` },
          UpdateExpression: ttlRequired
            ? 'SET ttlAt = :ttlAt, recordVersion = :nextVersion'
            : 'SET recordVersion = :nextVersion REMOVE ttlAt',
          ConditionExpression: 'recordVersion = :previousVersion AND currentLookup = :currentLookup',
          ExpressionAttributeValues: {
            ':nextVersion': randomUUID(),
            ':previousVersion': head.recordVersion,
            ':currentLookup': head.currentLookup,
            ...(ttlAt !== undefined ? { ':ttlAt': ttlAt } : {}),
          },
        } },
      ],
    }));
  }
}
