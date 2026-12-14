import { RealtimeCallControl } from './integrations/realtime-call-control.js';
import { ValidationCallRepository } from './repositories/validation-call-repository.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) throw new Error('検証通話の設定が不足しています。');
  return value;
}

const repository = new ValidationCallRepository(
  required('DYNAMODB_TABLE'), required('IDEMPOTENCY_HMAC_SECRET'),
);
const provider = new RealtimeCallControl(required('OPENAI_CALL_API_KEY'));

export async function handler(): Promise<void> {
  const call = await repository.getLocked();
  if (!call) return;
  const now = Math.floor(Date.now() / 1000);
  if (call.phase === 'uncertain') return;
  if (call.phase === 'creating' && now - call.updatedAt >= 30 && !call.providerCallId) {
    await repository.markUncertain(call.id);
    return;
  }
  if (call.phase !== 'stopping' && (
    now >= call.expiresAt ||
    (call.phase === 'creating' && now - call.updatedAt >= 30) ||
    (call.phase === 'monitoring' && now - call.updatedAt >= 15)
  )) {
    await repository.requestStop(call.id, now >= call.expiresAt ? 'limit' : 'monitoring');
  } else if (call.phase !== 'stopping') {
    return;
  }
  if (!call.providerCallId || call.stopAccepted) return;
  try {
    await provider.hangup(call.providerCallId);
    await repository.markStopAccepted(call.id);
  } catch {
    throw new Error('検証通話の停止を受け付けられませんでした。');
  }
}
