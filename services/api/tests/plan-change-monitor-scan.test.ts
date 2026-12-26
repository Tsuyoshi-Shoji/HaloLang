import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { GetCommand, PutCommand, ScanCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { PlanChangeMonitor, type PlanChangeMonitorObservation } from '../src/integrations/plan-change-monitor.js';
import {
  accumulatePlanChangePage, planChangeScanCommand, PlanChangeMonitorScan, type PlanChangeScanScope,
} from '../src/integrations/plan-change-monitor-scan.js';

const scope: PlanChangeScanScope = {
  operation: 'collect', table: 'subscriptions', resourceId: 'local:table', jobId: 'monitor',
  runId: '57f26d92-1b14-4c80-a591-d085c7d26629', scheduledAtMs: 1000, acceptBeforeMs: 5000,
};
const secret = randomBytes(32);
const codec = {
  async seal(s: PlanChangeScanScope, plaintext: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(s)));
    return Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]).toString('base64');
  },
  async open(s: PlanChangeScanScope, token: string) {
    const data = Buffer.from(token, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', secret, data.subarray(0, 12));
    cipher.setAAD(Buffer.from(JSON.stringify(s)));
    cipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString();
  },
};
const intent = (status: string, expiresAtMs: number) => ({
  sk: 'PLAN_CHANGE_INTENT#private', status, expiresAtMs,
});
const cursor = { pk: 'OWNER#device:private', sk: 'PLAN_CHANGE_INTENT#private' };
const expected = {
  observedFromMs: 1000, expiredIssued: 1, awaitingStore: 1, expiredAwaitingStore: 0, reconcileRequired: 1,
};

it('共通の走査条件は既存監視と同一で、継続キーは指定された場合だけ設定する', () => {
  const first = planChangeScanCommand('subscriptions').input;
  expect(first).toEqual({
    TableName: 'subscriptions',
    ConsistentRead: true,
    FilterExpression: 'begins_with(pk, :owner) AND begins_with(sk, :intent)',
    ProjectionExpression: 'sk, #status, expiresAtMs',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: { ':owner': 'OWNER#device:', ':intent': 'PLAN_CHANGE_INTENT#' },
    Limit: 25,
  });
  expect(planChangeScanCommand('subscriptions', cursor).input).toEqual({ ...first, ExclusiveStartKey: cursor });
});

it('共通集計は観測時刻の境界と既存の各状態を区別し、入力を変更しない', () => {
  const initial = {
    observedFromMs: 1000, expiredIssued: 1, awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0,
  };
  expect(accumulatePlanChangePage(initial, [
    intent('issued', 999), intent('issued', 1000), intent('issued', 1001),
    intent('awaiting_store', 1000), intent('awaiting_store', 1001),
    intent('reconcile_required', 0), intent('completed', 0),
  ])).toEqual({
    observedFromMs: 1000, expiredIssued: 3, awaitingStore: 2, expiredAwaitingStore: 1, reconcileRequired: 1,
  });
  expect(initial.expiredIssued).toBe(1);
  expect(accumulatePlanChangePage(initial, undefined)).toEqual(initial);
});

it('共通集計は不正項目が途中にあっても部分件数を入力へ反映しない', () => {
  const initial = {
    observedFromMs: 1000, expiredIssued: 0, awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0,
  };
  for (const invalid of [
    intent('unknown', 0), intent('issued', -1), intent('issued', Number.MAX_SAFE_INTEGER + 1),
    { sk: 'invalid', status: 'issued', expiresAtMs: 0 },
  ]) {
    expect(() => accumulatePlanChangePage(initial, [intent('issued', 0), invalid]))
      .toThrow(expect.objectContaining({ statusCode: 503 }));
    expect(initial.expiredIssued).toBe(0);
  }
});

