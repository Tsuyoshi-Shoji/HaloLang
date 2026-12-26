import { createHmac, sign } from 'node:crypto';
import { Environment, SignedDataVerifier } from '@apple/app-store-server-library';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { errors } from '../domain/api-error.js';

export type PaidPlan = 'standard' | 'premium';
export type Plan = 'free' | PaidPlan;
export type Store = 'apple' | 'google';
export type Products = Readonly<Record<PaidPlan, string>>;
export type PurchaseReference = { readonly store: Store; readonly reference: string };
export type PurchaseState =
  | 'active'
  | 'grace'
  | 'canceled'
  | 'billing_issue'
  | 'expired'
  | 'revoked';
export type NextPlanChange =
  | { readonly status: 'unknown' | 'none' }
  | {
      readonly status: 'scheduled';
      readonly plan: PaidPlan;
      readonly effectiveAtMs: number;
    };
export type VerifiedPurchase = {
  readonly plan: PaidPlan;
  readonly reference: string;
  readonly productId: string;
  readonly purchaseDate: number;
  readonly expiresAt: number;
  readonly state: PurchaseState;
  readonly entitled: boolean;
  readonly revokedAt?: number;
  readonly acknowledgeProduct?: string;
  readonly replacesReference?: string;
  readonly nextChange?: NextPlanChange;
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
  readonly notificationAudience?: string;
  readonly notificationServiceAccountEmail?: string;
};

export type VerifiedStoreNotification = {
  readonly store: Store;
  readonly id: string;
  readonly reference?: string;
};

export interface AppleStoreDataVerifier {
  verifyTransaction(signedData: string): Promise<unknown>;
  verifyRenewalInfo(signedData: string): Promise<unknown>;
  verifyNotification(signedData: string): Promise<unknown>;
}

export interface GooglePushTokenVerifier {
  verify(token: string, audience: string, serviceAccountEmail: string): Promise<boolean>;
}

export const stores = ['apple', 'google'] as const;
export const paidPlans = ['standard', 'premium'] as const;

export function storeForPlatform(platform: unknown): Store | undefined {
  if (platform === 'ios') return 'apple';
  if (platform === 'android') return 'google';
  return undefined;
}

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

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

class SignedAppleDataVerifier implements AppleStoreDataVerifier {
  private readonly verifier: SignedDataVerifier;

  constructor(
    roots: Buffer[],
    sandbox: boolean,
    bundleId: string,
    appAppleId?: number,
  ) {
    this.verifier = new SignedDataVerifier(
      roots,
      true,
      sandbox ? Environment.SANDBOX : Environment.PRODUCTION,
      bundleId,
      appAppleId,
    );
  }

  verifyTransaction(signedData: string): Promise<unknown> {
    return this.verifier.verifyAndDecodeTransaction(signedData);
  }

  verifyRenewalInfo(signedData: string): Promise<unknown> {
    return this.verifier.verifyAndDecodeRenewalInfo(signedData);
  }

  verifyNotification(signedData: string): Promise<unknown> {
    return this.verifier.verifyAndDecodeNotification(signedData);
  }
}

class GoogleOidcPushTokenVerifier implements GooglePushTokenVerifier {
  async verify(token: string, audience: string, serviceAccountEmail: string): Promise<boolean> {
    try {
      const { payload } = await jwtVerify(token, googleJwks, {
        audience,
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        algorithms: ['RS256'],
      });
      return payload.email === serviceAccountEmail && payload.email_verified === true;
    } catch (error) {
      if (error instanceof TypeError) throw errors.unavailable();
      return false;
    }
  }
}

function appleRootCertificates(value: unknown): Buffer[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Invalid Apple root certificates.');
  return value.map((certificate) => {
    if (typeof certificate !== 'string' ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(certificate)) {
      throw new Error('Invalid Apple root certificate.');
    }
    const decoded = Buffer.from(certificate, 'base64');
    if (decoded.length === 0 || decoded[0] !== 0x30) throw new Error('Invalid Apple root certificate.');
    return decoded;
  });
}

function requiredHttpsUrl(value: unknown): string {
  const parsed = new URL(required(value));
  if (parsed.protocol !== 'https:') throw new Error('Invalid billing notification audience.');
  return parsed.toString();
}

function requiredEmail(value: unknown): string {
  const email = required(value);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Invalid billing notification service account.');
  }
  return email;
}

function requiredPositiveInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('Invalid Apple app ID.');
  }
  return value;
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
    private readonly appleVerifier?: AppleStoreDataVerifier,
    private readonly googlePushTokenVerifier?: GooglePushTokenVerifier,
  ) {}

  static fromSecret(secret: string): StoreBilling {
    const config = record(JSON.parse(secret));
    const binding = required(config?.bindingSecret);
    if (Buffer.byteLength(binding) < 32) throw new Error('Invalid billing binding secret.');
    const apple = record(config?.apple);
    const google = record(config?.google);
    if (!apple && !google) throw new Error('No billing storefront configured.');
    const appleConfig = apple && {
      ...storeConfig(apple),
      issuer: required(apple.issuer),
      keyId: required(apple.keyId),
      sandbox: apple.sandbox === true,
    };
    const notificationAudience = google?.notificationAudience;
    const notificationServiceAccountEmail = google?.notificationServiceAccountEmail;
    if (Boolean(notificationAudience) !== Boolean(notificationServiceAccountEmail)) {
      throw new Error('Incomplete Google notification configuration.');
    }
    const googleConfig = google && {
      ...storeConfig(google),
      clientEmail: required(google.clientEmail),
      allowTestPurchases: google.allowTestPurchases === true,
      ...(notificationAudience && notificationServiceAccountEmail
        ? {
          notificationAudience: requiredHttpsUrl(notificationAudience),
          notificationServiceAccountEmail: requiredEmail(notificationServiceAccountEmail),
        }
        : {}),
    };
    const appleVerifier = apple && appleConfig
      ? new SignedAppleDataVerifier(
        appleRootCertificates(apple.rootCertificates),
        appleConfig.sandbox,
        appleConfig.appId,
        appleConfig.sandbox ? undefined : requiredPositiveInteger(apple.appAppleId),
      )
      : undefined;
    const googlePushTokenVerifier = googleConfig?.notificationAudience
      ? new GoogleOidcPushTokenVerifier()
      : undefined;
    return new StoreBilling(
      binding,
      appleConfig,
      googleConfig,
      fetch,
      appleVerifier,
      googlePushTokenVerifier,
    );
  }

  catalog(store: Store): Products | undefined {
    return (store === 'apple' ? this.apple : this.google)?.products;
  }

  accountBinding(subject: string): string {
    const hex = createHmac('sha256', this.bindingSecret).update(`store-account:${subject}`).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  }

  purchaseLookup(store: Store, reference: string): string {
    return createHmac('sha256', this.bindingSecret)
      .update(`purchase-reference:${store}:${reference}`)
      .digest('hex');
  }

  async verify(subject: string, purchase: PurchaseReference): Promise<VerifiedPurchase | undefined> {
    if (!validPurchaseReference(purchase.store, purchase.reference)) throw errors.validation();
    const account = this.accountBinding(subject);
    return purchase.store === 'apple'
      ? this.verifyApple(account, purchase.reference)
      : this.verifyGoogle(account, purchase.reference);
  }

  async verifyAppleNotification(signedPayload: string): Promise<VerifiedStoreNotification> {
    if (!this.appleVerifier) throw errors.unavailable();
    let payload: Record<string, unknown> | undefined;
    try {
      payload = record(await this.appleVerifier.verifyNotification(signedPayload));
    } catch {
      throw errors.unauthenticated();
    }
    if (typeof payload?.notificationUUID !== 'string' ||
        payload.notificationUUID.length === 0 || payload.notificationUUID.length > 128) {
      throw errors.validation();
    }
    const data = record(payload.data);
    if (!data) {
      if (payload.notificationType === 'TEST') return { store: 'apple', id: payload.notificationUUID };
      throw errors.unavailable();
    }
    const signedTransaction = data.signedTransactionInfo;
    if (signedTransaction !== undefined && typeof signedTransaction !== 'string') {
      throw errors.unavailable();
    }
    if (typeof signedTransaction === 'string') {
      let transaction: Record<string, unknown> | undefined;
      try {
        transaction = record(await this.appleVerifier.verifyTransaction(signedTransaction));
      } catch {
        throw errors.unauthenticated();
      }
      const reference = transaction?.originalTransactionId;
      if (typeof reference !== 'string' || !validPurchaseReference('apple', reference)) {
        throw errors.validation();
      }
      return { store: 'apple', id: payload.notificationUUID, reference };
    }
    const signedRenewal = data.signedRenewalInfo;
    if (signedRenewal !== undefined && typeof signedRenewal !== 'string') {
      throw errors.unavailable();
    }
    if (typeof signedRenewal === 'string') {
      let renewal: Record<string, unknown> | undefined;
      try {
        renewal = record(await this.appleVerifier.verifyRenewalInfo(signedRenewal));
      } catch {
        throw errors.unauthenticated();
      }
      const reference = renewal?.originalTransactionId;
      if (typeof reference !== 'string' || !validPurchaseReference('apple', reference)) {
        throw errors.validation();
      }
      return { store: 'apple', id: payload.notificationUUID, reference };
    }
    if (payload.notificationType === 'TEST') return { store: 'apple', id: payload.notificationUUID };
    throw errors.unavailable();
  }

  async verifyGoogleNotification(
    authorization: string | undefined,
    body: unknown,
  ): Promise<VerifiedStoreNotification> {
    const config = this.google;
    const verifier = this.googlePushTokenVerifier;
    if (!config?.notificationAudience || !config.notificationServiceAccountEmail || !verifier) {
      throw errors.unavailable();
    }
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization ?? '');
    const token = match?.[1];
    if (!token) throw errors.unauthenticated();
    if (!await verifier.verify(token, config.notificationAudience, config.notificationServiceAccountEmail)) {
      throw errors.unauthenticated();
    }
    const envelope = record(body);
    const message = record(envelope?.message);
    const messageId = message?.messageId;
    const encoded = message?.data;
    if (typeof messageId !== 'string' || messageId.length === 0 || messageId.length > 128 ||
        typeof encoded !== 'string' || encoded.length === 0) throw errors.validation();
    const decoded = Buffer.from(encoded, 'base64');
    if (decoded.length === 0 || decoded.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
      throw errors.validation();
    }
    let notification: Record<string, unknown> | undefined;
    try {
      notification = record(JSON.parse(decoded.toString('utf8')));
    } catch {
      throw errors.validation();
    }
    if (!notification || notification.packageName !== config.appId) throw errors.validation();
    const subscriptionValue = notification.subscriptionNotification;
    const voidedValue = notification.voidedPurchaseNotification;
    const testValue = notification.testNotification;
    if ([subscriptionValue, voidedValue, testValue, notification.oneTimeProductNotification]
      .filter((value) => value !== undefined).length !== 1) {
      throw errors.validation();
    }
    const subscription = record(subscriptionValue);
    const voided = record(voidedValue);
    const reference = subscription?.purchaseToken ?? voided?.purchaseToken;
    if (record(testValue)) {
      return { store: 'google', id: messageId };
    }
    if (typeof reference !== 'string' || !validPurchaseReference('google', reference)) {
      throw errors.validation();
    }
    return { store: 'google', id: messageId, reference };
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
    const verifier = this.appleVerifier;
    if (!config) return undefined;
    if (!verifier) throw errors.unavailable();
    const now = Math.floor(Date.now() / 1000);
    const token = jwt({ alg: 'ES256', kid: config.keyId, typ: 'JWT' }, {
      iss: config.issuer, aud: 'appstoreconnect-v1', iat: now, exp: now + 300, bid: config.appId,
    }, config.privateKey, 'SHA256');
    const origin = config.sandbox ? 'https://api.storekit-sandbox.apple.com' : 'https://api.storekit.apple.com';
    const transactionResponse = await this.get(new URL(`/inApps/v1/transactions/${reference}`, origin), token);
    if (!transactionResponse) return undefined;
    if (typeof transactionResponse.signedTransactionInfo !== 'string') throw errors.unavailable();
    let originalTransaction: Record<string, unknown> | undefined;
    try {
      originalTransaction = record(await verifier.verifyTransaction(transactionResponse.signedTransactionInfo));
    } catch {
      throw errors.unavailable();
    }
    const originalReference = originalTransaction?.originalTransactionId;
    const environment = config.sandbox ? 'Sandbox' : 'Production';
    if (originalTransaction?.transactionId !== reference ||
        originalTransaction.bundleId !== config.appId ||
        originalTransaction.environment !== environment ||
        typeof originalReference !== 'string' ||
        !validPurchaseReference('apple', originalReference)) throw errors.unavailable();
    const response = await this.get(new URL(`/inApps/v1/subscriptions/${originalReference}`, origin), token);
    if (!response) return undefined;
    if (response.bundleId !== config.appId || response.environment !== environment ||
        !Array.isArray(response.data)) throw errors.unavailable();
    let best: VerifiedPurchase | undefined;
    for (const group of array(response.data)) {
      for (const item of array(record(group)?.lastTransactions)) {
        const status = record(item);
        if (!status || ![1, 2, 3, 4, 5].includes(Number(status.status))) continue;
        if (typeof status.signedTransactionInfo !== 'string') throw errors.unavailable();
        let transaction: Record<string, unknown> | undefined;
        try {
          transaction = record(await verifier.verifyTransaction(status.signedTransactionInfo));
        } catch {
          throw errors.unavailable();
        }
        if (!transaction) throw errors.unavailable();
        if (transaction.bundleId !== config.appId || transaction.environment !== environment ||
            typeof transaction.appAccountToken !== 'string' ||
            transaction.appAccountToken.toLowerCase() !== account ||
            typeof transaction.originalTransactionId !== 'string' ||
            transaction.originalTransactionId !== originalReference ||
            !validPurchaseReference('apple', transaction.originalTransactionId) ||
            typeof transaction.purchaseDate !== 'number' ||
            typeof transaction.expiresDate !== 'number') continue;
        const plan = paidPlans.find((candidate) => config.products[candidate] === transaction.productId);
        if (!plan) continue;
        const revokedAt = typeof transaction.revocationDate === 'number'
          ? transaction.revocationDate
          : undefined;
        const statusCode = Number(status.status);
        let expiresAt = transaction.expiresDate;
        if (statusCode === 4) {
          if (typeof status.signedRenewalInfo !== 'string') throw errors.unavailable();
          let graceExpiry: unknown;
          try {
            graceExpiry = record(await verifier.verifyRenewalInfo(status.signedRenewalInfo))?.gracePeriodExpiresDate;
          } catch {
            throw errors.unavailable();
          }
          if (typeof graceExpiry !== 'number' || !Number.isSafeInteger(graceExpiry) || graceExpiry <= 0) {
            throw errors.unavailable();
          }
          expiresAt = graceExpiry;
        }
        const state: PurchaseState = statusCode === 5 || revokedAt !== undefined
          ? 'revoked'
          : statusCode === 2 || expiresAt <= Date.now()
            ? 'expired'
            : statusCode === 3
              ? 'billing_issue'
              : statusCode === 4
                ? 'grace'
                : 'active';
        const candidate: VerifiedPurchase = {
          plan,
          reference: transaction.originalTransactionId,
          productId: String(transaction.productId),
          purchaseDate: transaction.purchaseDate,
          expiresAt,
          state,
          entitled: (state === 'active' || state === 'grace') && expiresAt > Date.now(),
          ...(revokedAt !== undefined ? { revokedAt } : {}),
        };
        if (!best ||
            (candidate.entitled && !best.entitled) ||
            (candidate.entitled === best.entitled && candidate.plan === 'premium' && best.plan !== 'premium') ||
            (candidate.entitled === best.entitled && candidate.plan === best.plan &&
              candidate.expiresAt > best.expiresAt)) best = candidate;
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
        ![
          'SUBSCRIPTION_STATE_ACTIVE',
          'SUBSCRIPTION_STATE_CANCELED',
          'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
          'SUBSCRIPTION_STATE_ON_HOLD',
          'SUBSCRIPTION_STATE_PAUSED',
          'SUBSCRIPTION_STATE_EXPIRED',
        ]
          .some((value) => value === response.subscriptionState) ||
        record(response.externalAccountIdentifiers)?.obfuscatedExternalAccountId !== account) return undefined;
    if (typeof response.startTime !== 'string' || !Number.isFinite(Date.parse(response.startTime))) {
      throw errors.unavailable();
    }
    const acknowledgment = response.acknowledgementState;
    if (acknowledgment !== 'ACKNOWLEDGEMENT_STATE_PENDING' &&
        acknowledgment !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED') throw errors.unavailable();
    const linkedReference = response.linkedPurchaseToken;
    if (linkedReference !== undefined &&
        (typeof linkedReference !== 'string' ||
         !validPurchaseReference('google', linkedReference) ||
         linkedReference === reference)) throw errors.unavailable();
    let best: VerifiedPurchase | undefined;
    for (const item of array(response.lineItems)) {
      const line = record(item);
      if (typeof line?.expiryTime !== 'string' || !Number.isFinite(Date.parse(line.expiryTime))) continue;
      const plan = paidPlans.find((candidate) => config.products[candidate] === line.productId);
      if (!plan) continue;
      const expiresAt = Date.parse(line.expiryTime);
      const state: PurchaseState = response.subscriptionState === 'SUBSCRIPTION_STATE_EXPIRED' ||
          expiresAt <= Date.now()
        ? 'expired'
        : response.subscriptionState === 'SUBSCRIPTION_STATE_ON_HOLD' ||
            response.subscriptionState === 'SUBSCRIPTION_STATE_PAUSED'
          ? 'billing_issue'
          : response.subscriptionState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
            ? 'grace'
            : response.subscriptionState === 'SUBSCRIPTION_STATE_CANCELED'
              ? 'canceled'
              : 'active';
      const entitled = ['active', 'grace', 'canceled'].includes(state) && expiresAt > Date.now();
      const candidate: VerifiedPurchase = {
        plan,
        reference,
        productId: String(line.productId),
        purchaseDate: Date.parse(response.startTime),
        expiresAt,
        state,
        entitled,
        ...(typeof linkedReference === 'string' ? { replacesReference: linkedReference } : {}),
        ...(entitled && acknowledgment === 'ACKNOWLEDGEMENT_STATE_PENDING'
          ? { acknowledgeProduct: config.products[plan] }
          : {}),
      };
      if (!best ||
          (candidate.entitled && !best.entitled) ||
          (candidate.entitled === best.entitled && candidate.plan === 'premium' && best.plan !== 'premium') ||
          (candidate.entitled === best.entitled && candidate.plan === best.plan &&
            candidate.expiresAt > best.expiresAt)) best = candidate;
    }
    return best;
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
