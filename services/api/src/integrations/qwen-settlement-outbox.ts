import { isUuid } from '../domain/chat-request.js';
import { guardInteger, guardUnavailable, type GuardCallReservation } from '../domain/cost-guard.js';
import type { GuardTransaction } from '../repositories/cost-guard-store.js';
import { isDeviceId } from '../security/device-token.js';

export const settlementPartition = 'COST_GUARD#QWEN_SETTLEMENT_OUTBOX';

// キュー送信より先に、切断証跡と同じ取引で照合対象を永続化する。
export async function recordSettlement(
  tx: GuardTransaction, call: Pick<GuardCallReservation, 'phase' | 'device' | 'reservationId'>,
) {
  if (call.phase !== 'pendingSettlement' || call.device.platform !== 'android') return;
  const { deviceId } = call.device;
  if (!isDeviceId(deviceId) || !isUuid(call.reservationId)) throw guardUnavailable();
  const key = { pk: settlementPartition, sk: call.reservationId };
  const existing = await tx.get<{ deviceId: string }>(key);
  // 長期滞留を監視するため初回の登録時刻を維持する。未投入の証跡にTTLは設定しない。
  if (!existing) tx.put(key, { deviceId, enqueuedAtMs: guardInteger(Date.now()) });
  else if (existing.deviceId !== deviceId) throw guardUnavailable();
}
