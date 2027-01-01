import { createPublicKey } from 'node:crypto';
import { closedTestGuard } from './integrations/closed-test-calls.js';
import { GuardCallPermitVerifier } from './integrations/cost-guard-call-permit.js';
import { createQwenSettlementRuntime } from './integrations/qwen-settlement-runtime.js';
import { DynamoCostGuardStore } from './repositories/cost-guard-store.js';

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error('検証用精算設定が不足しています。');
  return value;
}

function createConsumer() {
  const pem = setting('PERMIT_PUBLIC_KEY').trim();
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----')) throw new Error('開始許可の公開鍵が必要です。');
  const verifier = new GuardCallPermitVerifier([{
    keyId: setting('PERMIT_KEY_ID'), publicKey: createPublicKey(pem),
  }]);
  const store = new DynamoCostGuardStore(setting('COST_GUARD_TABLE'));
  const { calls } = closedTestGuard(store, verifier, Number(setting('LEASE_MS')), Number(setting('STOP_MARGIN_MS')));
  return createQwenSettlementRuntime({
    calls, store, graceMs: Number(setting('GRACE_MS')),
    usageUrl: setting('USAGE_URL'), usageToken: setting('USAGE_TOKEN'),
    notifyUrl: setting('NOTIFY_URL'), notifyToken: setting('NOTIFY_TOKEN'),
  });
}

let consumer: ReturnType<typeof createConsumer> | undefined;
export async function handler(event: Parameters<ReturnType<typeof createConsumer>>[0]) {
  consumer ??= createConsumer();
  return consumer(event);
}
