import type { CostGuardSwitches } from './cost-guard-switches.js';
import type { CallControlDependencies } from './qwen-call-control.js';

// 既存条件を維持し、予約・精算とは独立に停止状態を毎回確認する。
export function withQwenCostGuard(
  deps: CallControlDependencies,
  switches: Pick<CostGuardSwitches, 'assertAllowed'>,
): CallControlDependencies {
  function guarded(feature: 'call' | 'occupation', enabled: CallControlDependencies['callEnabled']) {
    return async (signal: AbortSignal): Promise<boolean> => {
      if (signal.aborted || await enabled.call(deps, signal) !== true || signal.aborted) return false;
      try {
        await switches.assertAllowed(feature);
        return !signal.aborted;
      } catch {
        return false;
      }
    };
  }
  return {
    ...deps,
    callEnabled: guarded('call', deps.callEnabled),
    occupationEnabled: guarded('occupation', deps.occupationEnabled),
  };
}
