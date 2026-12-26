import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, ScanCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { PlanChangeMonitor } from '../src/integrations/plan-change-monitor.js';
import {
  PlanChangeMonitorScan, type PlanChangeScanScope,
} from '../src/integrations/plan-change-monitor-scan.js';
import {
  LocalPlanChangeMonitorBoundary, type LocalPlanChangeAcceptance,
} from '../src/integrations/plan-change-monitor-boundary-local.js';

const scope: PlanChangeScanScope = {
  operation: 'collect', table: 'subscriptions', resourceId: 'local:table', jobId: 'monitor',
  runId: '57f26d92-1b14-4c80-a591-d085c7d26629', scheduledAtMs: 1000, acceptBeforeMs: 5000,
};
const cursor = { pk: 'OWNER#device:private', sk: 'PLAN_CHANGE_INTENT#private' };
const intent = { sk: 'PLAN_CHANGE_INTENT#private', status: 'reconcile_required', expiresAtMs: 0 };

function setup() {
  let now = 1000;
  let failScan = false;
  let failResponse = false;
  let singlePage = false;
  let beforeDelivery: (() => void) | undefined;
  let beforeAccept: (() => void) | undefined;
  const records = new Map<string, Record<string, unknown>>();
  const tokens = new Map<string, string>();
  const notify = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn(async (command: unknown) => {
    if (command instanceof ScanCommand) {
      if (failScan) throw new Error('scan failure');
      if (singlePage) return { Items: [intent] };
      return command.input.ExclusiveStartKey
        ? { Items: [intent] }
        : { Items: [], LastEvaluatedKey: cursor };
    }
    if (command instanceof GetCommand) return { Item: records.get(String(command.input.Key?.pk)) };
    if (command instanceof PutCommand) throw new Error('existing-only local database');
    if (command instanceof UpdateCommand) {
      const record = records.get(String(command.input.Key?.pk));
      const values = command.input.ExpressionAttributeValues;
      if (!record || !values) throw new Error('missing');
      if (values[':delivered']) {
        if (record.status !== 'delivering' || record.leaseOwner !== values[':owner'] ||
            Number(record.leaseUntilMs) <= Number(values[':now'])) throw new Error('stale lease');
        record.status = 'delivered';
        record.ttlAt = values[':ttlAt'];
        record.retainUntilMs = values[':retainUntilMs'];
        delete record.leaseOwner;
        delete record.leaseUntilMs;
      } else {
        if (record.status !== 'pending' &&
            !(record.status === 'delivering' && Number(record.leaseUntilMs) <= Number(values[':now']))) {
          throw new Error('lease taken');
        }
        record.status = 'delivering';
        record.leaseOwner = values[':owner'];
        record.leaseUntilMs = values[':until'];
      }
      return {};
    }
    throw new Error('unexpected command');
  });
  const db = { send } as unknown as DynamoDBDocumentClient;
  // 実暗号器ではなく、テスト内だけの不透明なトークン。
  const codec = {
    seal: async (_scope: PlanChangeScanScope, plaintext: string) => {
      const id = randomUUID();
      tokens.set(id, plaintext);
      return id;
    },
    open: async (_scope: PlanChangeScanScope, token: string) => {
      const plaintext = tokens.get(token);
      if (!plaintext) throw new Error('unknown cursor');
      return plaintext;
    },
  };
  const accept = vi.fn<LocalPlanChangeAcceptance['accept']>(async (request, counts) => {
    beforeAccept?.();
    if (now < request.scheduledAtMs || now > request.acceptBeforeMs) return 'rejected';
    const pk = `PLAN_CHANGE_MONITOR#${request.runId}`;
    const previous = records.get(pk);
    if (previous) {
      const saved = previous.acceptanceScope as Record<string, unknown> | undefined;
      return saved && Object.keys(saved).length === Object.keys(request).length &&
        Object.entries(request).every(([key, value]) => saved[key] === value) ? 'existing' : 'conflict';
    }
    const hasPending = counts.expiredIssued > 0 || counts.awaitingStore > 0 || counts.reconcileRequired > 0;
    records.set(pk, {
      pk, sk: 'RUN', deliveryId: randomUUID(), scheduledAtMs: request.scheduledAtMs,
      acceptBeforeMs: request.acceptBeforeMs, acceptanceScope: { ...request },
      counts, status: hasPending ? 'pending' : 'clear',
      ...(hasPending ? {} : { retainUntilMs: now + 20_000, ttlAt: Math.floor((now + 20_000) / 1000) + 1 }),
    });
    if (failResponse) return 'unknown';
    return 'accepted';
  });
  const monitor = new PlanChangeMonitor(scope.table, { send: notify }, 1, 1000, 500, 20_000, () => now, db);
  const scan = new PlanChangeMonitorScan(db, codec, 1, () => now);
  const delivery = {
    deliverExisting: async (request: Readonly<PlanChangeScanScope>) => {
      beforeDelivery?.();
      return monitor.run(request.runId, request.scheduledAtMs, request.acceptBeforeMs);
    },
  };
  return {
    boundary: new LocalPlanChangeMonitorBoundary(scan, { accept }, delivery, () => now),
    monitor, accept, notify, records, send,
    setTime: (value: number) => { now = value; },
    setFailScan: (value: boolean) => { failScan = value; },
    setFailResponse: (value: boolean) => { failResponse = value; },
    setBeforeAccept: (fn: () => void) => { beforeAccept = fn; },
    setBeforeDelivery: (fn: () => void) => { beforeDelivery = fn; },
    setSinglePage: (value: boolean) => { singlePage = value; },
  };
}

