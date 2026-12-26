import { generateKeyPairSync } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  StoreBilling,
  type AppleStoreDataVerifier,
  type GooglePushTokenVerifier,
} from '../src/integrations/store-billing.js';

const products = { standard: 'halolang.standard', premium: 'halolang.premium' };
const appId = 'app.halolang.mobile';
const subject = 'test-subject';

function decodePayload(value: string): unknown {
  const payload = value.split('.')[1];
  if (!payload) throw new Error('Missing test payload.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

const appleVerifier: AppleStoreDataVerifier = {
  verifyTransaction: async (signedData) => decodePayload(signedData),
  verifyRenewalInfo: async (signedData) => decodePayload(signedData),
  verifyNotification: async (signedData) => decodePayload(signedData),
};

it('uses the Apple response for current entitlement and refuses cross-account, expired, or revoked purchases', async () => {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fetcher = vi.fn<typeof fetch>();
  const billing = new StoreBilling('test-binding-secret', {
    products, appId, privateKey, issuer: 'issuer', keyId: 'key', sandbox: false,
  }, undefined, fetcher, appleVerifier);
  const reference = { store: 'apple', reference: '12345' } as const;
  const base = {
    bundleId: appId, productId: products.standard, originalTransactionId: reference.reference,
    appAccountToken: billing.accountBinding(subject).toUpperCase(),
    environment: 'Production', purchaseDate: Date.now() - 60_000, expiresDate: Date.now() + 60_000,
  };
  const reply = (overrides = {}, status = 1) => {
    const body = Buffer.from(JSON.stringify({ ...base, ...overrides })).toString('base64url');
    const original = Buffer.from(JSON.stringify({ ...base, transactionId: reference.reference }))
      .toString('base64url');
    fetcher.mockResolvedValueOnce(Response.json({ signedTransactionInfo: `header.${original}.signature` }));
    fetcher.mockResolvedValueOnce(Response.json({
      bundleId: appId, environment: 'Production',
      data: [{ lastTransactions: [{ status, signedTransactionInfo: `header.${body}.signature` }] }],
    }));
  };
  reply();
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    plan: 'standard', productId: products.standard, state: 'active', entitled: true,
    purchaseDate: base.purchaseDate,
  });

  const [url, options] = fetcher.mock.calls[0] ?? [];
  expect(String(url)).toBe('https://api.storekit.apple.com/inApps/v1/transactions/12345');
  expect(String(fetcher.mock.calls[1]?.[0])).toBe('https://api.storekit.apple.com/inApps/v1/subscriptions/12345');
  expect(options?.redirect).toBe('error');
  reply();
  await expect(billing.verify('other-subject', reference)).resolves.toBeUndefined();
  reply({ originalTransactionId: '54321' });
  await expect(billing.verify(subject, reference)).resolves.toBeUndefined();
  reply({ revocationDate: Date.now() });
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    state: 'revoked', entitled: false,
  });
  reply({ expiresDate: 1 });
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    state: 'expired', entitled: false,
  });
});

it('Apple の猶予期限を検証できない場合は旧期限で失効させず、復旧後に再照会できる', async () => {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fetcher = vi.fn<typeof fetch>();
  const billing = new StoreBilling('test-binding-secret', {
    products, appId, privateKey, issuer: 'issuer', keyId: 'key', sandbox: false,
  }, undefined, fetcher, appleVerifier);
  const reference = { store: 'apple', reference: '12345' } as const;
  const signed = (value: object) =>
    `header.${Buffer.from(JSON.stringify(value)).toString('base64url')}.signature`;
  const transaction = {
    bundleId: appId, environment: 'Production', transactionId: '12345',
    originalTransactionId: '12345', productId: products.standard,
    appAccountToken: billing.accountBinding(subject),
    purchaseDate: Date.now() - 120_000, expiresDate: Date.now() - 60_000,
  };
  const reply = (renewal: object) => {
    fetcher.mockResolvedValueOnce(Response.json({ signedTransactionInfo: signed(transaction) }));
    fetcher.mockResolvedValueOnce(Response.json({
      bundleId: appId, environment: 'Production',
      data: [{ lastTransactions: [{
        status: 4, signedTransactionInfo: signed(transaction), signedRenewalInfo: signed(renewal),
      }] }],
    }));
  };
  for (const gracePeriodExpiresDate of [undefined, null, 0, -1, 1.5, '123', Number.MAX_SAFE_INTEGER + 1]) {
    reply({ gracePeriodExpiresDate });
    await expect(billing.verify(subject, reference)).rejects.toMatchObject({ statusCode: 503 });
  }
  const gracePeriodExpiresDate = Date.now() + 60_000;
  reply({ gracePeriodExpiresDate });
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    state: 'grace', entitled: true, expiresAt: gracePeriodExpiresDate,
  });
  reply({ gracePeriodExpiresDate: Date.now() - 1 });
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    state: 'expired', entitled: false,
  });
});

