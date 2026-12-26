export type GuardFeature = 'sales' | 'chatFree' | 'chatPaid' | 'occupation' | 'call';
export type GuardPool = 'free' | 'paidChat' | 'call' | 'base';
export type GuardDevice = { readonly deviceId: string; readonly platform: 'ios' | 'android' };
export type GuardFailure =
  | 'FEATURE_PAUSED' | 'USAGE_LIMITED' | 'CALL_CAPACITY'
  | 'TEMPORARILY_UNAVAILABLE' | 'FEATURE_NOT_AVAILABLE'
  | 'IDEMPOTENCY_CONFLICT' | 'STATE_CHANGED' | 'CALL_IN_PROGRESS' | 'NOT_FOUND';

export class CostGuardError extends Error {
  constructor(
    readonly code: GuardFailure,
    readonly statusCode: number,
    readonly retryAfterSeconds?: number,
    readonly feature?: GuardFeature,
  ) {
    super('原価・利用枠の保護判定により処理できません。');
    this.name = 'CostGuardError';
  }
}

export const guardUnavailable = () => new CostGuardError('TEMPORARILY_UNAVAILABLE', 503);
export const guardConflict = () => new CostGuardError('STATE_CHANGED', 409);
export const GUARD_RETENTION_MS = 90 * 86_400_000;
export const CALL_MONTHLY_MS = 900 * 60_000;
export const CALL_MAX_MS = 30 * 60_000;

export function guardInteger(value: number, minimum = 0): number {
  if (!Number.isSafeInteger(value) || value < minimum) throw guardUnavailable();
  return value;
}

export function jstPeriod(nowMs: number) {
  guardInteger(nowMs);
  const date = new Date(nowMs + 9 * 3_600_000);
  if (!Number.isFinite(date.getTime())) throw guardUnavailable();
  const day = date.toISOString().slice(0, 10);
  return {
    day,
    month: day.slice(0, 7),
    dayEndMs: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) - 9 * 3_600_000,
    monthEndMs: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - 9 * 3_600_000,
  };
}

export type GuardCallPhase =
  | 'reserved' | 'connecting' | 'active' | 'stopping' | 'pendingSettlement' | 'settled';

export interface GuardCallReservation {
  readonly reservationId: string;
  readonly device: GuardDevice;
  readonly callId: string;
  readonly ownerId: string;
  readonly settingsFingerprint: string;
  readonly occupation: boolean;
  readonly revision: string;
  readonly fence: number;
  readonly phase: GuardCallPhase;
  readonly createdAtMs: number;
  readonly connectingAtMs: number | null;
  readonly startedAtMs: number | null;
  readonly authorizedUntilMs: number;
  readonly leaseUntilMs: number;
  readonly hardStopAtMs: number;
  readonly month: string;
  readonly day: string;
  readonly reservedMs: number;
  readonly reservedMicroyen: number;
  readonly costHoldsByDay: Readonly<Record<string, number>>;
  readonly actualCostByDay: Readonly<Record<string, number>> | null;
  readonly pricingRevisions: readonly string[];
  readonly billedMs: number | null;
  readonly actualMicroyen: number | null;
  readonly closedAtMs: number | null;
  readonly slotsReleased: boolean;
  readonly settlementHold?: {
    readonly reason: 'MONTH_BOUNDARY_EVIDENCE_REQUIRED';
    readonly connectedAtMs: number;
    readonly disconnectedAtMs: number;
    readonly measuredElapsedMs: number;
    readonly actualMicroyen?: number;
    readonly actualCostByDay?: Readonly<Record<string, number>>;
  };
  readonly lastUsedAtMs: number;
  readonly ttlAt?: number;
}

export interface GuardCallReserve {
  readonly permit: string;
  readonly device: GuardDevice;
  readonly callId: string;
  readonly operationId: string;
  readonly ownerId: string;
  readonly settingsFingerprint: string;
  readonly occupation: boolean;
  readonly requestedMs: number;
}

export interface GuardCallMutation {
  readonly device: GuardDevice;
  readonly reservationId: string;
  readonly operationId: string;
  readonly expectedRevision: string;
  readonly fence: number;
}

// 中継・回収ワーカー専用。未接続証跡は遅延接続も不可能と確認した後にだけ生成する。
export type GuardClosureProof =
  | { readonly kind: 'neverConnected'; readonly checkedAtMs: number }
  | {
    readonly kind: 'disconnected';
    readonly connectedAtMs: number;
    readonly disconnectedAtMs: number;
    readonly measuredElapsedMs: number;
  };

export interface GuardCallApi {
  reserve(input: GuardCallReserve): Promise<GuardCallReservation>;
  markConnecting(input: GuardCallMutation): Promise<GuardCallReservation>;
  confirmStarted(input: GuardCallMutation & { connectedAtMs: number }): Promise<GuardCallReservation>;
  extend(input: GuardCallMutation & { additionalMs: number }): Promise<GuardCallReservation>;
  requestStop(input: GuardCallMutation): Promise<GuardCallReservation>;
  settle(input: GuardCallMutation & {
    proof: GuardClosureProof; actualMicroyen?: number; actualCostByDay?: Readonly<Record<string, number>>;
  }): Promise<GuardCallReservation>;
  reclaim(input: GuardCallMutation & { newOwnerId: string }): Promise<GuardCallReservation>;
  getReservation(device: GuardDevice, reservationId: string): Promise<GuardCallReservation>;
}

// 毎回サーバーで権利を検証する。呼出側は会話本文や購入参照を渡さない。
export interface GuardEntitlementReader {
  premium(device: GuardDevice): Promise<{
    readonly entitled: boolean;
    readonly expiresAtMs: number;
    readonly verifiedAtMs: number;
  }>;
}