it('部分集計を保存せず、最終ページ後に条件付き確定して既存監視で配送する', async () => {
  const { boundary, accept, notify, records } = setup();
  const first = await boundary.advance(scope);
  expect(first.status).toBe('incomplete');
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  expect(accept).not.toHaveBeenCalled();
  expect(records.size).toBe(0);
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'sender_confirmed' });
  expect(accept).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
  expect([...records.values()][0].status).toBe('delivered');
});

it('読取障害では確定・配送せず、保持したカーソルから再開できる', async () => {
  const { boundary, accept, notify, setFailScan } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  setFailScan(true);
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({
    status: 'scan_failed', nextCursor: first.nextCursor,
  });
  expect(accept).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  setFailScan(false);
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'sender_confirmed' });
});

it('確定時に期限を超えた場合は保存も配送も行わない', async () => {
  const { boundary, records, notify, setTime, setBeforeAccept } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  setBeforeAccept(() => setTime(5001));
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'rejected' });
  expect(records.size).toBe(0);
  expect(notify).not.toHaveBeenCalled();
});

it('配送先未接続・配送失敗は未確認のまま、同じ配送IDで既存監視から再送する', async () => {
  const { boundary, monitor, notify, records, setTime } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  notify.mockRejectedValueOnce(new Error('not connected'));
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'delivery_unconfirmed' });
  expect([...records.values()][0].status).toBe('delivering');
  setTime(2000);
  await expect(monitor.run(scope.runId, scope.scheduledAtMs, scope.acceptBeforeMs))
    .resolves.toMatchObject({ reconcileRequired: 1 });
  expect(notify.mock.calls[0][0]).toBe(notify.mock.calls[1][0]);
});

it('確定結果の喪失は未確認とし、同じ実行の再送で既存記録を利用する', async () => {
  const { boundary, notify, records, setFailResponse } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  setFailResponse(true);
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'acceptance_unconfirmed' });
  expect(records.size).toBe(1);
  expect(notify).not.toHaveBeenCalled();
  setFailResponse(false);
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'sender_confirmed' });
  expect(records.size).toBe(1);
});

it('同時確定は同じレコードを使用し、配送リースが重複送信を防ぐ', async () => {
  const { boundary, records, notify } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  const results = await Promise.all([
    boundary.advance(scope, first.nextCursor), boundary.advance(scope, first.nextCursor),
  ]);
  expect(results.map((result) => result.status)).toContain('sender_confirmed');
  expect(results.every((result) =>
    result.status === 'sender_confirmed' || result.status === 'delivery_unconfirmed')).toBe(true);
  expect(records.size).toBe(1);
  expect(notify).toHaveBeenCalledOnce();
});

it('実行IDが同じでも別ジョブとの衝突は既存記録を再利用しない', async () => {
  const { boundary, records, notify } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'sender_confirmed' });
  const other = { ...scope, jobId: 'other-job' };
  const otherFirst = await boundary.advance(other);
  if (otherFirst.status !== 'incomplete') throw new Error('cursor expected');
  await expect(boundary.advance(other, otherFirst.nextCursor)).resolves.toEqual({ status: 'conflict' });
  expect(records.size).toBe(1);
  expect(notify).toHaveBeenCalledOnce();
});

it('確定後に記録が消えた場合、既存限定の模擬DBは再作成や配送を許さない', async () => {
  const { boundary, records, notify, send, setBeforeDelivery, setSinglePage } = setup();
  const first = await boundary.advance(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  setBeforeDelivery(() => {
    records.clear();
    setSinglePage(true);
  });
  await expect(boundary.advance(scope, first.nextCursor)).resolves.toEqual({ status: 'delivery_unconfirmed' });
  expect(send.mock.calls.some(([command]) => command instanceof PutCommand)).toBe(true);
  expect(records.size).toBe(0);
  expect(notify).not.toHaveBeenCalled();
});
