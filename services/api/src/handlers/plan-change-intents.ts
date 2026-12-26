import { errors } from '../domain/api-error.js';
import type { PurchaseReference, Store } from '../integrations/store-billing.js';
import { storeForPlatform, validPurchaseReference } from '../integrations/store-billing.js';
import type {
  PlanChangeIntent,
  PurchaseEntitlement,
  SubscriptionRepository,
} from '../repositories/subscription-repository.js';

export type AuthenticatedDevice = {
  readonly deviceId: string;
  readonly platform: 'ios' | 'android' | 'local';
  readonly expiresAt: number;
};

function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireCommercialStore(device: AuthenticatedDevice): Store {
  const store = storeForPlatform(device.platform);
  if (!store) {
    if (device.platform === 'local') throw errors.notAvailable();
    throw errors.unavailable();
  }
  return store;
}

export async function getBillingEntitlement(
  repository: Pick<SubscriptionRepository, 'entitlementForPlatform'>,
  device: AuthenticatedDevice,
): Promise<PurchaseEntitlement> {
  if (!isDeviceId(device.deviceId)) throw errors.unauthenticated();
  requireCommercialStore(device);
  return repository.entitlementForPlatform(device.deviceId, device.platform);
}

export async function issuePlanChangeIntent(
  repository: Pick<SubscriptionRepository, 'issuePlanChangeIntent'>,
  device: AuthenticatedDevice,
  body: unknown,
  idempotencyKey: string | undefined,
): Promise<PlanChangeIntent> {
  requireCommercialStore(device);
  if (!isDeviceId(device.deviceId) || !isRecord(body) ||
      Object.keys(body).some((key) => key !== 'targetPlan') ||
      (body.targetPlan !== 'standard' && body.targetPlan !== 'premium') ||
      !idempotencyKey) {
    throw errors.validation();
  }
  return repository.issuePlanChangeIntent(
    device.deviceId,
    device.platform,
    body.targetPlan,
    idempotencyKey,
  );
}

export async function markPlanChangeAwaitingStore(
  repository: Pick<SubscriptionRepository, 'markPlanChangeAwaitingStore'>,
  device: AuthenticatedDevice,
  body: unknown,
): Promise<void> {
  requireCommercialStore(device);
  if (!isDeviceId(device.deviceId) || !isRecord(body) ||
      Object.keys(body).some((key) => key !== 'intentId') ||
      typeof body.intentId !== 'string') {
    throw errors.validation();
  }
  await repository.markPlanChangeAwaitingStore(
    device.deviceId,
    device.platform,
    body.intentId,
  );
}

export async function registerStorePurchase(
  repository: Pick<SubscriptionRepository, 'register' | 'salesOpen'>,
  device: AuthenticatedDevice,
  body: unknown,
): Promise<void> {
  const expectedStore = requireCommercialStore(device);
  if (!isDeviceId(device.deviceId) || !isRecord(body) ||
      Object.keys(body).some((key) =>
        key !== 'store' && key !== 'reference' && key !== 'intentId') ||
      (body.store !== 'apple' && body.store !== 'google') ||
      typeof body.reference !== 'string' ||
      (body.intentId !== undefined && typeof body.intentId !== 'string')) {
    throw errors.validation();
  }
  if (body.store !== expectedStore) throw errors.notAvailable();
  if (!validPurchaseReference(body.store, body.reference)) throw errors.validation();
  const purchase: PurchaseReference = {
    store: body.store,
    reference: body.reference,
  };
  await repository.register(
    device.deviceId,
    purchase,
    await repository.salesOpen(),
    expectedStore,
    typeof body.intentId === 'string' ? body.intentId : undefined,
  );
}