it.each([
  {
    name: '複数ページ',
    pages: [{ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor },
      { Items: [intent('awaiting_store', 1001), intent('reconcile_required', 0)] }],
    maxPages: 2, success: true,
  },
  {
    name: '途中の不正データ',
    pages: [{ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor },
      { Items: [intent('invalid', 0)] }],
    maxPages: 2, success: false,
  },
  {
    name: '途中の読取障害',
    pages: [{ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor }, new Error('read failed')],
    maxPages: 2, success: false,
  },
  {
    name: 'ページ数超過',
    pages: [{ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor }],
    maxPages: 1, success: false,
  },
])('親への共通化案は既存監視と同じ結果になる: $name', async ({ pages, maxPages, success }) => {
  function database() {
    let index = 0;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof ScanCommand) {
        const page = pages[index++];
        if (page instanceof Error) throw page;
        if (!page) throw new Error('unexpected scan');
        return page;
      }
      if (command instanceof GetCommand || command instanceof PutCommand || command instanceof UpdateCommand) return {};
      throw new Error('unexpected command');
    });
    return { send, db: { send } as unknown as DynamoDBDocumentClient };
  }
  const existing = database();
  const proposed = database();
  const notify = vi.fn().mockResolvedValue(undefined);
  const monitor = new PlanChangeMonitor('subscriptions', { send: notify }, maxPages, 10_000, 5000, 20_000,
    () => 1000, existing.db);
  async function proposedScan(): Promise<PlanChangeMonitorObservation> {
    let counts = {
      observedFromMs: 1000, expiredIssued: 0, awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0,
    };
    let key: Record<string, unknown> | undefined;
    let scanned = 0;
    do {
      if (++scanned > maxPages) throw new Error('page limit');
      const page = await proposed.db.send(planChangeScanCommand('subscriptions', key));
      counts = accumulatePlanChangePage(counts, page.Items);
      key = page.LastEvaluatedKey;
    } while (key);
    return counts;
  }
  if (success) {
    await expect(monitor.run(scope.runId, 1000, 5000)).resolves.toEqual(expected);
    await expect(proposedScan()).resolves.toEqual(expected);
  } else {
    await expect(monitor.run(scope.runId, 1000, 5000)).rejects.toMatchObject({ statusCode: 503 });
    await expect(proposedScan()).rejects.toThrow();
    expect(existing.send.mock.calls.some(([command]) => command instanceof PutCommand)).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  }
  const commands = (calls: [unknown][]) => calls
    .map(([command]) => command).filter((command): command is ScanCommand => command instanceof ScanCommand)
    .map((command) => command.input);
  expect(commands(existing.send.mock.calls)).toEqual(commands(proposed.send.mock.calls));
});

function setup(maxPages = 1) {
  let now = 1000;
  const send = vi.fn();
  const db = { send } as unknown as DynamoDBDocumentClient;
  return {
    scan: new PlanChangeMonitorScan(db, codec, maxPages, () => now), send,
    setTime: (value: number) => { now = value; },
  };
}

