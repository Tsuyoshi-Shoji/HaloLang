import { generateKeyPairSync } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { StoreBilling } from '../src/integrations/store-billing.js';

const products = { standard: 'halolang.standard', premium: 'halolang.premium' };
const appId = 'com.halolang.halolang';
const subject = 'test-subject';

it('uses the Apple response for current entitlement and refuses cross-account, expired, or revoked purchases', async () => {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fetcher = vi.fn<typeof fetch>();
  const billing = new StoreBilling('test-binding-secret', {
    products, appId, privateKey, issuer: 'issuer', keyId: 'key', sandbox: false,
  }, undefined, fetcher);
  const reference = { store: 'apple', reference: '12345' } as const;
  const base = {
    bundleId: appId, productId: products.standard, originalTransactionId: reference.reference,
    appAccountToken: billing.accountBinding(subject).toUpperCase(),
    environment: 'Production', expiresDate: Date.now() + 60_000,
  };
  const reply = (overrides = {}, status = 1) => {
    const body = Buffer.from(JSON.stringify({ ...base, ...overrides })).toString('base64url');
    fetcher.mockResolvedValueOnce(Response.json({
      bundleId: appId, environment: 'Production',
      data: [{ lastTransactions: [{ status, signedTransactionInfo: `header.${body}.signature` }] }],
    }));
  };
  reply();
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({ plan: 'standard' });
  const [url, options] = fetcher.mock.calls[0] ?? [];
  expect(String(url)).toBe('https://api.storekit.apple.com/inApps/v1/subscriptions/12345');
  expect(options?.redirect).toBe('error');
  reply();
  await expect(billing.verify('other-subject', reference)).resolves.toBeUndefined();
  reply({ revocationDate: Date.now() });
  await expect(billing.verify(subject, reference)).resolves.toBeUndefined();
  reply({ expiresDate: 1 });
  await expect(billing.verify(subject, reference)).resolves.toBeUndefined();
});

it('rechecks Google status, binds the purchase, and acknowledges only the verified product', async () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fetcher = vi.fn<typeof fetch>();
  const billing = new StoreBilling('test-binding-secret', undefined, {
    products, appId, privateKey, clientEmail: 'test@example.test', allowTestPurchases: false,
  }, fetcher);
  const reference = { store: 'google', reference: 'opaque+/==' } as const;
  const active = {
    externalAccountIdentifiers: { obfuscatedExternalAccountId: billing.accountBinding(subject) },
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    lineItems: [{ productId: products.premium, expiryTime: new Date(Date.now() + 60_000).toISOString() }],
  };
  fetcher.mockResolvedValueOnce(Response.json({ access_token: 'oauth', expires_in: 3600 }));
  fetcher.mockResolvedValueOnce(Response.json(active));
  const verified = await billing.verify(subject, reference);
  expect(verified).toMatchObject({ plan: 'premium', acknowledgeProduct: products.premium });
  if (!verified) throw new Error('Expected verified purchase.');
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await billing.acknowledge(verified);
  expect(String(fetcher.mock.calls[2]?.[0])).toContain('halolang.premium/tokens/opaque%2B%2F%3D%3D:acknowledge');
  fetcher.mockResolvedValueOnce(Response.json({ ...active, subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }));
  await expect(billing.verify(subject, reference)).resolves.toBeUndefined();
  fetcher.mockResolvedValueOnce(Response.json(active));
  await expect(billing.verify('other-subject', reference)).resolves.toBeUndefined();
});
