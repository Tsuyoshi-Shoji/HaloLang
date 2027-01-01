import { CostGuardError, guardConflict, type GuardCallMutation, type GuardCallReservation } from '../domain/cost-guard.js';
import type { CostGuardCalls } from './cost-guard-calls.js';
import { guardFingerprint } from './cost-guard-ledger.js';
import type { CostGuardSwitches } from './cost-guard-switches.js';
import { CallControlError, QwenCallControl, type CallControlDependencies, type CallReservation, type ReservationOperation } from './qwen-call-control.js';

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

// 1通話ごとに生成する。許可は認証済み端末と通話IDに束縛し、上流には渡さない。
export function createGuardedQwenCall(
  deps: Omit<CallControlDependencies, 'reservations'>,
  calls: CostGuardCalls,
  permit: string,
  requestedMs: number,
): QwenCallControl {
  let current: GuardCallReservation | undefined;
  let attempted = false;

  function remember(value: GuardCallReservation): CallReservation {
    current = value;
    return {
      reservationId: value.reservationId, revision: value.revision, fence: value.fence,
      permitUntilMs: value.authorizedUntilMs, leaseUntilMs: value.leaseUntilMs,
    };
  }

  function mutation(input: ReservationOperation, signal: AbortSignal): GuardCallMutation {
    signal.throwIfAborted();
    const { reservation, ownerId, operationId } = input;
    if (!current || current.ownerId !== ownerId || current.reservationId !== reservation.reservationId ||
        current.revision !== reservation.revision || current.fence !== reservation.fence) throw guardConflict();
    return {
      device: current.device, reservationId: current.reservationId, expectedRevision: current.revision,
      fence: current.fence, operationId,
    };
  }

  const reservations: CallControlDependencies['reservations'] = {
    async reserve({ identity, configuration, ownerId }, signal) {
      signal.throwIfAborted();
      const { callId, idempotencyKey, ...settings } = configuration;
      const { acquired, reservation } = await calls.acquire({
        device: { deviceId: identity.deviceId, platform: identity.platform },
        callId, permit, ownerId, operationId: idempotencyKey, requestedMs,
        settingsFingerprint: guardFingerprint(settings), occupation: configuration.scenario !== undefined,
      }).catch((error: unknown) => {
        if (!(error instanceof CostGuardError)) throw error;
        switch (error.code) {
          case 'FEATURE_PAUSED':
          case 'USAGE_LIMITED':
          case 'CALL_CAPACITY':
            throw new CallControlError(error.code);
          case 'CALL_IN_PROGRESS': throw new CallControlError('CALL_BUSY');
          case 'FEATURE_NOT_AVAILABLE':
          case 'IDEMPOTENCY_CONFLICT': throw new CallControlError('CALL_NOT_AUTHORIZED');
          default: throw error;
        }
      });
      if (!acquired) throw new CallControlError('CALL_NOT_AUTHORIZED');
      return { acquired, reservation: remember(reservation) };
    },
    async markConnecting(input, signal) {
      return remember(await calls.markConnecting(mutation(input, signal)));
    },
    async confirmStarted(input, signal) {
      return remember(await calls.confirmStarted({ ...mutation(input, signal), connectedAtMs: input.connectedAtMs }));
    },
    async extend(input, signal) {
      return remember(await calls.extend({ ...mutation(input, signal), additionalMs: input.additionalMs }));
    },
    async requestStop(input, signal) {
      return remember(await calls.requestStop(mutation(input, signal)));
    },
    async settle(input, signal) {
      const result = await calls.settle({ ...mutation(input, signal), proof: input.proof, monitorQwen: true });
      remember(result);
      return result.phase === 'settled' ? 'settled' : 'pending';
    },
  };
  return new QwenCallControl(withQwenCostGuard({
    ...deps,
    reservations,
    upstream: {
      async connect(configuration, signal) {
        if (attempted || !current || current.callId !== configuration.callId) throw guardConflict();
        attempted = true;
        await calls.assertConnectionStartAllowed({
          device: current.device, reservationId: current.reservationId,
          expectedRevision: current.revision, fence: current.fence,
        });
        signal.throwIfAborted();
        return deps.upstream.connect(configuration, signal);
      },
      transcribe: (audio, signal) => deps.upstream.transcribe(audio, signal),
      generate: (text, signal) => deps.upstream.generate(text, signal),
      stop: (signal) => deps.upstream.stop(signal),
    },
  }, calls.switches));
}
