import { createHmac, sign } from 'node:crypto';
import { errors } from '../domain/api-error.js';

export type PaidPlan = 'standard' | 'premium';
export type Plan = 'free' | PaidPlan;
export type Store = 'apple' | 'google';
export type Products = Readonly<Record<PaidPlan, string>>;
export type PurchaseReference = { readonly store: Store; readonly reference: string };
export type VerifiedPurchase = {
  readonly plan: PaidPlan;
  readonly reference: string;
  readonly acknowledgeProduct?: string;
};

type StoreConfig = {
  readonly products: Products;
  readonly appId: string;
  readonly privateKey: string;
};
type AppleConfig = StoreConfig & {
  readonly issuer: string;
  readonly keyId: string;
  readonly sandbox: boolean;
};
type GoogleConfig = StoreConfig & {
  readonly clientEmail: string;
  readonly allowTestPurchases: boolean;
};

export const stores = ['apple', 'google'] as const;
export const paidPlans = ['standard', 'premium'] as const;

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function required(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw new Error('Invalid billing configuration.');
  return value;
}

function storeConfig(input: Record<string, unknown>): StoreConfig {
  const standard = required(record(input.products)?.standard);
  const premium = required(record(input.products)?.premium);
  if (standard === premium || ![standard, premium].every((id) => /^[\w.-]+$/.test(id))) {
    throw new Error('Invalid store product configuration.');
  }
  return { products: { standard, premium }, appId: required(input.appId), privateKey: required(input.privateKey) };
}

function jwt(headers: object, claims: object, key: string, algorithm: 'RSA-SHA256' | 'SHA256'): string {
  const encode = (input: object) => Buffer.from(JSON.stringify(input)).toString('base64url');
  const input = `${encode(headers)}.${encode(claims)}`;
  const signature = sign(algorithm, Buffer.from(input),
    algorithm === 'SHA256' ? { key, dsaEncoding: 'ieee-p1363' } : key);
  return `${input}.${signature.toString('base64url')}`;
}

function storeJws(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || value.split('.').length !== 3) throw errors.unavailable();
  const payload = value.split('.')[1];
  if (!payload) throw errors.unavailable();
  const decoded = record(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
  if (!decoded) throw errors.unavailable();
  return decoded;
}

export function validPurchaseReference(store: Store, reference: string): boolean {
  return store === 'apple' ? /^\d{1,32}$/.test(reference) : /^[A-Za-z0-9._~+/=-]{1,4096}$/.test(reference);
}

export class StoreBilling {
  private googleToken?: { value: string; expiresAt: number };
  private googleRefresh: Promise<string> | undefined;

