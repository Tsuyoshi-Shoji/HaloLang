import { createHash, randomUUID } from 'node:crypto';
import {
  GUARD_RETENTION_MS, type GuardFeature, guardInteger, guardUnavailable,
} from '../domain/cost-guard.js';
import type { GuardStore, GuardTransaction } from '../repositories/cost-guard-store.js';
import { costGuardKey } from './cost-guard-ledger.js';

export type GuardNoticeCode =
  | 'freeDailyCost' | 'monthlyCost' | 'dailyCost' | 'aiFailure' | 'safetyFailure'
  | 'callUnitCost' | 'tokenIssuance' | 'purchaseFailure' | 'adminAbsence' | 'securityIncident'
  | 'adminActivityUnavailable' | 'monitorLost' | 'dailyReport' | 'callSettlementPending';
export type GuardNotice = {
  readonly code: GuardNoticeCode;
  readonly severity: 'warning' | 'critical' | 'daily';
  readonly feature?: GuardFeature;
  readonly features?: readonly GuardFeature[];
  readonly occurredAtMs: number;
  readonly reportDay?: string;
  readonly values: Readonly<Partial<Record<
    'count' | 'total' | 'costMicroyen' | 'limitMicroyen' | 'callMs' |
    'freeMicroyen' | 'paidChatMicroyen' | 'callMicroyen' | 'baseMicroyen', number>>>;
};
type Channel = 'email' | 'sms';
type Delivery = {
  delivered: boolean;
  attempts: number;
  notBeforeMs: number;
  leaseUntilMs: number;
  leaseId: string | null;
};
type Outbox = {
  notice: GuardNotice;
  email: Delivery;
  sms: Delivery | null;
  ttlAt?: number;
};
const noticeKey = (id: string) => costGuardKey(`NOTICE#${createHash('sha256').update(id).digest('hex')}`);
const noticeCodes = new Set<GuardNoticeCode>([
  'freeDailyCost', 'monthlyCost', 'dailyCost', 'aiFailure', 'safetyFailure', 'callUnitCost',
  'tokenIssuance', 'purchaseFailure', 'adminAbsence', 'securityIncident', 'adminActivityUnavailable', 'monitorLost', 'dailyReport',
  'callSettlementPending',
]);
const valueKeys = new Set([
  'count', 'total', 'costMicroyen', 'limitMicroyen', 'callMs',
  'freeMicroyen', 'paidChatMicroyen', 'callMicroyen', 'baseMicroyen',
]);

export async function enqueueGuardNotice(tx: GuardTransaction, id: string, notice: GuardNotice): Promise<void> {
  if (!id || !noticeCodes.has(notice.code) || !['warning', 'critical', 'daily'].includes(notice.severity) ||
      (notice.feature !== undefined && !['sales', 'chatFree', 'chatPaid', 'occupation', 'call'].includes(notice.feature)) ||
      (notice.features !== undefined && (!Array.isArray(notice.features) || notice.features.some((feature) =>
        !['sales', 'chatFree', 'chatPaid', 'occupation', 'call'].includes(feature))))) {
    throw guardUnavailable();
  }
  guardInteger(notice.occurredAtMs);
  if (notice.reportDay !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(notice.reportDay)) throw guardUnavailable();
  for (const [name, value] of Object.entries(notice.values)) {
    if (!valueKeys.has(name)) throw guardUnavailable();
    guardInteger(value);
  }
  const key = noticeKey(id);
  if (await tx.get(key)) {
    tx.validateReadSet();
    return;
  }
  const channel: Delivery = {
    delivered: false, attempts: 0, notBeforeMs: notice.occurredAtMs, leaseUntilMs: 0, leaseId: null,
  };
  const safeNotice: GuardNotice = {
    code: notice.code, severity: notice.severity, occurredAtMs: notice.occurredAtMs,
    values: { ...notice.values },
    ...(notice.feature === undefined ? {} : { feature: notice.feature }),
    ...(notice.features === undefined ? {} : { features: [...notice.features] }),
    ...(notice.reportDay === undefined ? {} : { reportDay: notice.reportDay }),
  };
  tx.put(key, { notice: safeNotice, email: channel, sms: null });
}

