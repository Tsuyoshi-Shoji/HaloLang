import { randomUUID } from 'node:crypto';
import { KmsPurchaseReferenceCipher } from '../src/integrations/purchase-reference-cipher.js';
import { StoreBilling } from '../src/integrations/store-billing.js';
import { SubscriptionRepository } from '../src/repositories/subscription-repository.js';

async function main(): Promise<void> {
  const mode = process.env.PURCHASE_MIGRATION_MODE ?? 'inventory';
  const table = process.env.DYNAMODB_TABLE;
  const key = process.env.PURCHASE_DATA_KMS_KEY_ARN;
  const secret = process.env.STORE_BILLING_SECRET;
  const retainUntil = process.env.PURCHASE_MIGRATION_AUDIT_RETAIN_UNTIL_MS;
  const retainUntilMs = retainUntil && /^\d+$/.test(retainUntil) ? Number(retainUntil) : undefined;
  if ((mode !== 'inventory' && mode !== 'apply') || !table || !key || !secret ||
      (mode === 'apply' && (process.env.PURCHASE_MIGRATION_CONFIRM_TABLE !== table ||
        !Number.isSafeInteger(retainUntilMs) || Number(retainUntilMs) <= Date.now()))) {
    throw new Error('購入移行の設定が不足または不正です。');
  }
  const repository = new SubscriptionRepository(
    StoreBilling.fromSecret(secret),
    table,
    new KmsPurchaseReferenceCipher(key),
  );
  const runId = randomUUID();
  console.info(JSON.stringify({ event: 'purchase_migration_started', mode, runId }));
  const result = await repository.migratePurchaseLookups(
    mode === 'apply',
    mode === 'apply' ? { runId, retainUntilMs: Number(retainUntilMs) } : undefined,
  );
  console.info(JSON.stringify({ mode, runId, ...result }));
}

main().catch(() => {
  console.error('購入データの棚卸し・移行に失敗しました。更新済み項目を確認してから再実行してください。');
  process.exitCode = 1;
});
