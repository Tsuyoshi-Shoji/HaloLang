import { expect, it, vi } from 'vitest';
import {
  getBillingEntitlement,
  issuePlanChangeIntent,
  markPlanChangeAwaitingStore,
  registerStorePurchase,
  type AuthenticatedDevice,
} from '../src/handlers/plan-change-intents.js';
import type { SubscriptionRepository } from '../src/repositories/subscription-repository.js';

const device: AuthenticatedDevice = {
  deviceId: '57f26d92-1b14-4c80-a591-d085c7d26629',
  platform: 'ios',
  expiresAt: Date.now() + 60_000,
};

function setup() {
  const repository = {
    entitlementForPlatform: vi.fn().mockResolvedValue({
      store: 'apple',
      plan: 'free',
      purchaseState: 'none',
      entitled: false,
      expiresAtMs: null,
      nextChange: { status: 'none' },
    }),
    issuePlanChangeIntent: vi.fn().mockResolvedValue({
      intentId: 'issued-intent',
      status: 'issued',
      expiresAtMs: Date.now() + 60_000,
    }),
    markPlanChangeAwaitingStore: vi.fn().mockResolvedValue(undefined),
    salesOpen: vi.fn().mockResolvedValue(true),
    register: vi.fn().mockResolvedValue(undefined),
  } as unknown as SubscriptionRepository;
  return repository;
}

it('entitlement は認証済み platform と device ID から対象ストアを解決する', async () => {
  const repository = setup();

  await expect(getBillingEntitlement(repository, device)).resolves.toMatchObject({
    store: 'apple',
    purchaseState: 'none',
    nextChange: { status: 'none' },
  });
  expect(repository.entitlementForPlatform).toHaveBeenCalledWith(
    device.deviceId,
    device.platform,
  );
});

it('変更許可は認証済み端末・platform と冪等キーから発行する', async () => {
  const repository = setup();

  await issuePlanChangeIntent(
    repository,
    device,
    { targetPlan: 'premium' },
    'idempotency-key-123456',
  );
  expect(repository.issuePlanChangeIntent).toHaveBeenCalledWith(
    device.deviceId,
    'ios',
    'premium',
    'idempotency-key-123456',
  );
});

it('購入登録は購入元ストアを認証済み platform とともに repository に渡す', async () => {
  const repository = setup();

  await registerStorePurchase(repository, device, {
    store: 'apple',
    reference: '12345',
    intentId: 'issued-intent-id',
  });
  expect(repository.salesOpen).toHaveBeenCalledOnce();
  expect(repository.register).toHaveBeenCalledWith(
    device.deviceId,
    { store: 'apple', reference: '12345' },
    true,
    'apple',
    'issued-intent-id',
  );
});

it('認証済み platform と一致しない購入ストアは repository に渡さない', async () => {
  const repository = setup();

  await expect(registerStorePurchase(
    repository,
    { ...device, platform: 'android' },
    { store: 'apple', reference: '12345' },
  )).rejects.toMatchObject({ statusCode: 403 });
  expect(repository.register).not.toHaveBeenCalled();
});

it('ストア画面起動前に、認証端末の許可を awaiting_store に遷移する', async () => {
  const repository = setup();

  await markPlanChangeAwaitingStore(
    repository,
    device,
    { intentId: 'issued-intent-id' },
  );
  expect(repository.markPlanChangeAwaitingStore).toHaveBeenCalledWith(
    device.deviceId,
    'ios',
    'issued-intent-id',
  );
});

it('local device は entitlement・購入登録・intent 発行で商用権利を得ない', async () => {
  const repository = setup();
  const localDevice = { ...device, platform: 'local' as const };

  await expect(getBillingEntitlement(repository, localDevice))
    .rejects.toMatchObject({ statusCode: 403 });
  await expect(issuePlanChangeIntent(
    repository,
    localDevice,
    { targetPlan: 'premium' },
    'idempotency-key-123456',
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(markPlanChangeAwaitingStore(
    repository,
    localDevice,
    { intentId: 'issued-intent-id' },
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(registerStorePurchase(repository, localDevice, {
    store: 'apple',
    reference: '12345',
  })).rejects.toMatchObject({ statusCode: 403 });
  expect(repository.issuePlanChangeIntent).not.toHaveBeenCalled();
  expect(repository.markPlanChangeAwaitingStore).not.toHaveBeenCalled();
  expect(repository.register).not.toHaveBeenCalled();
});