export interface GuardNoticeSender {
  // 外部配送は少なくとも1回。対応する配送先では deliveryId で重複排除する。
  send(channel: Channel, notice: GuardNotice, deliveryId: string, signal: AbortSignal): Promise<void>;
}

export class CostGuardNotifications {
  constructor(
    private readonly store: GuardStore,
    private readonly sender: GuardNoticeSender,
    private readonly clock: () => number = Date.now,
    private readonly deliveryTimeoutMs = 10_000,
  ) {
    guardInteger(deliveryTimeoutMs, 1);
    if (deliveryTimeoutMs >= 30_000) throw guardUnavailable();
  }

  async enqueue(id: string, notice: GuardNotice): Promise<void> {
    await this.store.transact((tx) => enqueueGuardNotice(tx, id, notice));
  }

  async enqueueInTransaction(tx: GuardTransaction, id: string, notice: GuardNotice): Promise<void> {
    await enqueueGuardNotice(tx, id, notice);
  }

  async deliveryStatus(id: string) {
    const item = await this.store.read<Outbox>(noticeKey(id));
    const status = (delivery: Delivery | null) => delivery ? {
      delivered: delivery.delivered, attempts: delivery.attempts,
      notBeforeMs: delivery.notBeforeMs, leaseUntilMs: delivery.leaseUntilMs,
    } : null;
    return item ? { email: status(item.email), sms: status(item.sms) } : undefined;
  }

  async deliver(id: string): Promise<void> {
    let failed = false;
    for (const channel of ['email'] as const) {
      try { await this.deliverChannel(id, channel); } catch { failed = true; }
    }
    if (failed) throw guardUnavailable();
  }

  private async deliverChannel(id: string, channel: Channel): Promise<void> {
    const now = guardInteger(this.clock());
    const leaseId = randomUUID();
    const claim = await this.store.transact(async (tx) => {
      const key = noticeKey(id);
      const item = await tx.get<Outbox>(key);
      if (!item) return { state: 'missing' as const };
      if (!item.notice || !['warning', 'critical', 'daily'].includes(item.notice.severity)) {
        throw guardUnavailable();
      }
      const delivery = item?.[channel];
      if (channel === 'sms' && delivery === null && item.notice.severity !== 'critical') {
        return { state: 'complete' as const };
      }
      if (!delivery || typeof delivery.delivered !== 'boolean' ||
          (delivery.leaseId !== null && typeof delivery.leaseId !== 'string')) throw guardUnavailable();
      guardInteger(delivery.attempts);
      guardInteger(delivery.notBeforeMs);
      guardInteger(delivery.leaseUntilMs);
      if (delivery.delivered) return { state: 'complete' as const };
      if (delivery.notBeforeMs > now || delivery.leaseUntilMs > now) return { state: 'pending' as const };
      tx.put(key, {
        ...item,
        [channel]: { ...delivery, leaseId, leaseUntilMs: now + 30_000, attempts: delivery.attempts + 1 },
      });
      return { state: 'claimed' as const, notice: item.notice };
    });
    if (claim.state === 'complete') return;
    if (claim.state !== 'claimed') throw guardUnavailable();
    let success = false;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.sender.send(channel, claim.notice, `${id}:${channel}`, controller.signal),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(guardUnavailable());
          }, this.deliveryTimeoutMs);
        }),
      ]);
      success = true;
    } catch {
      // 外部のエラー本文には配送先等が含まれ得るため保持しない。
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
    const recorded = await this.store.transact(async (tx) => {
      const key = noticeKey(id);
      const item = await tx.get<Outbox>(key);
      const delivery = item?.[channel];
      if (!item || !delivery || delivery.leaseId !== leaseId ||
          guardInteger(this.clock()) >= delivery.leaseUntilMs) return false;
      const updated: Delivery = {
        ...delivery, delivered: success, leaseId: null, leaseUntilMs: 0,
        notBeforeMs: this.clock() + Math.min(3_600_000, 30_000 * 2 ** Math.min(delivery.attempts, 7)),
      };
      const next = { ...item, [channel]: updated };
      if (next.email.delivered) {
        next.ttlAt = Math.floor((this.clock() + GUARD_RETENTION_MS) / 1000);
      }
      tx.put(key, next);
      return true;
    });
    if (!success || !recorded) throw guardUnavailable();
  }
}