it('Apple の更新取引 ID を署名済み元取引 ID に正規化する', async () => {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fetcher = vi.fn<typeof fetch>();
  const billing = new StoreBilling('test-binding-secret', {
    products, appId, privateKey, issuer: 'issuer', keyId: 'key', sandbox: false,
  }, undefined, fetcher, appleVerifier);
  const signed = (data: object) =>
    `header.${Buffer.from(JSON.stringify(data)).toString('base64url')}.signature`;
  const transaction = {
    bundleId: appId, environment: 'Production', transactionId: '67890',
    originalTransactionId: '12345', productId: products.standard,
    appAccountToken: billing.accountBinding(subject),
    purchaseDate: Date.now() - 60_000, expiresDate: Date.now() + 60_000,
  };
  const latest = { ...transaction, transactionId: '99999', purchaseDate: transaction.purchaseDate + 1000 };
  fetcher.mockResolvedValueOnce(Response.json({ signedTransactionInfo: signed(transaction) }));
  fetcher.mockResolvedValueOnce(Response.json({
    bundleId: appId, environment: 'Production',
    data: [{ lastTransactions: [{ status: 1, signedTransactionInfo: signed(latest) }] }],
  }));
  await expect(billing.verify(subject, { store: 'apple', reference: '67890' }))
    .resolves.toMatchObject({ reference: '12345', purchaseDate: latest.purchaseDate, entitled: true });
  expect(String(fetcher.mock.calls[1]?.[0])).toContain('/subscriptions/12345');
});

it('verifies Apple notification JWS before extracting the original transaction ID', async () => {
  const verifier: AppleStoreDataVerifier = {
    verifyTransaction: vi.fn(async () => ({ originalTransactionId: '12345' })),
    verifyRenewalInfo: vi.fn(async () => ({ originalTransactionId: '12345' })),
    verifyNotification: vi.fn(async () => ({
      notificationUUID: 'notification-1',
      data: { signedTransactionInfo: 'signed-transaction' },
    })),
  };
  const billing = new StoreBilling(
    'test-binding-secret',
    { products, appId, privateKey: 'unused', issuer: 'issuer', keyId: 'key', sandbox: true },
    undefined,
    fetch,
    verifier,
  );

  await expect(billing.verifyAppleNotification('signed-payload')).resolves.toEqual({
    store: 'apple',
    id: 'notification-1',
    reference: '12345',
  });
  expect(verifier.verifyNotification).toHaveBeenCalledWith('signed-payload');
  expect(verifier.verifyTransaction).toHaveBeenCalledWith('signed-transaction');

  vi.mocked(verifier.verifyNotification).mockRejectedValueOnce(new Error('Invalid signature.'));
  await expect(billing.verifyAppleNotification('tampered-payload'))
    .rejects.toMatchObject({ statusCode: 401 });
});

it('Apple の参照不明な通知は完了扱いにせず TEST 通知のみ許可する', async () => {
  const verifier: AppleStoreDataVerifier = {
    verifyTransaction: vi.fn(),
    verifyRenewalInfo: vi.fn(),
    verifyNotification: vi.fn(),
  };
  const billing = new StoreBilling('test-binding-secret', undefined, undefined, fetch, verifier);
  vi.mocked(verifier.verifyNotification)
    .mockResolvedValueOnce({ notificationUUID: 'notice-1', notificationType: 'REFUND' })
    .mockResolvedValueOnce({ notificationUUID: 'notice-2', notificationType: 'DID_RENEW', data: {} })
    .mockResolvedValueOnce({ notificationUUID: 'notice-3', data: {} })
    .mockResolvedValueOnce({ notificationUUID: 'test-1', notificationType: 'TEST' })
    .mockResolvedValueOnce({ notificationUUID: 'test-2', notificationType: 'TEST', data: {} });

  for (let i = 0; i < 3; i++) {
    await expect(billing.verifyAppleNotification('signed-payload'))
      .rejects.toMatchObject({ statusCode: 503 });
  }
  await expect(billing.verifyAppleNotification('signed-payload'))
    .resolves.toEqual({ store: 'apple', id: 'test-1' });
  await expect(billing.verifyAppleNotification('signed-payload'))
    .resolves.toEqual({ store: 'apple', id: 'test-2' });
});

