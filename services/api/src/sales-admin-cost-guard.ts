import { CostGuardError, type GuardFeature } from './domain/cost-guard.js';
import type { CostGuardSwitches, GuardSwitchState } from './integrations/cost-guard-switches.js';

// 責任者が CostGuard の機能別停止スイッチ（chatFree / chatPaid / occupation / call）を確認・手動復旧する管理 API。
// sales は既存の販売管理（/v1/admin/sales）と販売受付の固定拒否で扱うため、ここでは変更できない。
// 自動停止の解除は reason='recovery' の手動操作だけで行い、期待する状態とリビジョンが一致しない変更は 409 で拒否する。

type AdminRequest = {
  readonly method: string;
  readonly path: string;
  readonly authorization?: string;
  readonly body: string;
};
type AdminResponse = { readonly statusCode: number; readonly body: string };
type ManualReason = 'incident' | 'maintenance' | 'recovery' | 'release';

const managedFeatures = ['chatFree', 'chatPaid', 'occupation', 'call'] as const;
type ManagedFeature = (typeof managedFeatures)[number];
const reasons: readonly ManualReason[] = ['incident', 'maintenance', 'recovery', 'release'];
const revisionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const basePath = '/v1/admin/cost-guard/switches';

function response(statusCode: number, body: unknown): AdminResponse {
  return { statusCode, body: JSON.stringify(body) };
}

function isManaged(value: unknown): value is ManagedFeature {
  return managedFeatures.includes(value as ManagedFeature);
}

function isState(feature: GuardFeature, value: unknown): value is GuardSwitchState {
  return value === 'on' || value === 'off' || (feature === 'chatFree' && value === 'newDevicesOnly');
}

export function createCostGuardSwitchAdmin(
  switches: Pick<CostGuardSwitches, 'read' | 'changeManual'>,
  verify: (token: string) => Promise<string | undefined>,
) {
  return async (request: AdminRequest): Promise<AdminResponse> => {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.authorization ?? '');
    if (!match?.[1]) return response(401, { error: 'UNAUTHENTICATED' });
    let actor: string | undefined;
    try {
      actor = await verify(match[1]);
    } catch {
      return response(401, { error: 'UNAUTHENTICATED' });
    }
    if (!actor || actor === 'auto') return response(401, { error: 'UNAUTHENTICATED' });
    try {
      if (request.method === 'GET' && request.path === basePath) {
        const snapshots = await Promise.all(managedFeatures.map((feature) => switches.read(feature)));
        // 停止原因は種別と範囲だけを返す。検知 ID や閾値・原価の値は返さない。
        return response(200, {
          switches: snapshots.map((snapshot) => ({
            switch: snapshot.switch,
            state: snapshot.state,
            revision: snapshot.revision,
            causes: snapshot.causes.map(({ code, scope }) => ({ code, scope })),
          })),
        });
      }
      if (request.method !== 'POST' || request.path !== basePath) return response(404, { error: 'NOT_FOUND' });
      if (Buffer.byteLength(request.body, 'utf8') > 1024) return response(413, { error: 'TOO_LARGE' });
      let payload: unknown;
      try {
        payload = JSON.parse(request.body);
      } catch {
        return response(400, { error: 'INVALID_REQUEST' });
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return response(400, { error: 'INVALID_REQUEST' });
      }
      const body = payload as Record<string, unknown>;
      const feature = body.feature;
      if (Object.keys(body).length !== 5 || !isManaged(feature) ||
          !isState(feature, body.state) || !isState(feature, body.expectedState) ||
          (body.expectedRevision !== null &&
            (typeof body.expectedRevision !== 'string' || !revisionPattern.test(body.expectedRevision))) ||
          !reasons.includes(body.reason as ManualReason)) {
        return response(400, { error: 'INVALID_REQUEST' });
      }
      // 停止状態から利用可能側へ戻す操作は、初期化を含めて必ず recovery として記録する。
      if (body.state !== 'off' && body.expectedState !== body.state && body.reason !== 'recovery') {
        return response(400, { error: 'RECOVERY_REASON_REQUIRED' });
      }
      const snapshot = await switches.changeManual(
        feature, body.state, body.expectedState, body.expectedRevision as string | null,
        actor, body.reason as ManualReason,
      );
      return response(200, { switch: snapshot.switch, state: snapshot.state, revision: snapshot.revision });
    } catch (error) {
      if (error instanceof CostGuardError && error.code === 'STATE_CHANGED') {
        return response(409, { error: 'STATE_CHANGED' });
      }
      return response(503, { error: 'UNAVAILABLE' });
    }
  };
}
