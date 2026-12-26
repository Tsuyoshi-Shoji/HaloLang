import { QueryCommand, TransactWriteCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { StoreBilling, type Store, type VerifiedPurchase } from '../src/integrations/store-billing.js';
import type {
  PlanChangeIntentCipher, PurchaseReferenceCipher,
} from '../src/integrations/purchase-reference-cipher.js';
import { SubscriptionRepository } from '../src/repositories/subscription-repository.js';

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';

function setup(store: Store, previous: VerifiedPurchase | undefined | Error, hasHead = false) {
  const billing = new StoreBilling('test-binding-secret'.repeat(2));
  const currentReference = store === 'apple' ? '12345' : 'current-token';
  const previousReference = store === 'apple' ? '67890' : 'previous-token';
  const current: VerifiedPurchase = {
    plan: 'standard', reference: currentReference, productId: 'standard',
    purchaseDate: 2000, expiresAt: 5000, state: 'active', entitled: true,
    ...(store === 'google' ? { acknowledgeProduct: 'standard' } : {}),
  };
  vi.spyOn(billing, 'verify').mockImplementation(async (_subject, purchase) => {
    if (purchase.reference === currentReference) return current;
    if (purchase.reference !== previousReference) throw new Error('unexpected reference');
    if (previous instanceof Error) throw previous;
    return previous;
  });
  const acknowledge = vi.spyOn(billing, 'acknowledge').mockResolvedValue();
  const cipher: PurchaseReferenceCipher & PlanChangeIntentCipher = {
    encrypt: vi.fn(async (value) => Buffer.from(`enc:${value}`)),
    decrypt: vi.fn(async (value) => Buffer.from(value).toString().slice(4)),
    encryptIntentToken: vi.fn(async (value) => Buffer.from(value)),
    decryptIntentToken: vi.fn(async (value) => Buffer.from(value).toString()),
  };
  const items: Record<string, unknown>[] = [
    { pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#${store}#standard`, store,
      referenceCiphertext: Buffer.from(`enc:${currentReference}`),
      purchaseLookup: billing.purchaseLookup(store, currentReference), purchaseDate: 2000 },
    { pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#${store}#premium`, store,
      referenceCiphertext: Buffer.from(`enc:${previousReference}`),
      purchaseLookup: billing.purchaseLookup(store, previousReference), purchaseDate: 1000 },
  ];
  if (hasHead) items.push({
    pk: `OWNER#device:${subject}`, sk: `SUBSCRIPTION#HEAD#${store}`, store,
    currentLookup: billing.purchaseLookup(store, previousReference), purchaseDate: 1000,
    recordVersion: 'head-version',
  });
  const send = vi.fn(async (command: unknown) => {
    if (command instanceof QueryCommand) return { Items: items };
    if (command instanceof TransactWriteCommand) return {};
    throw new Error('unexpected command');
  });
  const repository = new SubscriptionRepository(
    billing, 'subscriptions', cipher, { send } as unknown as DynamoDBDocumentClient,
  );
  return { repository, billing, acknowledge, send, items, currentReference, previousReference };
}

const expired: VerifiedPurchase = {
  plan: 'premium', reference: '67890', productId: 'premium',
  purchaseDate: 1000, expiresAt: 1500, state: 'expired', entitled: false,
};

it.each(['apple', 'google'] as const)(
  '%s: 販売停止中の復元は別の登録済み購入を検証できなければ確定しない',
  async (store) => {
    for (const hasHead of [false, true]) {
      for (const previous of [undefined, new Error('store unavailable'),
        { ...expired, purchaseDate: Number.NaN }, { ...expired, plan: 'standard' as const }]) {
        const { repository, billing, acknowledge, send, currentReference, previousReference } =
          setup(store, previous, hasHead);
        await expect(repository.register(subject, { store, reference: currentReference }, false, store))
          .rejects.toThrow();
        expect(billing.verify).toHaveBeenCalledWith(subject, { store, reference: previousReference });
        expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
        expect(acknowledge).not.toHaveBeenCalled();
      }
    }
  },
);

it.each(['apple', 'google'] as const)(
  '%s: 別購入の失効を検証できれば販売停止中・販売状態不明でも復元できる',
  async (store) => {
    for (const salesOpen of [false, undefined]) {
      const old = { ...expired, reference: store === 'apple' ? '67890' : 'previous-token' };
      const { repository, acknowledge, send, currentReference } = setup(store, old);
      await expect(repository.register(subject, { store, reference: currentReference }, salesOpen, store))
        .resolves.toBeUndefined();
      expect(send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(true);
      expect(acknowledge).toHaveBeenCalledOnce();
    }
  },
);

it('別購入が有効なら復元を確定せず、確定競合でも acknowledge しない', async () => {
  const active = { ...expired, state: 'active' as const, entitled: true };
  const blocked = setup('apple', active);
  await expect(blocked.repository.register(subject, {
    store: 'apple', reference: blocked.currentReference,
  }, false, 'apple')).rejects.toMatchObject({ statusCode: 503 });
  expect(blocked.send.mock.calls.some(([command]) => command instanceof TransactWriteCommand)).toBe(false);
  expect(blocked.acknowledge).not.toHaveBeenCalled();

  const conflict = setup('google', { ...expired, reference: 'previous-token' });
  conflict.send.mockImplementation(async (command: unknown) => {
    if (command instanceof QueryCommand) return { Items: conflict.items };
    if (command instanceof TransactWriteCommand) throw new Error('transaction conflict');
    throw new Error('unexpected command');
  });
  await expect(conflict.repository.register(subject, {
    store: 'google', reference: conflict.currentReference,
  }, false, 'google')).rejects.toThrow('transaction conflict');
  expect(conflict.acknowledge).not.toHaveBeenCalled();
});
