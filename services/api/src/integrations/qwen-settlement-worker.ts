import { isUuid } from '../domain/chat-request.js';
import { isDeviceId } from '../security/device-token.js';
import type { QwenSettlementJob } from './qwen-settlement-job.js';

// 検証環境の定期監視から投入する標準キュー専用。確定原価・切断証跡は受け取らない。
export function createQwenSettlementWorker(job: Pick<QwenSettlementJob, 'run'>) {
  return async (event: { Records: readonly { messageId: string; body: string }[] }) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const { messageId, body } of event.Records) {
      try {
        if (Buffer.byteLength(body) <= 512) {
          const item: unknown = JSON.parse(body);
          if (item && typeof item === 'object' && Object.keys(item).length === 2 &&
              'deviceId' in item && isDeviceId(item.deviceId) &&
              'reservationId' in item && isUuid(item.reservationId)) {
            const result = await job.run({ platform: 'android', deviceId: item.deviceId }, item.reservationId);
            if (result === 'settled') continue;
          }
        }
      } catch {
        // 外部応答・端末IDをログに残さず、該当メッセージだけを再試行する。
      }
      batchItemFailures.push({ itemIdentifier: messageId });
    }
    return { batchItemFailures };
  };
}
