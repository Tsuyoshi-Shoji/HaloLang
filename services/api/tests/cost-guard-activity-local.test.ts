import { describe, expect, it } from 'vitest';
import {
  LocalActivityFenceSimulation, type LocalActivityPermit,
} from '../src/integrations/cost-guard-activity-local.js';

const day = 86_400_000;

function setup() {
  let now: number | undefined = 1_000;
  const model = new LocalActivityFenceSimulation(() => now, 'epoch-a', 'key-a');
  const permit = (overrides: Partial<LocalActivityPermit> = {}): LocalActivityPermit => ({
    actor: 'admin-a', operationId: 'operation-a', confirmedAtMs: 1_000, issuedAtMs: 1_000,
    expiresAtMs: 1_000 + 30 * day, epoch: 'epoch-a', expectedCounter: 0, keyGeneration: 'key-a',
    ...overrides,
  });
  const confirm = (value: LocalActivityPermit, beforeCommit?: () => Promise<void>) =>
    model.confirm({ authenticatedActor: value.actor, permit: value, verifiedForTest: true }, beforeCommit);
  return {
    model, permit, confirm,
    get now() { return now; }, set now(value: number | undefined) { now = value; },
  };
}

describe('共通カウンターと期限付き許可の単一プロセス模擬', () => {
  it('応答喪失後の同一再送は活動とフェンスを再更新しない', async () => {
    const f = setup();
    const p = f.permit();
    expect(await f.confirm(p)).toBe('recorded');
    expect(await f.confirm(p)).toBe('replayed');
    expect(f.model.snapshot()).toEqual({
      fence: { epoch: 'epoch-a', counter: 1 }, lastConfirmedAtMs: 1_000, operationCount: 1, auditCount: 1,
    });
  });

  it('同一操作IDで異なる確認内容を再送すると再確認を要求する', async () => {
    const f = setup();
    await f.confirm(f.permit());
    await expect(f.confirm(f.permit({ confirmedAtMs: 999 }))).rejects.toThrow('CONFIRM_AGAIN');
    expect(f.model.snapshot()).toMatchObject({ fence: { counter: 1 }, lastConfirmedAtMs: 1_000, auditCount: 1 });
  });

  it('24時間後に操作記録を消しても確定済みの古いフェンスを再実行できない', async () => {
    const f = setup();
    const p = f.permit();
    await f.confirm(p);
    f.now = 1_000 + day;
    f.model.simulateExpiryCleanup();
    expect(f.model.snapshot().operationCount).toBe(0);
    await expect(f.confirm(p)).rejects.toThrow('CONFIRM_AGAIN');
    expect(f.model.snapshot().fence).toEqual({ epoch: 'epoch-a', counter: 1 });
    expect(f.model.snapshot().auditCount).toBe(1);
    f.now = 1_000 + 90 * day;
    f.model.simulateExpiryCleanup();
    expect(f.model.snapshot().auditCount).toBe(0);
  });

  it('同じフェンスの同時操作は片方だけ確定し、他方は再確認を要求する', async () => {
    const f = setup();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const a = f.confirm(f.permit(), () => wait);
    const b = f.confirm(f.permit({ actor: 'admin-b', operationId: 'operation-b' }), () => wait);
    release();
    const outcomes = await Promise.allSettled([a, b]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(f.model.snapshot()).toMatchObject({ fence: { epoch: 'epoch-a', counter: 1 }, auditCount: 1 });
  });

  it('古い確認時刻の後着は管理者に再確認を求め、活動時刻を更新しない', async () => {
    const f = setup();
    await f.confirm(f.permit());
    f.now = 2_000;
    await expect(f.confirm(f.permit({
      operationId: 'operation-b', expectedCounter: 1, confirmedAtMs: 999,
    }))).rejects.toThrow('CONFIRM_AGAIN');
    expect(f.model.snapshot()).toMatchObject({ lastConfirmedAtMs: 1_000, auditCount: 1 });
  });

  it('長く遅延した初回確定も模擬時刻ではなく元の確認時刻を記録する', async () => {
    const f = setup();
    const p = f.permit();
    await f.confirm(p, async () => { f.now = 1_000 + 15 * day; });
    expect(f.model.snapshot().lastConfirmedAtMs).toBe(1_000);
    expect(f.now! - f.model.snapshot().lastConfirmedAtMs!).toBeGreaterThanOrEqual(14 * day);
  });

  it('欠落・復元巻戻り・別世代は外部アンカーとの不一致として拒否する', async () => {
    const f = setup();
    await f.confirm(f.permit());
    const next = f.permit({ operationId: 'operation-b', expectedCounter: 1, confirmedAtMs: 1_001, issuedAtMs: 1_001 });
    f.now = 1_001;
    for (const restored of [undefined, { epoch: 'epoch-a', counter: 0 }, { epoch: 'epoch-b', counter: 1 }]) {
      f.model.simulateFenceRestore(restored);
      await expect(f.confirm(next)).rejects.toThrow();
    }
    expect(f.model.snapshot()).toMatchObject({ lastConfirmedAtMs: 1_000, auditCount: 1 });
  });

  it('鍵失効・署名不能・主体不一致は拒否する', async () => {
    const f = setup();
    const p = f.permit();
    await expect(f.model.confirm({ authenticatedActor: 'admin-b', permit: p, verifiedForTest: true })).rejects.toThrow();
    await expect(f.model.confirm({ authenticatedActor: p.actor, permit: p, verifiedForTest: false })).rejects.toThrow();
    f.model.simulateKeyGeneration('key-b');
    await expect(f.confirm(p)).rejects.toThrow();
    expect(f.model.snapshot()).toMatchObject({ fence: { counter: 0 }, auditCount: 0 });
  });

  it('検証後の遅延中に期限切れ・鍵失効・時計不明になれば確定しない', async () => {
    for (const failure of ['expiry', 'key', 'clock'] as const) {
      const f = setup();
      const p = f.permit({ expiresAtMs: 2_000 });
      await expect(f.confirm(p, async () => {
        if (failure === 'expiry') f.now = 2_000;
        if (failure === 'key') f.model.simulateKeyGeneration(undefined);
        if (failure === 'clock') f.now = undefined;
      })).rejects.toThrow();
      expect(f.model.snapshot()).toMatchObject({ fence: { counter: 0 }, auditCount: 0 });
    }
  });
});
