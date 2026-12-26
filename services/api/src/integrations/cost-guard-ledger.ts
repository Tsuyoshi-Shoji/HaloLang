import {
  CostGuardError, GUARD_RETENTION_MS, type GuardPool, guardInteger, guardUnavailable,
} from '../domain/cost-guard.js';
import type { GuardKey, GuardTransaction } from '../repositories/cost-guard-store.js';

export const costGuardKey = (name: string): GuardKey => ({ pk: `COST_GUARD#${name}`, sk: 'STATE' });
export function guardFingerprint(value: unknown): string {
  const canonical = (entry: unknown): string => {
    if (entry === undefined) return 'null';
    if (Array.isArray(entry)) return `[${entry.map(canonical).join(',')}]`;
    if (entry !== null && typeof entry === 'object') {
      return `{${Object.entries(entry).sort(([a], [b]) => a.localeCompare(b))
        .filter(([, child]) => child !== undefined)
        .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
    }
    if (!['string', 'number', 'boolean'].includes(typeof entry) && entry !== null) throw guardUnavailable();
    if (typeof entry === 'number' && !Number.isFinite(entry)) throw guardUnavailable();
    return JSON.stringify(entry);
  };
  return createHash('sha256').update(canonical(value)).digest('hex');
}
export type GuardCounter = { used: number; held: number };
export type GuardCostLedger = {
  pools: Record<GuardPool, GuardCounter>;
  lastUsedAtMs: number;
  ttlAt?: number;
};
export type GuardBudget = { readonly dayMicroyen: number; readonly monthMicroyen: number };

export function guardCounter(value?: GuardCounter): GuardCounter {
  if (!value) return { used: 0, held: 0 };
  guardInteger(value.used);
  guardInteger(value.held);
  return { used: value.used, held: value.held };
}

export function changeCounter(current: GuardCounter, used: number, held: number): GuardCounter {
  return { used: guardInteger(current.used + used), held: guardInteger(current.held + held) };
}

export async function adjustGuardCost(
  tx: GuardTransaction,
  period: { day: string; month: string },
  pool: GuardPool,
  heldDelta: number,
  usedDelta: number,
  now: number,
  budget?: GuardBudget,
): Promise<void> {
  if (!Number.isSafeInteger(heldDelta) || !Number.isSafeInteger(usedDelta)) throw guardUnavailable();
  for (const [kind, bucket, limit] of [
    ['DAY', period.day, budget?.dayMicroyen],
    ['MONTH', period.month, budget?.monthMicroyen],
  ] as const) {
    const key = costGuardKey(`COST#${kind}#${bucket}`);
    const previous = await tx.get<GuardCostLedger>(key);
    if (previous && (!previous.pools || !Number.isSafeInteger(previous.lastUsedAtMs) ||
        ['free', 'paidChat', 'call', 'base'].some((name) =>
          !previous.pools[name as GuardPool]))) throw guardUnavailable();
    const pools = {
      free: guardCounter(previous?.pools.free),
      paidChat: guardCounter(previous?.pools.paidChat),
      call: guardCounter(previous?.pools.call),
      base: guardCounter(previous?.pools.base),
    };
    pools[pool] = changeCounter(pools[pool], usedDelta, heldDelta);
    const total = Object.values(pools).reduce((sum, counter) => guardInteger(sum + counter.used + counter.held), 0);
    if (heldDelta > 0) {
      if (limit === undefined) throw guardUnavailable();
      guardInteger(limit, 1);
      if (total > limit) {
        const feature = pool === 'call' ? 'call' : pool === 'free' ? 'chatFree' : 'chatPaid';
        throw new CostGuardError('FEATURE_PAUSED', 503, undefined, feature);
      }
    }
    tx.put(key, {
      pools, lastUsedAtMs: now,
      ...(Object.values(pools).some((counter) => counter.held > 0)
        ? {} : { ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000) }),
    });
  }
}

export function monthlyGuardBudget(paidMembers: number, premiumMembers: number, trialStarts: number): number {
  guardInteger(paidMembers);
  guardInteger(premiumMembers);
  guardInteger(trialStarts);
  if (premiumMembers > paidMembers) throw guardUnavailable();
  const assumedYen = 40_000n + BigInt(paidMembers) * 300n + BigInt(premiumMembers) * 720n + BigInt(trialStarts) * 740n;
  const budget = assumedYen * 1_200_000n;
  return guardInteger(Number(budget < 60_000_000_000n ? 60_000_000_000n : budget), 1);
}

export function guardCallCost(milliseconds: number, microyenPerMinute: number): number {
  guardInteger(milliseconds);
  guardInteger(microyenPerMinute, 1);
  return guardInteger(Number((BigInt(milliseconds) * BigInt(microyenPerMinute) + 59_999n) / 60_000n));
}
import { createHash } from 'node:crypto';