  constructor(
    private readonly bindingSecret: string,
    private readonly apple?: AppleConfig,
    private readonly google?: GoogleConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  static fromSecret(secret: string): StoreBilling {
    const config = record(JSON.parse(secret));
    const binding = required(config?.bindingSecret);
    if (Buffer.byteLength(binding) < 32) throw new Error('Invalid billing binding secret.');
    const apple = record(config?.apple);
    const google = record(config?.google);
    if (!apple && !google) throw new Error('No billing storefront configured.');
    return new StoreBilling(binding, apple && {
      ...storeConfig(apple),
      issuer: required(apple.issuer),
      keyId: required(apple.keyId),
      sandbox: apple.sandbox === true,
    }, google && {
      ...storeConfig(google),
      clientEmail: required(google.clientEmail),
      allowTestPurchases: google.allowTestPurchases === true,
    });
  }

  catalog(store: Store): Products | undefined {
    return (store === 'apple' ? this.apple : this.google)?.products;
  }

  accountBinding(subject: string): string {
    const hex = createHmac('sha256', this.bindingSecret).update(`store-account:${subject}`).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  }

  async verify(subject: string, purchase: PurchaseReference): Promise<VerifiedPurchase | undefined> {
    if (!validPurchaseReference(purchase.store, purchase.reference)) throw errors.validation();
    const account = this.accountBinding(subject);
    return purchase.store === 'apple'
      ? this.verifyApple(account, purchase.reference)
      : this.verifyGoogle(account, purchase.reference);
  }

  private async get(url: URL, accessToken: string): Promise<Record<string, unknown> | undefined> {
    const response = await this.fetcher(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 404 || response.status === 410) return undefined;
    if (!response.ok) throw errors.unavailable();
    const body = record(await response.json());
    if (!body) throw errors.unavailable();
    return body;
  }

  private async verifyApple(account: string, reference: string): Promise<VerifiedPurchase | undefined> {
    const config = this.apple;
    if (!config) return undefined;
    const now = Math.floor(Date.now() / 1000);
    const token = jwt({ alg: 'ES256', kid: config.keyId, typ: 'JWT' }, {
      iss: config.issuer, aud: 'appstoreconnect-v1', iat: now, exp: now + 300, bid: config.appId,
    }, config.privateKey, 'SHA256');
    const origin = config.sandbox ? 'https://api.storekit-sandbox.apple.com' : 'https://api.storekit.apple.com';
    const response = await this.get(new URL(`/inApps/v1/subscriptions/${reference}`, origin), token);
    if (!response) return undefined;
    const environment = config.sandbox ? 'Sandbox' : 'Production';
    if (response.bundleId !== config.appId || response.environment !== environment ||
        !Array.isArray(response.data)) throw errors.unavailable();
    let best: VerifiedPurchase | undefined;
    for (const group of array(response.data)) {
      for (const item of array(record(group)?.lastTransactions)) {
        const status = record(item);
        if (status?.status !== 1 && status?.status !== 4) continue;
        // クライアントの JWS は受け取らず、Apple 固定 HTTPS エンドポイントの応答だけを読む。
        const transaction = storeJws(status.signedTransactionInfo);
        if (transaction.bundleId !== config.appId || transaction.environment !== environment ||
            transaction.revocationDate !== undefined ||
            typeof transaction.appAccountToken !== 'string' ||
            transaction.appAccountToken.toLowerCase() !== account ||
            typeof transaction.originalTransactionId !== 'string' ||
            !validPurchaseReference('apple', transaction.originalTransactionId)) continue;
        const expires = status.status === 4
          ? storeJws(status.signedRenewalInfo).gracePeriodExpiresDate
          : transaction.expiresDate;
        if (typeof expires !== 'number' || expires <= Date.now()) continue;
        const plan = paidPlans.find((candidate) => config.products[candidate] === transaction.productId);
        if (plan && best?.plan !== 'premium') {
          best = { plan, reference: transaction.originalTransactionId };
        }
      }
    }
    return best;
  }

  private async verifyGoogle(account: string, reference: string): Promise<VerifiedPurchase | undefined> {
    const config = this.google;
    if (!config) return undefined;
    const access = await this.googleAccessToken(config);
    const base = `/androidpublisher/v3/applications/${encodeURIComponent(config.appId)}/purchases`;
    const response = await this.get(new URL(
      `${base}/subscriptionsv2/tokens/${encodeURIComponent(reference)}`,
      'https://androidpublisher.googleapis.com',
    ), access);
    if (!response || (response.testPurchase && !config.allowTestPurchases) ||
        !['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_CANCELED', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD']
          .some((value) => value === response.subscriptionState) ||
        record(response.externalAccountIdentifiers)?.obfuscatedExternalAccountId !== account) return undefined;
    const acknowledgment = response.acknowledgementState;
    if (acknowledgment !== 'ACKNOWLEDGEMENT_STATE_PENDING' &&
        acknowledgment !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED') throw errors.unavailable();
    let best: PaidPlan | undefined;
    for (const item of array(response.lineItems)) {
      const line = record(item);
      if (typeof line?.expiryTime !== 'string' || !(Date.parse(line.expiryTime) > Date.now())) continue;
      const plan = paidPlans.find((candidate) => config.products[candidate] === line.productId);
      if (plan && best !== 'premium') best = plan;
    }
    return best && {
      plan: best,
      reference,
      ...(acknowledgment === 'ACKNOWLEDGEMENT_STATE_PENDING'
        ? { acknowledgeProduct: config.products[best] } : {}),
    };
  }

  async acknowledge(purchase: VerifiedPurchase): Promise<void> {
    const config = this.google;
    if (!purchase.acknowledgeProduct || !config) return;
    const app = encodeURIComponent(config.appId);
    const product = encodeURIComponent(purchase.acknowledgeProduct);
    const token = encodeURIComponent(purchase.reference);
    const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${app}/purchases/subscriptions/${product}/tokens/${token}:acknowledge`;
    const response = await this.fetcher(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await this.googleAccessToken(config)}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw errors.unavailable();
  }

  private async googleAccessToken(config: GoogleConfig): Promise<string> {
    if (this.googleToken && this.googleToken.expiresAt > Date.now() + 60_000) {
      return this.googleToken.value;
    }
    this.googleRefresh ??= this.fetchGoogleAccessToken(config).finally(() => { this.googleRefresh = undefined; });
    return this.googleRefresh;
  }

  private async fetchGoogleAccessToken(config: GoogleConfig): Promise<string> {
    const url = 'https://oauth2.googleapis.com/token';
    const now = Math.floor(Date.now() / 1000);
    const assertion = jwt({ alg: 'RS256', typ: 'JWT' }, {
      iss: config.clientEmail, scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: url, iat: now, exp: now + 3600,
    }, config.privateKey, 'RSA-SHA256');
    const result = await this.fetcher(url, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (!result.ok) throw errors.unavailable();
    const token = record(await result.json());
    if (typeof token?.access_token !== 'string' || typeof token.expires_in !== 'number') throw errors.unavailable();
    this.googleToken = { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
    return token.access_token;
  }
}
