import { describe, expect, it } from 'vitest';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';
import { createCostGuardSwitchAdmin } from '../src/sales-admin-cost-guard.js';

const token = 'Bearer a.b.c';
const actor = '11111111-2222-4333-8444-555555555555';

function fixture() {
  const switches = new CostGuardSwitches(new MemoryCostGuardStore(), () => Date.UTC(2026, 11, 25, 3));
  const admin = createCostGuardSwitchAdmin(switches, async () => actor);
  const post = (body: unknown) => admin({
    method: 'POST', path: '/v1/admin/cost-guard/switches', authorization: token, body: JSON.stringify(body),
  });
  const list = async () => JSON.parse((await admin({
    method: 'GET', path: '/v1/admin/cost-guard/switches', authorization: token, body: '',
  })).body) as { switches: { switch: string; state: string; revision: string | null; causes: unknown[] }[] };
  return { switches, admin, post, list };
}

describe('CostGuard 停止スイッチの管理 API', () => {
  it('未初期化のスイッチは停止として表示し、検知 ID を返さない', async () => {
    const { switches, list } = fixture();
    await switches.changeManual('call', 'on', 'off', null, actor, 'recovery');
    await switches.stop('call', 'detection-secret-id', 'callUnitCost');
    const listed = await list();
    expect(listed.switches.map((item) => [item.switch, item.state])).toEqual([
      ['chatFree', 'off'], ['chatPaid', 'off'], ['occupation', 'off'], ['call', 'off'],
    ]);
    expect(listed.switches[3]?.causes).toEqual([{ code: 'callUnitCost', scope: 'all' }]);
    expect(JSON.stringify(listed)).not.toContain('detection-secret-id');
  });

  it('自動停止は recovery 理由の手動操作でだけ復旧でき、古いリビジョンは 409 にする', async () => {
    const { switches, post, list } = fixture();
    await switches.changeManual('call', 'on', 'off', null, actor, 'recovery');
    const stopped = await switches.stop('call', 'detection-1', 'monthlyCost');

    const wrongReason = await post({
      feature: 'call', state: 'on', expectedState: 'off', expectedRevision: stopped.revision, reason: 'release',
    });
    expect(wrongReason.statusCode).toBe(400);
    const stale = await post({
      feature: 'call', state: 'on', expectedState: 'off', expectedRevision: '00000000-0000-4000-8000-000000000000',
      reason: 'recovery',
    });
    expect(stale.statusCode).toBe(409);
    const recovered = await post({
      feature: 'call', state: 'on', expectedState: 'off', expectedRevision: stopped.revision, reason: 'recovery',
    });
    expect(recovered.statusCode).toBe(200);
    expect((await list()).switches.find((item) => item.switch === 'call')?.state).toBe('on');
  });

  it('手動停止は理由を問わず受け付ける', async () => {
    const { switches, post } = fixture();
    const on = await switches.changeManual('chatPaid', 'on', 'off', null, actor, 'recovery');
    const stopped = await post({
      feature: 'chatPaid', state: 'off', expectedState: 'on', expectedRevision: on.revision, reason: 'incident',
    });
    expect(stopped.statusCode).toBe(200);
    expect((await switches.read('chatPaid')).state).toBe('off');
  });

  it('販売スイッチ・不正な値・認証なしは変更しない', async () => {
    const { switches, admin, post } = fixture();
    for (const body of [
      { feature: 'sales', state: 'on', expectedState: 'off', expectedRevision: null, reason: 'recovery' },
      { feature: 'call', state: 'newDevicesOnly', expectedState: 'off', expectedRevision: null, reason: 'recovery' },
      { feature: 'call', state: 'on', expectedState: 'off', expectedRevision: null, reason: 'recovery', extra: 1 },
    ]) {
      expect((await post(body)).statusCode).toBe(400);
    }
    expect((await switches.read('sales')).state).toBe('off');
    expect((await admin({ method: 'GET', path: '/v1/admin/cost-guard/switches', body: '' })).statusCode).toBe(401);
    const auto = createCostGuardSwitchAdmin(switches, async () => 'auto');
    expect((await auto({
      method: 'GET', path: '/v1/admin/cost-guard/switches', authorization: token, body: '',
    })).statusCode).toBe(401);
  });

  it('スイッチの読み取り失敗は 503 にする', async () => {
    const admin = createCostGuardSwitchAdmin({
      read: async () => { throw new Error('read failed'); },
      changeManual: async () => { throw new Error('write failed'); },
    }, async () => actor);
    expect((await admin({
      method: 'GET', path: '/v1/admin/cost-guard/switches', authorization: token, body: '',
    })).statusCode).toBe(503);
  });
});