it('verifies the Google Pub/Sub OIDC identity and restricts notification package and purchase token', async () => {
  const verifier: GooglePushTokenVerifier = {
    verify: vi.fn(async () => true),
  };
  const billing = new StoreBilling(
    'test-binding-secret',
    undefined,
    {
      products, appId, privateKey: 'unused', clientEmail: 'test@example.test',
      allowTestPurchases: false,
      notificationAudience: 'https://api.example.test/v1/billing/notifications/google',
      notificationServiceAccountEmail: 'push@example.test',
    },
    fetch,
    undefined,
    verifier,
  );
  const purchaseToken = 'opaque+/==';
  const body = {
    message: {
      messageId: 'google-message-1',
      data: Buffer.from(JSON.stringify({
        packageName: appId,
        subscriptionNotification: { purchaseToken, subscriptionId: products.premium },
      })).toString('base64'),
    },
  };

  await expect(billing.verifyGoogleNotification('Bearer header.payload.signature', body))
    .resolves.toEqual({ store: 'google', id: 'google-message-1', reference: purchaseToken });
  expect(verifier.verify).toHaveBeenCalledWith(
    'header.payload.signature',
    'https://api.example.test/v1/billing/notifications/google',
    'push@example.test',
  );

  vi.mocked(verifier.verify).mockResolvedValueOnce(false);
  await expect(billing.verifyGoogleNotification('Bearer header.payload.signature', body))
    .rejects.toMatchObject({ statusCode: 401 });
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
    startTime: new Date(Date.now() - 60_000).toISOString(),
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    lineItems: [{ productId: products.premium, expiryTime: new Date(Date.now() + 60_000).toISOString() }],
  };
  fetcher.mockResolvedValueOnce(Response.json({ access_token: 'oauth', expires_in: 3600 }));
  fetcher.mockResolvedValueOnce(Response.json(active));
  const verified = await billing.verify(subject, reference);
  expect(verified).toMatchObject({
    plan: 'premium', acknowledgeProduct: products.premium, purchaseDate: Date.parse(active.startTime),
  });
  if (!verified) throw new Error('Expected verified purchase.');
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await billing.acknowledge(verified);
  expect(String(fetcher.mock.calls[2]?.[0])).toContain('halolang.premium/tokens/opaque%2B%2F%3D%3D:acknowledge');
  fetcher.mockResolvedValueOnce(Response.json({ ...active, subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }));
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    state: 'expired', entitled: false,
  });
  fetcher.mockResolvedValueOnce(Response.json(active));
  await expect(billing.verify('other-subject', reference)).resolves.toBeUndefined();
});

