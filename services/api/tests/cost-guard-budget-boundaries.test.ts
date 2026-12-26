import { describe, expect, it } from 'vitest';
import { costGuardKey } from '../src/integrations/cost-guard-ledger.js';
import { CostGuardPricing } from '../src/integrations/cost-guard-pricing.js';
import { MemoryCostGuardStore, type GuardKey, type GuardStore } from '../src/repositories/cost-guard-store.js';

const counts = { paidMembers: 100, premiumMembers: 10, trialStarts: 5 };
const hour = 3_600_000;

function fixture(initial = Date.UTC(2026, 11, 15, 12)) {
  let now = initial;
  const memory = new MemoryCostGuardStore();
  const pricing = new CostGuardPricing(memory, () => now);
  return {
    memory, pricing,
    get now() { return now; },
    set now(value: number) { now = value; },
  };
}

describe('原価予算の読取と更新の境界', () => {
  it('予算読取中に鮮度期限を超えた場合は採用しない', async () => {
    const f = fixture();
    await f.pricing.calculateBudget(counts);
    f.now += 26 * hour - 1;
    const delayed: GuardStore = {
      read: async <T extends object>(key: GuardKey) => {
        const result = await f.memory.read<T>(key);
        f.now += 2;
        return result;
      },
      transact: (action) => f.memory.transact(action),
    };
    await expect(new CostGuardPricing(delayed, () => f.now).budget())
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
  });

  it('予算読取中に月が変わった場合は前月の予算を返さない', async () => {
    const f = fixture(Date.UTC(2026, 11, 31, 14, 59, 59));
    await f.pricing.calculateBudget(counts);
    const delayed: GuardStore = {
      read: async <T extends object>(key: GuardKey) => {
        const result = await f.memory.read<T>(key);
        f.now += 1_000;
        return result;
      },
      transact: (action) => f.memory.transact(action),
    };
    await expect(new CostGuardPricing(delayed, () => f.now).budget())
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
  });

  it('遅延した古い計算は後着しても新しい予算を上書きしない', async () => {
    const f = fixture();
    let release!: () => void;
    let observed!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const read = new Promise<void>((resolve) => { observed = resolve; });
    let delayedOnce = false;
    const delayed: GuardStore = {
      read: (key) => f.memory.read(key),
      transact: (action) => f.memory.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const result = await tx.get<T>(key);
          if (!delayedOnce && key.pk.startsWith('COST_GUARD#BUDGET#')) {
            delayedOnce = true;
            observed();
            await wait;
          }
          return result;
        },
      })),
    };
    const old = new CostGuardPricing(delayed, () => f.now).calculateBudget(counts);
    await read;
    f.now += 1;
    const latest = await f.pricing.calculateBudget({ ...counts, paidMembers: 200 });
    release();
    await expect(old).rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.memory.read(costGuardKey('BUDGET#2026-12'))).toMatchObject(latest);
  });

  it('同時刻の異なる集計は優劣不明として拒否する', async () => {
    const f = fixture();
    const first = await f.pricing.calculateBudget(counts);
    await expect(f.pricing.calculateBudget(counts)).resolves.toEqual(first);
    await expect(f.pricing.calculateBudget({ ...counts, paidMembers: 200 }))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(await f.pricing.budget()).toMatchObject(first);
  });

  it.each([
    { initial: Date.UTC(2026, 11, 31, 14, 59, 59), advance: 1_000 },
    { initial: Date.UTC(2026, 11, 15, 12), advance: -1 },
    { initial: Date.UTC(2026, 11, 15, 12), advance: 26 * hour + 1 },
  ])('予算更新の読取中の月変更・時計後退・長時間遅延では保存しない %#', async ({ initial, advance }) => {
    const f = fixture(initial);
    const delayed: GuardStore = {
      read: (key) => f.memory.read(key),
      transact: (action) => f.memory.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const result = await tx.get<T>(key);
          f.now += advance;
          return result;
        },
      })),
    };
    await expect(new CostGuardPricing(delayed, () => f.now).calculateBudget(counts))
      .rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
    expect(await f.memory.read(costGuardKey('BUDGET#2026-12'))).toBeUndefined();
  });

  it('読取中に呼出元が入力を変えても計算値と記録を一致させる', async () => {
    const f = fixture();
    const input = { ...counts };
    const mutating: GuardStore = {
      read: (key) => f.memory.read(key),
      transact: (action) => f.memory.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const result = await tx.get<T>(key);
          input.paidMembers = 200;
          return result;
        },
      })),
    };
    const result = await new CostGuardPricing(mutating, () => f.now).calculateBudget(input);
    expect(result).toMatchObject({ ...counts, monthMicroyen: 97_080_000_000 });
    expect(await f.pricing.budget()).toMatchObject(result);
  });
});
