import { GUARD_RETENTION_MS, guardConflict, guardInteger, guardUnavailable, jstPeriod } from '../domain/cost-guard.js';
import type { GuardStore } from '../repositories/cost-guard-store.js';
import type { GuardCallPricing } from './cost-guard-calls.js';
import { costGuardKey, monthlyGuardBudget } from './cost-guard-ledger.js';

export type GuardModelPrice = {
  readonly inputMicroyenPerMillionTokens: number;
  readonly outputMicroyenPerMillionTokens: number;
};
export interface GuardPriceBook {
  readonly revision: string;
  readonly yenPerUsd: 150;
  readonly callMicroyenPerMinute: number;
  readonly callSetupMicroyen: number;
  readonly models: Readonly<Record<string, GuardModelPrice>>;
}
type BudgetRecord = {
  month: string;
  paidMembers: number;
  premiumMembers: number;
  trialStarts: number;
  monthMicroyen: number;
  calculatedAtMs: number;
};
const priceKey = costGuardKey('PRICE_BOOK');

function validatePriceBook(value: Omit<GuardPriceBook, 'revision'>): void {
  if (!value || value.yenPerUsd !== 150 || !value.models || Array.isArray(value.models) ||
      Object.keys(value.models).length === 0 || Object.keys(value.models).length > 40) throw guardUnavailable();
  guardInteger(value.callMicroyenPerMinute, 1);
  guardInteger(value.callSetupMicroyen);
  for (const [model, price] of Object.entries(value.models)) {
    if (!/^[a-zA-Z0-9._/-]{1,100}$/.test(model) || !price) throw guardUnavailable();
    guardInteger(price.inputMicroyenPerMillionTokens, 1);
    guardInteger(price.outputMicroyenPerMillionTokens, 1);
  }
}

export class CostGuardPricing {
  constructor(private readonly store: GuardStore, private readonly clock: () => number = Date.now) {}

  async read(): Promise<GuardPriceBook> {
    const book = await this.store.read<GuardPriceBook>(priceKey);
    if (!book || !book.revision) throw guardUnavailable();
    validatePriceBook(book);
    return book;
  }

  // 管理認証・TOTP 済み主体だけを共通管理境界から渡す。
  async configure(
    book: Omit<GuardPriceBook, 'revision'>, expectedRevision: string | null, actor: string,
  ): Promise<GuardPriceBook> {
    validatePriceBook(book);
    if (!actor || actor === 'auto' || actor.length > 200) throw guardUnavailable();
    const now = guardInteger(this.clock());
    return this.store.transact(async (tx) => {
      const current = await tx.get<GuardPriceBook>(priceKey);
      if ((current?.revision ?? null) !== expectedRevision) throw guardConflict();
      const revision = tx.put(priceKey, book);
      const key = { pk: 'AUDIT#costPricing', sk: `${new Date(now).toISOString()}#${revision}` };
      await tx.get(key);
      tx.put(key, { changedBy: actor, changedAt: new Date(now).toISOString(), reason: 'pricingChange', ...book }, revision);
      return { ...book, revision };
    });
  }

  // 入力数はストア検証済み集計を使う。端末 API からこの操作を公開しない。
  async calculateBudget(
    counts: { paidMembers: number; premiumMembers: number; trialStarts: number },
  ): Promise<BudgetRecord> {
    const snapshot = { ...counts };
    const now = guardInteger(this.clock());
    const month = jstPeriod(now).month;
    const monthMicroyen = monthlyGuardBudget(snapshot.paidMembers, snapshot.premiumMembers, snapshot.trialStarts);
    return this.store.transact(async (tx) => {
      const key = costGuardKey(`BUDGET#${month}`);
      const current = await tx.get<BudgetRecord>(key);
      if (current) {
        guardInteger(current.calculatedAtMs);
        if (current.month !== month || current.monthMicroyen !==
            monthlyGuardBudget(current.paidMembers, current.premiumMembers, current.trialStarts)) throw guardUnavailable();
        if (current.calculatedAtMs > now ||
            (current.calculatedAtMs === now &&
              (current.paidMembers !== snapshot.paidMembers || current.premiumMembers !== snapshot.premiumMembers ||
                current.trialStarts !== snapshot.trialStarts))) throw guardConflict();
      }
      const checkedAt = guardInteger(this.clock());
      if (checkedAt < now || checkedAt - now > 26 * 3_600_000 ||
          jstPeriod(checkedAt).month !== month) throw guardUnavailable();
      const value = { ...snapshot, month, monthMicroyen, calculatedAtMs: now };
      const revision = tx.put(key, value);
      const audit = { pk: 'AUDIT#costBudget', sk: `${new Date(now).toISOString()}#${revision}` };
      await tx.get(audit);
      tx.put(audit, {
        ...value, changedBy: 'auto', ttlAt: Math.floor((now + GUARD_RETENTION_MS) / 1000),
      }, revision);
      return value;
    });
  }

  async callPricing(): Promise<GuardCallPricing> {
    const book = await this.read();
    const budget = await this.budget();
    return {
      revision: book.revision, microyenPerMinute: book.callMicroyenPerMinute, setupMicroyen: book.callSetupMicroyen,
      budget: { monthMicroyen: budget.monthMicroyen, dayMicroyen: Math.floor(budget.monthMicroyen / 5) },
    };
  }

  async budget(): Promise<BudgetRecord> {
    const now = guardInteger(this.clock());
    const month = jstPeriod(now).month;
    const budget = await this.store.read<BudgetRecord>(costGuardKey(`BUDGET#${month}`));
    const checkedAt = guardInteger(this.clock());
    if (checkedAt < now || jstPeriod(checkedAt).month !== month ||
        !budget || budget.month !== month ||
        !Number.isSafeInteger(budget.calculatedAtMs) || budget.calculatedAtMs > now ||
        checkedAt - budget.calculatedAtMs > 26 * 3_600_000) throw guardUnavailable();
    const expected = monthlyGuardBudget(budget.paidMembers, budget.premiumMembers, budget.trialStarts);
    if (expected !== budget.monthMicroyen) throw guardUnavailable();
    return budget;
  }

  async estimateTokens(model: string, inputTokens: number, maxOutputTokens: number): Promise<number> {
    guardInteger(inputTokens);
    guardInteger(maxOutputTokens);
    const price = (await this.read()).models[model];
    if (!price) throw guardUnavailable();
    const total = BigInt(inputTokens) * BigInt(price.inputMicroyenPerMillionTokens) +
      BigInt(maxOutputTokens) * BigInt(price.outputMicroyenPerMillionTokens);
    return guardInteger(Number((total + 999_999n) / 1_000_000n));
  }
}