it('Google の次回更新時変更は旧プランの権利を維持し、新トークンを保存対象にする', async () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fetcher = vi.fn<typeof fetch>();
  const billing = new StoreBilling('test-binding-secret', undefined, {
    products, appId, privateKey, clientEmail: 'test@example.test', allowTestPurchases: false,
  }, fetcher);
  const reference = { store: 'google', reference: 'replacement-token' } as const;
  const base = {
    externalAccountIdentifiers: { obfuscatedExternalAccountId: billing.accountBinding(subject) },
    startTime: new Date(Date.now() - 60_000).toISOString(),
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    linkedPurchaseToken: 'old-token',
  };
  fetcher.mockResolvedValueOnce(Response.json({ access_token: 'oauth', expires_in: 3600 }));
  fetcher.mockResolvedValueOnce(Response.json({
    ...base,
    lineItems: [
      {
        productId: products.premium, expiryTime: new Date(Date.now() + 60_000).toISOString(),
        deferredItemReplacement: { productId: products.standard },
      },
      { productId: products.standard },
    ],
  }));
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    plan: 'premium', entitled: true, reference: 'replacement-token',
    acknowledgeProduct: products.premium, replacesReference: 'old-token',
  });

  fetcher.mockResolvedValueOnce(Response.json({
    ...base,
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    lineItems: [
      { productId: products.premium, expiryTime: new Date(Date.now() - 60_000).toISOString() },
      { productId: products.standard, expiryTime: new Date(Date.now() + 60_000).toISOString() },
    ],
  }));
  await expect(billing.verify(subject, reference)).resolves.toMatchObject({
    plan: 'standard', entitled: true, reference: 'replacement-token',
  });
  fetcher.mockResolvedValueOnce(Response.json({
    ...base,
    linkedPurchaseToken: 'replacement-token',
    lineItems: [{ productId: products.premium, expiryTime: new Date(Date.now() + 60_000).toISOString() }],
  }));
  await expect(billing.verify(subject, reference)).rejects.toMatchObject({ statusCode: 503 });
});

it('Apple の不正な取引情報は更新情報や TEST 通知へ代替せず拒否する', async () => {
  const verifier: AppleStoreDataVerifier = {
    verifyTransaction: vi.fn(),
    verifyRenewalInfo: vi.fn().mockResolvedValue({ originalTransactionId: '12345' }),
    verifyNotification: vi.fn()
      .mockResolvedValueOnce({
        notificationUUID: 'notice', data: { signedTransactionInfo: null, signedRenewalInfo: 'renewal' },
      })
      .mockResolvedValueOnce({
        notificationUUID: 'test', notificationType: 'TEST', data: { signedRenewalInfo: 42 },
      })
      .mockResolvedValueOnce({ notificationUUID: 'notice', data: { signedRenewalInfo: 'renewal' } }),
  };
  const billing = new StoreBilling('test-binding-secret', undefined, undefined, fetch, verifier);
  await expect(billing.verifyAppleNotification('payload')).rejects.toMatchObject({ statusCode: 503 });
  await expect(billing.verifyAppleNotification('payload')).rejects.toMatchObject({ statusCode: 503 });
  expect(verifier.verifyRenewalInfo).not.toHaveBeenCalled();
  await expect(billing.verifyAppleNotification('payload')).resolves.toEqual({
    store: 'apple', id: 'notice', reference: '12345',
  });
});

it('Google の複数種類または不正な TEST 通知を完了扱いせず、通常通知を維持する', async () => {
  const verifier: GooglePushTokenVerifier = { verify: vi.fn().mockResolvedValue(true) };
  const billing = new StoreBilling('test-binding-secret', undefined, {
    products, appId, privateKey: 'unused', clientEmail: 'test@example.test',
    allowTestPurchases: false,
    notificationAudience: 'https://api.example.test/v1/billing/notifications/google',
    notificationServiceAccountEmail: 'push@example.test',
  }, fetch, undefined, verifier);
  const body = (payload: object) => ({
    message: {
      messageId: 'message',
      data: Buffer.from(JSON.stringify({ packageName: appId, ...payload })).toString('base64'),
    },
  });
  for (const payload of [
    { testNotification: true },
    { testNotification: {}, subscriptionNotification: {} },
    { testNotification: {}, voidedPurchaseNotification: { purchaseToken: 'voided' } },
    { testNotification: {}, oneTimeProductNotification: {} },
    { subscriptionNotification: { purchaseToken: 'one' }, voidedPurchaseNotification: { purchaseToken: 'two' } },
  ]) {
    await expect(billing.verifyGoogleNotification('Bearer header.payload.signature', body(payload)))
      .rejects.toMatchObject({ statusCode: 400 });
  }
  await expect(billing.verifyGoogleNotification('Bearer header.payload.signature', body({ testNotification: {} })))
    .resolves.toEqual({ store: 'google', id: 'message' });
  for (const key of ['subscriptionNotification', 'voidedPurchaseNotification']) {
    await expect(billing.verifyGoogleNotification('Bearer header.payload.signature',
      body({ [key]: { purchaseToken: 'token' } })))
      .resolves.toEqual({ store: 'google', id: 'message', reference: 'token' });
  }
});
