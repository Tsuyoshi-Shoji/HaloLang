import { guardConflict, guardInteger, guardUnavailable, type GuardDevice } from '../domain/cost-guard.js';
import { monthBoundaryNoticeId, pendingSettlementNoticeId, type CostGuardCalls } from './cost-guard-calls.js';
import type { CostGuardNotifications } from './cost-guard-notifications.js';

interface UsageIdentity {
  reservationId: string;
  callId: string;
  fence: number;
}

export interface FinalUsage extends UsageIdentity {
  final: true;
  actualMicroyen: number;
  actualCostByDay?: Readonly<Record<string, number>>;
}

/** 信頼済みの監視キュー専用。端末から原価や証跡を受け取らない。 */
export class QwenSettlementJob {
  constructor(
    private readonly calls: CostGuardCalls,
    private readonly notifications: CostGuardNotifications,
    private readonly graceMs: number,
    private readonly readUsage: (identity: UsageIdentity, signal: AbortSignal) => Promise<FinalUsage | null>,
  ) {
    guardInteger(graceMs, 1);
  }

  // settled 以外は再走査または手動照合が必要。配送失敗時は同じ予約を再実行する。
  async run(device: GuardDevice, reservationId: string): Promise<'settled' | 'pending' | 'manual'> {
    const current = await this.calls.getReservation(device, reservationId);
    const noticeId = pendingSettlementNoticeId(reservationId);
    if (current.phase === 'settled') {
      await this.retryNotice(noticeId);
      return 'settled';
    }
    if (current.phase === 'pendingSettlement' && current.settlementHold) {
      // 月別時間の照合は手動。切断時に同じ取引で保存した警報だけを配送する。
      await this.notifications.deliver(monthBoundaryNoticeId(reservationId));
      return 'manual';
    }
    if (current.phase !== 'pendingSettlement' || current.slotsReleased ||
        current.billedMs === null || current.closedAtMs === null) return 'manual';
    const { callId, fence, revision } = current;
    try {
      const usage = await this.lookup({ reservationId, callId, fence });
      if (usage !== null) {
        if (usage.final !== true || usage.reservationId !== reservationId ||
            usage.callId !== callId || usage.fence !== fence) throw guardConflict();
        const result = await this.calls.reconcilePending({
          device, reservationId, callId, fence, expectedRevision: revision,
          operationId: `final-usage:${revision}`, actualMicroyen: guardInteger(usage.actualMicroyen),
          actualCostByDay: usage.actualCostByDay,
        });
        if (result.phase !== 'settled') return 'manual';
        await this.retryNotice(noticeId);
        return 'settled';
      }
    } catch {
      await this.notify(device, reservationId);
      throw guardUnavailable();
    }
    await this.notify(device, reservationId);
    return 'pending';
  }

  private async lookup(identity: UsageIdentity) {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.readUsage(identity, controller.signal),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            reject(guardUnavailable());
            controller.abort();
          }, 10_000);
        }),
      ]);
    } finally { clearTimeout(timeout); }
  }

  private async notify(device: GuardDevice, reservationId: string) {
    const id = await this.calls.notifyPendingSettlement(device, reservationId, this.graceMs);
    if (id) await this.notifications.deliver(id);
  }

  private async retryNotice(id: string) {
    const status = await this.notifications.deliveryStatus(id);
    if (status && !status.email?.delivered) await this.notifications.deliver(id);
  }
}
