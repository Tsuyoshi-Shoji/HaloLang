import type { PlanChangeMonitorObservation } from './plan-change-monitor.js';
import type { PlanChangeMonitorScan, PlanChangeScanScope } from './plan-change-monitor-scan.js';

// 模擬専用。保存側は確定時に期限と全 scope の一致を原子的に確認し、結果不明を成功と区別する。
// 同じ実行の既存記録は上書きしない。未確認の期限・時刻や旧記録は安全側に拒否する。
export interface LocalPlanChangeAcceptance {
  accept(
    scope: Readonly<PlanChangeScanScope>, counts: Readonly<PlanChangeMonitorObservation>,
  ): Promise<'accepted' | 'existing' | 'conflict' | 'rejected' | 'unknown'>;
}

// 既存記録以外は配送せず、消失時に再集計・再作成しない実装が必要。
export interface LocalExistingPlanChangeDelivery {
  deliverExisting(scope: Readonly<PlanChangeScanScope>): Promise<PlanChangeMonitorObservation>;
}

export type LocalPlanChangeBoundaryResult =
  | { status: 'incomplete' | 'scan_failed'; nextCursor: string | null }
  | { status: 'scan_unavailable' | 'acceptance_unconfirmed' | 'conflict' | 'rejected' |
      'delivery_unconfirmed' | 'sender_confirmed' | 'clear' };

// 実暗号器・期限付き原子確定・実配送は未接続。再送は既存監視の配送リースを利用する。
export class LocalPlanChangeMonitorBoundary {
  constructor(
    private readonly scan: PlanChangeMonitorScan,
    private readonly acceptance: LocalPlanChangeAcceptance,
    private readonly delivery: LocalExistingPlanChangeDelivery,
    private readonly clock: () => number = Date.now,
  ) {}

  async advance(scope: PlanChangeScanScope, cursor: string | null = null): Promise<LocalPlanChangeBoundaryResult> {
    const snapshot = Object.freeze({ ...scope });
    let result;
    try {
      result = await this.scan.collect(snapshot, cursor);
    } catch {
      return { status: 'scan_unavailable' };
    }
    if (result.status !== 'complete') return result;
    let now: number;
    try {
      now = this.clock();
    } catch {
      return { status: 'rejected' };
    }
    if (!Number.isSafeInteger(now) || now < result.counts.observedFromMs || now < snapshot.scheduledAtMs ||
        now > snapshot.acceptBeforeMs) {
      return { status: 'rejected' };
    }
    let accepted;
    try {
      accepted = await this.acceptance.accept(snapshot, Object.freeze({ ...result.counts }));
    } catch {
      return { status: 'acceptance_unconfirmed' };
    }
    if (accepted === 'conflict' || accepted === 'rejected') return { status: accepted };
    if (accepted !== 'accepted' && accepted !== 'existing') return { status: 'acceptance_unconfirmed' };
    try {
      const counts = await this.delivery.deliverExisting(snapshot);
      return {
        status: counts.expiredIssued > 0 || counts.awaitingStore > 0 || counts.reconcileRequired > 0
          ? 'sender_confirmed' : 'clear',
      };
    } catch {
      return { status: 'delivery_unconfirmed' };
    }
  }
}
