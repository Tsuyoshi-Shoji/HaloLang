import { KmsPurchaseReferenceCipher } from './integrations/purchase-reference-cipher.js';
import { StoreBilling } from './integrations/store-billing.js';
import { decodeStoreNotification } from './integrations/store-notification-queue.js';
import { StoreReconciliation } from './integrations/store-reconciliation.js';
import { SubscriptionRepository } from './repositories/subscription-repository.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('ストア通知ワーカーの設定が不足しています。');
  return value;
}

export function createNotificationWorker(
  cipher: Pick<KmsPurchaseReferenceCipher, 'decrypt'>,
  repository: Pick<SubscriptionRepository, 'applyNotification'>,
  reconciliation?: Pick<StoreReconciliation, 'process'>,
) {
  return async (event: { Records: readonly { messageId: string; body: string }[] }) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      try {
        if (Buffer.byteLength(record.body, 'utf8') > 16 * 1024) throw new Error('キューメッセージが大きすぎます。');
        const message: unknown = JSON.parse(record.body);
        if (reconciliation && await reconciliation.process(message)) continue;
        const notification = await decodeStoreNotification(record.body, cipher);
        await repository.applyNotification(notification);
      } catch {
        console.info(JSON.stringify({ event: 'store_notification_worker_failure' }));
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}

export async function handler(event: { Records: readonly { messageId: string; body: string }[] }) {
  const cipher = new KmsPurchaseReferenceCipher(required('PURCHASE_DATA_KMS_KEY_ARN'));
  const reconciliationCipher = new KmsPurchaseReferenceCipher(required('PURCHASE_DATA_KMS_KEY_ARN'), 'halolang-reconciliation');
  const repository = new SubscriptionRepository(
    StoreBilling.fromSecret(required('STORE_BILLING_SECRET')), required('DYNAMODB_TABLE'), cipher,
  );
  const reconciliation = new StoreReconciliation(
    required('DYNAMODB_TABLE'), required('STORE_RECONCILIATION_QUEUE_URL'), reconciliationCipher, repository,
  );
  return createNotificationWorker(cipher, repository, reconciliation)(event);
}
