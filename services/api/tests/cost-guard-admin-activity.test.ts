import { describe, expect, it, vi } from 'vitest';
import {
  adminActivityRetention, CostGuardAdminActivity, isAdminActivityOperationLive, salesActivityKey,
} from '../src/integrations/cost-guard-admin-activity.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';

const actor = '11111111-1111-4111-8111-111111111111';
const token = 'header.payload.signature';
const operationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const day = 86_400_000;

describe('管理者の監視確認と保持期限', () => {
  it('操作記録24時間と監査90日を別々に計算しTTL秒は切り上げる', () => {
    const now = 1_001;
    expect(adminActivityRetention(now)).toEqual({
      operationExpiresAtMs: now + day,
      operationTtlAt: Math.ceil((now + day) / 1_000),
      auditExpiresAtMs: now + 90 * day,
      auditTtlAt: Math.ceil((now + 90 * day) / 1_000),
    });
    const exact = adminActivityRetention(1_000);
    expect(exact.operationTtlAt * 1_000).toBe(exact.operationExpiresAtMs);
    expect(exact.auditTtlAt * 1_000).toBe(exact.auditExpiresAtMs);
  });

  it.each([-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER])(
    '不正または期限計算で桁あふれする時刻 %s は拒否する', (now) => {
      expect(() => adminActivityRetention(now)).toThrow();
    },
  );

  it('操作記録は24時間直前まで有効で期限時以降は無効、不正や未来の記録は拒否する', () => {
    const start = 1_000;
    const expires = adminActivityRetention(start).operationExpiresAtMs;
    expect(isAdminActivityOperationLive(expires - 1, start, expires)).toBe(true);
    expect(isAdminActivityOperationLive(expires, start, expires)).toBe(false);
    expect(isAdminActivityOperationLive(expires + 1, start, expires)).toBe(false);
    expect(() => isAdminActivityOperationLive(start - 1, start, expires)).toThrow();
    expect(() => isAdminActivityOperationLive(start, start, expires + 1)).toThrow();
  });

  it('再送対策が未確定の間は認証済みでも新規操作を書き込まない', async () => {
    const store = new MemoryCostGuardStore();
    const verify = vi.fn(async () => actor);
    const activity = new CostGuardAdminActivity(store, verify, () => 1_000);
    await expect(activity.recordMonitoringConfirmation(token, operationId))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(verify).toHaveBeenCalledOnce();
    expect(await store.read(salesActivityKey)).toBeUndefined();
    expect(await store.read({ pk: 'SALES_ADMIN_ACTIVITY_OP', sk: operationId })).toBeUndefined();
  });

  it('期限直前・期限時・期限後とTTL削除後の同一操作をいずれも活動にしない', async () => {
    const store = new MemoryCostGuardStore();
    const key = { pk: 'SALES_ADMIN_ACTIVITY_OP', sk: operationId };
    const retention = adminActivityRetention(1_000);
    await store.transact(async (tx) => {
      await tx.get(salesActivityKey);
      tx.put(salesActivityKey, { lastActivityAtMs: 1_000 });
      await tx.get(key);
      tx.put(key, { actor, expiresAtMs: retention.operationExpiresAtMs, ttlAt: retention.operationTtlAt });
    });
    const original = await store.read(salesActivityKey);
    let now = retention.operationExpiresAtMs - 1;
    const activity = new CostGuardAdminActivity(store, async () => actor, () => now);
    for (const instant of [now, now + 1, now + 2]) {
      now = instant;
      await expect(activity.recordMonitoringConfirmation(token, operationId))
        .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(await store.read(salesActivityKey)).toEqual(original);
    }
    await store.transact(async (tx) => {
      await tx.get(key);
      tx.delete(key);
    });
    await expect(activity.recordMonitoringConfirmation(token, operationId))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await store.read(salesActivityKey)).toEqual(original);
    expect(await store.read(key)).toBeUndefined();
  });

  it('未認証や不正な操作IDを拒否する', async () => {
    const store = new MemoryCostGuardStore();
    const activity = new CostGuardAdminActivity(store, async () => actor);
    await expect(activity.recordMonitoringConfirmation('', operationId))
      .rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(activity.recordMonitoringConfirmation(token, 'invalid'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await store.read(salesActivityKey)).toBeUndefined();
  });
});