it('ページ境界を暗号化したカーソルで再開し、固定した観測時刻で全件集計する', async () => {
  const { scan, send, setTime } = setup();
  send.mockResolvedValueOnce({ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  expect(first.status).toBe('incomplete');
  if (first.status !== 'incomplete') throw new Error('incomplete expected');
  expect(first.nextCursor).not.toContain('private');
  expect(first).not.toHaveProperty('counts');
  setTime(2000);
  send.mockResolvedValueOnce({ Items: [intent('awaiting_store', 1001), intent('reconcile_required', 0)] });
  await expect(scan.collect(scope, first.nextCursor)).resolves.toEqual({ status: 'complete', counts: expected });
  expect(send.mock.calls[1][0].input.ExclusiveStartKey).toEqual(cursor);
});

it('途中の読み取り失敗後、最後に確定したページから再開し二重計上しない', async () => {
  const { scan, send } = setup(2);
  send.mockResolvedValueOnce({ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor })
    .mockRejectedValueOnce(new Error('read failed'));
  const failed = await scan.collect(scope);
  expect(failed.status).toBe('scan_failed');
  if (failed.status !== 'scan_failed') throw new Error('scan failure expected');
  expect(failed.nextCursor).toBeTruthy();
  send.mockResolvedValueOnce({ Items: [intent('awaiting_store', 1001), intent('reconcile_required', 0)] });
  await expect(scan.collect(scope, failed.nextCursor)).resolves.toEqual({ status: 'complete', counts: expected });
});

it('初回の読取障害は空のカーソルを返し、同じ実行を最初から再開できる', async () => {
  const { scan, send } = setup();
  send.mockRejectedValueOnce(new Error('read failed'));
  await expect(scan.collect(scope)).resolves.toEqual({ status: 'scan_failed', nextCursor: null });
  send.mockResolvedValueOnce({ Items: [intent('reconcile_required', 0)] });
  await expect(scan.collect(scope)).resolves.toMatchObject({
    status: 'complete', counts: { reconcileRequired: 1 },
  });
});

it('同じ継続要求の並行実行は同じ集計結果を返し、外部確定は行わない', async () => {
  const { scan, send } = setup();
  send.mockResolvedValueOnce({ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete') throw new Error('incomplete expected');
  send.mockResolvedValue({ Items: [intent('awaiting_store', 1001), intent('reconcile_required', 0)] });
  const results = await Promise.all([scan.collect(scope, first.nextCursor), scan.collect(scope, first.nextCursor)]);
  expect(results).toEqual([{ status: 'complete', counts: expected }, { status: 'complete', counts: expected }]);
});

it('異なる実行・改ざん・期限切れ・不正なページを拒否する', async () => {
  const { scan, send, setTime } = setup();
  send.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete' || !first.nextCursor) throw new Error('cursor expected');
  const other = { ...scope, runId: 'b6fce201-9185-42ed-bff0-e069dc0451de' };
  await expect(scan.collect(other, first.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
  const bytes = Buffer.from(first.nextCursor, 'base64');
  bytes[15] ^= 1;
  await expect(scan.collect(scope, bytes.toString('base64'))).rejects.toMatchObject({ statusCode: 503 });
  send.mockResolvedValueOnce({ Items: [intent('unknown', 0)] });
  await expect(scan.collect(scope, first.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
  setTime(5001);
  await expect(scan.collect(scope, first.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
});

it('同じ継続キーの繰り返しを拒否し、不完全な集計を完了にしない', async () => {
  const { scan, send } = setup();
  send.mockResolvedValue({ Items: [], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete') throw new Error('incomplete expected');
  await expect(scan.collect(scope, first.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
});

it('別のページを経由して以前の継続キーに戻る循環も拒否する', async () => {
  const { scan, send } = setup();
  const other = { pk: 'OWNER#device:other', sk: 'PLAN_CHANGE_INTENT#other' };
  send.mockResolvedValueOnce({ Items: [intent('issued', 0)], LastEvaluatedKey: cursor })
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: other })
    .mockResolvedValueOnce({ Items: [intent('issued', 0)], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  const second = await scan.collect(scope, first.nextCursor);
  if (second.status !== 'incomplete') throw new Error('cursor expected');
  await expect(scan.collect(scope, second.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
});

it('空の継続キーは最終ページだが、空でない不正なキーは拒否する', async () => {
  const { scan, send } = setup();
  send.mockResolvedValueOnce({ Items: [intent('issued', 0)], LastEvaluatedKey: {} });
  await expect(scan.collect(scope)).resolves.toMatchObject({
    status: 'complete', counts: { expiredIssued: 1 },
  });
  for (const invalid of [null, [], 12, { pk: 'missing-sk' }]) {
    send.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: invalid });
    await expect(scan.collect(scope)).rejects.toMatchObject({ statusCode: 503 });
  }
});

it('継続後または同一呼び出し内で時計が巻き戻れば確定しない', async () => {
  const { scan, send, setTime } = setup();
  setTime(2000);
  send.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  setTime(1500);
  await expect(scan.collect(scope, first.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).toHaveBeenCalledTimes(1);

  const times = [1000, 2000, 1500];
  const next = { pk: 'OWNER#device:other', sk: 'PLAN_CHANGE_INTENT#other' };
  const database = {
    send: vi.fn().mockResolvedValueOnce({ Items: [], LastEvaluatedKey: cursor })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: next }),
  };
  const multi = new PlanChangeMonitorScan(database as unknown as DynamoDBDocumentClient, codec, 2,
    () => times.shift() ?? 1500);
  await expect(multi.collect(scope)).rejects.toMatchObject({ statusCode: 503 });
});

it('循環検出に必要な履歴が上限を超えた場合は部分集計を完了扱いしない', async () => {
  const { scan, send } = setup(30);
  let page = 0;
  send.mockImplementation(async () => ({
    Items: [intent('issued', 0)],
    LastEvaluatedKey: { pk: `${'x'.repeat(2000)}${page++}`, sk: 'key' },
  }));
  await expect(scan.collect(scope)).rejects.toMatchObject({ statusCode: 503 });
  expect(page).toBeGreaterThan(1);
});

it('履歴を持たない旧形式カーソルを継続せず、最初からの再走査を要求する', async () => {
  const { scan, send } = setup();
  const old = await codec.seal(scope, JSON.stringify({
    version: 1, scope, key: cursor,
    counts: { observedFromMs: 1000, expiredIssued: 1, awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0 },
  }));
  await expect(scan.collect(scope, old)).rejects.toMatchObject({ statusCode: 503 });
  expect(send).not.toHaveBeenCalled();
});

it('走査の待機中に呼び出し元がスコープを変更してもカーソルの対象は変わらない', async () => {
  const { scan, send } = setup();
  const request = { ...scope };
  send.mockImplementationOnce(async () => {
    request.jobId = 'different';
    return { Items: [], LastEvaluatedKey: cursor };
  });
  const first = await scan.collect(request);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  send.mockResolvedValueOnce({ Items: [] });
  await expect(scan.collect(scope, first.nextCursor)).resolves.toMatchObject({ status: 'complete' });
});

it('状態の型や項目一覧が不正なページは完了させず、同じページから再試行できる', async () => {
  const { scan, send } = setup();
  send.mockResolvedValueOnce({ Items: [intent('issued', 0)], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete') throw new Error('cursor expected');
  for (const items of [
    null, {}, [{ ...intent('issued', 0), status: ['reconcile_required'] }],
  ]) {
    send.mockResolvedValueOnce({ Items: items });
    await expect(scan.collect(scope, first.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
    expect(send.mock.calls.at(-1)?.[0].input.ExclusiveStartKey).toEqual(cursor);
  }
  send.mockResolvedValueOnce({ Items: [intent('reconcile_required', 0)] });
  await expect(scan.collect(scope, first.nextCursor)).resolves.toMatchObject({
    status: 'complete', counts: { expiredIssued: 1, reconcileRequired: 1 },
  });
});

it('安全な整数を超える集計は確定しない', () => {
  const counts = {
    observedFromMs: 1000, expiredIssued: Number.MAX_SAFE_INTEGER,
    awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0,
  };
  expect(() => accumulatePlanChangePage(counts, [intent('issued', 0)]))
    .toThrow(expect.objectContaining({ statusCode: 503 }));
  expect(counts.expiredIssued).toBe(Number.MAX_SAFE_INTEGER);
});

it('継続中にレコードが変われば集計は観測時点の混在でありスナップショットではない', async () => {
  const { scan, send } = setup();
  send.mockResolvedValueOnce({ Items: [intent('issued', 1000)], LastEvaluatedKey: cursor });
  const first = await scan.collect(scope);
  if (first.status !== 'incomplete') throw new Error('incomplete expected');
  send.mockResolvedValueOnce({ Items: [intent('completed', 1000)] });
  await expect(scan.collect(scope, first.nextCursor)).resolves.toMatchObject({
    status: 'complete', counts: { expiredIssued: 1, reconcileRequired: 0 },
  });
});
