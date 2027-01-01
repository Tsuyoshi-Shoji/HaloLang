import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { guardInteger, guardUnavailable, type GuardDevice } from '../domain/cost-guard.js';
import type { GuardStore } from '../repositories/cost-guard-store.js';
import { GuardCallPermitIssuer, GuardCallPermitVerifier } from './cost-guard-call-permit.js';
import { CostGuardCalls, type GuardCallPricing } from './cost-guard-calls.js';
import { costGuardKey } from './cost-guard-ledger.js';
import { CostGuardSwitches } from './cost-guard-switches.js';

export const closedTestPricingKey = costGuardKey('CLOSED_TEST_PRICING');
export function closedTestGrantKey(deviceId: string) {
  return costGuardKey('CLOSED_TEST_ANDROID#' + createHash('sha256').update(deviceId).digest('hex'));
}

// 中継には公開鍵だけを渡し、開始許可を発行する権限を持たせない。
export function closedTestGuard(store: GuardStore, verifier: GuardCallPermitVerifier,
  leaseMs: number, stopMarginMs: number) {
  const entitlement = {
    async premium(device: GuardDevice) {
      if (device.platform !== 'android') throw guardUnavailable();
      const grant = await store.read<{ enabled: boolean; expiresAtMs: number }>(closedTestGrantKey(device.deviceId));
      const now = Date.now();
      const allowed = grant?.enabled === true && guardInteger(grant.expiresAtMs, 1) > now;
      return { entitled: allowed, expiresAtMs: allowed ? grant.expiresAtMs : now, verifiedAtMs: now };
    },
  };
  const calls = new CostGuardCalls(store, {
    entitlement, switches: new CostGuardSwitches(store), leaseMs, stopMarginMs, permitVerifier: verifier,
    pricing: async () => {
      const price = await store.read<GuardCallPricing>(closedTestPricingKey);
      if (!price?.budget || price.budget.dayMicroyen > price.budget.monthMicroyen) throw guardUnavailable();
      return price;
    },
  });
  return {
    calls, verifier,
    entitlement: async (device: GuardDevice) => {
      const grant = await entitlement.premium(device);
      return { ...grant, plan: grant.entitled ? 'premium' as const : 'free' as const };
    },
  };
}

/** 検証Lambdaだけで使用。設定の値やパーサーの例外をログに残さない。 */
export function closedTestPermitService(store: GuardStore, secret: string) {
  try {
    const settings = JSON.parse(secret) as Record<string, unknown>;
    const { keyId, privateKeyPem, leaseMs, stopMarginMs } = settings;
    if (typeof keyId !== 'string' || typeof privateKeyPem !== 'string' ||
        typeof leaseMs !== 'number' || typeof stopMarginMs !== 'number') throw guardUnavailable();
    const privateKey = createPrivateKey(privateKeyPem);
    const issuer = new GuardCallPermitIssuer(keyId, privateKey);
    const verifier = new GuardCallPermitVerifier([{ keyId, publicKey: createPublicKey(privateKey) }]);
    const { calls } = closedTestGuard(store, verifier, leaseMs, stopMarginMs);
    return { calls, issuer };
  } catch {
    throw new Error('配布用通話の開始許可設定が不正です。');
  }
}
