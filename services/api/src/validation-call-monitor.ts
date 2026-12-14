import { OpenAiClient } from './integrations/openai-client.js';
import { RealtimeCallControl } from './integrations/realtime-call-control.js';
import { RealtimeSideband } from './integrations/realtime-sideband.js';
import { ValidationCallRepository } from './repositories/validation-call-repository.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) throw new Error('検証通話の設定が不足しています。');
  return value;
}

const repository = new ValidationCallRepository(
  required('DYNAMODB_TABLE'), required('IDEMPOTENCY_HMAC_SECRET'),
);
const key = required('OPENAI_CALL_API_KEY');
const provider = new RealtimeCallControl(key);
const moderator = new OpenAiClient(key);
const sideband = new RealtimeSideband(
  key, (texts) => moderator.isFlagged(texts), (id) => provider.hangup(id),
);

export async function handler(event: { readonly id?: unknown }): Promise<void> {
  if (typeof event.id !== 'string' || !/^[a-f0-9]{32}$/.test(event.id)) {
    throw new Error('検証通話の識別子が不正です。');
  }
  const id = event.id;
  const call = await repository.get(id);
  if (!call || call.phase !== 'creating' || !call.providerCallId) return;
  const remaining = call.expiresAt * 1000 - Date.now();
  if (remaining <= 0) {
    await repository.requestStop(id, 'limit');
    return;
  }

  try {
    const monitor = await sideband.open(call.providerCallId, remaining);
    try {
      await repository.markMonitoring(id);
      let completed = false;
      const finished = monitor.finished.then((result) => {
        completed = true;
        return result;
      });
      while (!completed) {
        await Promise.race([
          finished,
          new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
        ]);
        if (completed) break;
        const current = await repository.get(id);
        if (!current || current.phase !== 'monitoring' || current.expiresAt * 1000 <= Date.now() ||
            await repository.isBlocked(current.owner)) {
          monitor.stop();
          break;
        }
        await repository.heartbeat(id);
      }
      const result = await finished;
      const reason = result.reason === 'ended' ? 'user' : result.reason;
      await repository.requestStop(id, reason);
      if (result.stopAccepted) await repository.markStopAccepted(id);
    } catch (error) {
      monitor.stop();
      await monitor.finished;
      throw error;
    }
  } catch {
    await repository.requestStop(id, 'monitoring');
    throw new Error('検証通話の監視が中断しました。');
  }
}
