import { cognitoAdminVerifier } from './handlers/sales-admin.js';
import { CostGuardSwitches } from './integrations/cost-guard-switches.js';
import { DynamoCostGuardStore } from './repositories/cost-guard-store.js';
import { createCostGuardSwitchAdmin } from './sales-admin-cost-guard.js';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('原価管理設定が不足しています。');
  return value;
}

// 管理用IAM権限での直接呼び出し専用。公開APIやアプリからは呼び出さない。
const admin = createCostGuardSwitchAdmin(
  new CostGuardSwitches(new DynamoCostGuardStore(required('COST_GUARD_TABLE'))),
  cognitoAdminVerifier(required('ADMIN_ISSUER'), required('ADMIN_CLIENT_ID'), undefined, 'cost-guard-admin'),
);

export async function handler(event: unknown) {
  if (!event || typeof event !== 'object' || Array.isArray(event) ||
      !('method' in event) || (event.method !== 'GET' && event.method !== 'POST') ||
      !('authorization' in event) || typeof event.authorization !== 'string' ||
      (event.method === 'POST' && (!('body' in event) || typeof event.body !== 'string'))) {
    return { statusCode: 400, body: JSON.stringify({ error: 'INVALID_REQUEST' }) };
  }
  return admin({
    method: event.method, path: '/v1/admin/cost-guard/switches', authorization: event.authorization,
    body: 'body' in event && typeof event.body === 'string' ? event.body : '',
  });
}
