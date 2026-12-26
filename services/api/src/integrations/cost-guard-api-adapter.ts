import { ApiError, errors } from '../domain/api-error.js';
import { CostGuardError, type GuardFeature } from '../domain/cost-guard.js';
import type { Plan } from './store-billing.js';
import { classifyGuardRoute, type GuardRouteClass } from './cost-guard-routes.js';
import type { CostGuardSwitches, GuardSwitchSnapshot } from './cost-guard-switches.js';

// CostGuard（停止スイッチ・利用枠）を chat-api / 共通 runtime / qwen 通話制御へ接続する専用アダプター。
// 共通 runtime 側は「認証・プラン確定後、外部 AI を呼ぶ前」に assertGuardRoute を 1 回呼ぶだけにする。
// どの判定も、読み取り失敗・不正値・未分類経路は拒否する（fail closed）。復旧は責任者の手動操作だけで行う。

// サーバーで確定した値だけを渡す。クライアント申告のプランや場面は使わない。
export interface GuardRouteFacts {
  readonly plan: Plan;
  readonly occupation: boolean;
  readonly firstTokenAtMs?: number;
}

type SwitchReader = Pick<CostGuardSwitches, 'assertAllowed'>;
type SwitchSnapshotReader = Pick<CostGuardSwitches, 'read'>;

const pausedMessage = 'この機能は現在一時停止しています。';
const limitedMessage = '利用上限に達しました。時間をおいてお試しください。';
const capacityMessage = '現在混み合っています。時間をおいてお試しください。';

// CostGuardError を既存の ApiError 形式へ変換する。応答に停止原因・閾値・原価は含めない。
export function toGuardApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (!(error instanceof CostGuardError)) return errors.unavailable();
  switch (error.code) {
    case 'FEATURE_PAUSED':
      return new ApiError(503, 'FEATURE_PAUSED', pausedMessage);
    case 'USAGE_LIMITED':
      return new ApiError(429, 'USAGE_LIMITED', limitedMessage, positive(error.retryAfterSeconds) ?? 60);
    case 'CALL_CAPACITY':
      return new ApiError(503, 'CALL_CAPACITY', capacityMessage, positive(error.retryAfterSeconds) ?? 60);
    case 'FEATURE_NOT_AVAILABLE':
      return errors.notAvailable();
    case 'NOT_FOUND':
      return errors.notFound();
    case 'IDEMPOTENCY_CONFLICT':
    case 'STATE_CHANGED':
    case 'CALL_IN_PROGRESS':
      return errors.conflict(error.code);
    default:
      return errors.unavailable();
  }
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

// 経路分類とサーバー確定値から、判定が必要なスイッチを決める。
// チャット系はプランで chatFree / chatPaid のどちらか一方、場面付きなら occupation も加える。
export function guardFeaturesFor(route: GuardRouteClass, facts: GuardRouteFacts): readonly GuardFeature[] {
  if (route.kind !== 'generation' && route.kind !== 'callStart') return [];
  if (!['free', 'standard', 'premium'].includes(facts.plan) || typeof facts.occupation !== 'boolean') {
    throw errors.unavailable();
  }
  const features: GuardFeature[] = [];
  if (route.features.includes('call')) {
    features.push('call');
  } else {
    features.push(facts.plan === 'free' ? 'chatFree' : 'chatPaid');
  }
  if (facts.occupation) {
    if (!route.features.includes('occupation')) throw errors.notAvailable();
    features.push('occupation');
  }
  return features;
}

// 共通 runtime から呼ぶ判定。停止・精算経路は止めず、未分類経路は 503 で拒否する。
export async function assertGuardRoute(
  switches: SwitchReader,
  method: string,
  path: string,
  facts: () => Promise<GuardRouteFacts>,
): Promise<GuardRouteClass> {
  const route = classifyGuardRoute(method, path);
  if (!route) throw errors.unavailable();
  if (route.kind === 'stopOrSettle' || route.kind === 'notSwitchGated') return route;
  let resolved: GuardRouteFacts;
  try {
    resolved = await facts();
  } catch (error) {
    throw toGuardApiError(error);
  }
  const features = guardFeaturesFor(route, resolved);
  for (const feature of features) {
    try {
      await switches.assertAllowed(feature, feature === 'chatFree' ? resolved.firstTokenAtMs : undefined);
    } catch (error) {
      throw toGuardApiError(error);
    }
  }
  return route;
}

// qwen 通話制御の callEnabled / occupationEnabled 依存。state が 'on' のときだけ true を返す。
// 読み取り失敗・中断は例外にして、通話制御側で SERVICE_UNAVAILABLE 扱いにさせる（開始しない）。
export function createQwenSwitchDeps(switches: SwitchSnapshotReader): {
  readonly callEnabled: (signal: AbortSignal) => Promise<boolean>;
  readonly occupationEnabled: (signal: AbortSignal) => Promise<boolean>;
} {
  const enabled = async (feature: 'call' | 'occupation', signal: AbortSignal): Promise<boolean> => {
    if (signal.aborted) throw errors.unavailable();
    let snapshot: GuardSwitchSnapshot;
    try {
      snapshot = await switches.read(feature);
    } catch {
      throw errors.unavailable();
    }
    if (signal.aborted) throw errors.unavailable();
    return snapshot.switch === feature && snapshot.state === 'on';
  };
  return {
    callEnabled: (signal) => enabled('call', signal),
    occupationEnabled: (signal) => enabled('occupation', signal),
  };
}
