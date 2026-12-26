import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { PlanChangeMonitor, type PlanChangeCursorScope } from '../src/integrations/plan-change-monitor.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const runId = '57f26d92-1b14-4c80-a591-d085c7d26629';
const context = { resourceId: 'local:table', jobId: 'plan-change-monitor' };
const key = randomBytes(32);
const cipher = {
  sealMonitorCursor: async (scope: PlanChangeCursorScope, value: string) => {
    const iv = randomBytes(12);
    const encryption = createCipheriv('aes-256-gcm', key, iv);
    encryption.setAAD(Buffer.from(JSON.stringify(scope)));
    const data = Buffer.concat([encryption.update(value, 'utf8'), encryption.final()]);
    return Buffer.concat([iv, encryption.getAuthTag(), data]).toString('base64');
  },
  openMonitorCursor: async (scope: PlanChangeCursorScope, value: string) => {
    const bytes = Buffer.from(value, 'base64');
    const decryption = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decryption.setAAD(Buffer.from(JSON.stringify(scope)));
    decryption.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decryption.update(bytes.subarray(28)), decryption.final()]).toString('utf8');
  },
};
const item = (status: string, expiresAtMs: number) => ({
  sk: 'PLAN_CHANGE_INTENT#apple#private-revision', status, expiresAtMs,
});

function setup(pages: { Items: ReturnType<typeof item>[]; LastEvaluatedKey?: Record<string, string> }[]) {
  let now = 1000;
  const records = new Map<string, Record<string, unknown>>();
  const notify = vi.fn().mockResolvedValue(undefined);
  let pageIndex = 0;
  send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand) {
      if (command.input.ExpressionAttributeValues?.[':prefix'] === 'PLAN_CHANGE_MONITOR#') {
        if (command.input.ExpressionAttributeValues[':pending'] === 'pending') {
          return { Items: [...records.values()].filter((record) =>
            record.status === 'pending' || record.status === 'delivering') };
        }
        const nowSeconds = Number(command.input.ExpressionAttributeValues[':now']);
        return { Items: [...records.values()].filter((record) =>
          (record.status === 'clear' || record.status === 'delivered') &&
          typeof record.ttlAt === 'number' && record.ttlAt <= nowSeconds) };
      }
      return pages[pageIndex++];
    }
    if (command instanceof GetCommand) return { Item: records.get(String(command.input.Key?.pk)) };
    if (command instanceof PutCommand) {
      const record = command.input.Item;
      if (!record || records.has(String(record.pk))) throw new Error('conflict');
      records.set(String(record.pk), { ...record });
      return {};
    }
    if (command instanceof DeleteCommand) {
      const pk = String(command.input.Key?.pk);
      const record = records.get(pk);
      const values = command.input.ExpressionAttributeValues;
      if (!record || !values || record.deliveryId !== values[':deliveryId'] || record.status !== values[':status'] ||
          record.ttlAt !== values[':ttl'] || record.acceptBeforeMs !== values[':acceptBefore'] ||
          record.retainUntilMs !== values[':retainUntil'] ||
          Number(record.ttlAt) > Number(values[':now'])) throw new Error('delete conflict');
      records.delete(pk);
      return {};
    }
    if (command instanceof UpdateCommand) {
      const record = records.get(String(command.input.Key?.pk));
      const values = command.input.ExpressionAttributeValues;
      if (!record || !values) throw new Error('missing');
      if (record.deliveryId !== values[':deliveryId']) throw new Error('delivery changed');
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
  return {
    monitor: new PlanChangeMonitor('table', { send: notify }, 4, 10_000, 5000, 20_000, () => now),
    notify,
    records,
    advance: (delta: number) => { now += delta; },
    clock: () => now,
  };
}

it('全ページを集計し、期限切れ・保留だけを識別情報なしで通知する', async () => {
  const { monitor, notify, records } = setup([
    { Items: [item('issued', 1000), item('issued', 1001), item('awaiting_store', 999)],
      LastEvaluatedKey: { pk: 'secret-device', sk: 'secret-key' } },
    { Items: [item('awaiting_store', 1001), item('reconcile_required', 900), item('completed', 900)] },
  ]);
  const counts = {
    observedFromMs: 1000, expiredIssued: 1, awaitingStore: 2, expiredAwaitingStore: 1, reconcileRequired: 1,
  };
  await expect(monitor.run(runId, 1000, 100_000)).resolves.toEqual(counts);
  expect(notify).toHaveBeenCalledOnce();
  expect(notify.mock.calls[0]?.[1]).toEqual(counts);
  const persisted = JSON.stringify([...records.values()]);
  expect(persisted).not.toContain('secret-device');
  expect(persisted).not.toContain('private-revision');
  expect(JSON.stringify(notify.mock.calls)).not.toContain('secret-device');
  expect(JSON.stringify(notify.mock.calls)).not.toContain('private-revision');
  for (const [command] of send.mock.calls) {
    if (command instanceof PutCommand) {
      expect(command.input.Item?.pk).toBe(`PLAN_CHANGE_MONITOR#${runId}`);
    } else if (command instanceof UpdateCommand) {
      expect(command.input.Key?.pk).toBe(`PLAN_CHANGE_MONITOR#${runId}`);
    }
  }
  expect([...records.values()][0]?.status).toBe('delivered');
  expect([...records.values()][0]?.ttlAt).toBe(101);
  await expect(monitor.run(runId, 1000, 100_000)).resolves.toEqual(counts);
  expect(notify).toHaveBeenCalledOnce();
  expect(send.mock.calls.filter(([command]) => command instanceof ScanCommand)).toHaveLength(2);
});

it('未期限の許可のみなら配送せず、期限内の awaiting_store は通常の件数として通知する', async () => {
  const first = setup([{ Items: [item('issued', 1001), item('completed', 900)] }]);
  await expect(first.monitor.run(runId, 1000, 100_000)).resolves.toEqual({
    observedFromMs: 1000, expiredIssued: 0, awaitingStore: 0, expiredAwaitingStore: 0, reconcileRequired: 0,
  });
  expect([...first.records.values()][0]?.ttlAt).toBe(101);
  expect(first.notify).not.toHaveBeenCalled();
  const second = setup([{ Items: [item('awaiting_store', 1001)] }]);
  await second.monitor.run(runId, 1000, 100_000);
  expect(second.notify.mock.calls[0]?.[1]).toMatchObject({
    awaitingStore: 1, expiredAwaitingStore: 0,
  });
});

it('配送失敗と同時再送は成功にせず、リース期限後に同じ配送IDで再送する', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
  notify.mockRejectedValueOnce(new Error('private-destination'));
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect([...records.values()][0]?.status).toBe('delivering');
  expect([...records.values()][0]).not.toHaveProperty('ttlAt');
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).toHaveBeenCalledTimes(1);
  advance(10_000);
  await expect(monitor.run(runId, 1000, 100_000)).resolves.toMatchObject({ reconcileRequired: 1 });
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
  expect([...records.values()][0]?.status).toBe('delivered');
});

it('再送走査後に記録が消失または置換されたとき、再作成や別の配送をしない', async () => {
  for (const replace of [false, true]) {
    const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
    notify.mockRejectedValueOnce(new Error('配送失敗'));
    await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
    advance(10_000);
    const pk = `PLAN_CHANGE_MONITOR#${runId}`;
    const original = send.getMockImplementation();
    if (!original) throw new Error('mock missing');
    send.mockImplementation(async (command: unknown) => {
      if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':pending'] === 'pending') {
        const record = records.get(pk);
        if (!record) throw new Error('record missing');
        const snapshot = { ...record };
        if (replace) records.set(pk, { ...record, deliveryId: 'b6fce201-9185-42ed-bff0-e069dc0451de' });
        else records.delete(pk);
        return { Items: [snapshot] };
      }
      return original(command);
    });
    const putsBefore = send.mock.calls.filter(([command]) => command instanceof PutCommand).length;
    await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({
      status: 'item_failed', itemFailures: 1, retried: 0,
    });
    expect(send.mock.calls.filter(([command]) => command instanceof PutCommand)).toHaveLength(putsBefore);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(records.has(pk)).toBe(replace);
  }
});

it('取得後に配送記録が置換されたとき、古い配送IDで新記録をリースしない', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  advance(10_000);
  const pk = `PLAN_CHANGE_MONITOR#${runId}`;
  const original = send.getMockImplementation();
  if (!original) throw new Error('mock missing');
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof UpdateCommand && command.input.ExpressionAttributeValues?.[':pending']) {
      const record = records.get(pk);
      if (!record) throw new Error('record missing');
      records.set(pk, { ...record, deliveryId: 'b6fce201-9185-42ed-bff0-e069dc0451de' });
    }
    return original(command);
  });
  await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({
    status: 'item_failed', itemFailures: 1, retried: 0,
  });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(records.get(pk)?.deliveryId).toBe('b6fce201-9185-42ed-bff0-e069dc0451de');
});

it('期限切れリースの配送完了は後続の処理を上書きしない', async () => {
  const { monitor, notify, advance, records } = setup([{ Items: [item('awaiting_store', 2000)] }]);
  let finish: (() => void) | undefined;
  notify.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  const first = monitor.run(runId, 1000, 100_000);
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  advance(10_000);
  await monitor.run(runId, 1000, 100_000);
  finish?.();
  await expect(first).rejects.toMatchObject({ statusCode: 503 });
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
  expect([...records.values()][0]?.status).toBe('delivered');
});

it('配送後の完了記録が失敗した場合、同じ配送IDで再試行する', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  let fail = true;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof UpdateCommand &&
        command.input.ExpressionAttributeValues?.[':delivered'] && fail) {
      fail = false;
      throw new Error('database unavailable');
    }
    return original(command);
  });
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect([...records.values()][0]?.status).toBe('delivering');
  expect([...records.values()][0]).not.toHaveProperty('ttlAt');
  expect([...records.values()][0]).not.toHaveProperty('retainUntilMs');
  advance(10_000);
  await expect(monitor.run(runId, 1000, 100_000)).resolves.toMatchObject({ reconcileRequired: 1 });
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
  expect([...records.values()][0]?.status).toBe('delivered');
});

it('配送が応答しない場合は期限で中断し、完了と記録しない', async () => {
  vi.useFakeTimers();
  try {
    const { monitor, notify, records } = setup([{ Items: [item('reconcile_required', 900)] }]);
    notify.mockImplementationOnce(() => new Promise<void>(() => undefined));
    const result = expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
    await vi.advanceTimersByTimeAsync(5000);
    await result;
    expect((notify.mock.calls[0]?.[2] as AbortSignal).aborted).toBe(true);
    expect([...records.values()][0]?.status).toBe('delivering');
  } finally {
    vi.useRealTimers();
  }
});

it('走査が設定されたページ数内に完了しなければ通知せず失敗する', async () => {
  const pages = Array.from({ length: 4 }, (_, index) => ({
    Items: [item('reconcile_required', 900)],
    LastEvaluatedKey: { pk: `owner-${index}`, sk: 'cursor' },
  }));
  const { monitor, notify, records } = setup(pages);
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).not.toHaveBeenCalled();
  expect(records.size).toBe(0);
});

it('同一走査IDの記録作成で競合したら配送を開始せず再試行を求める', async () => {
  const { monitor, notify } = setup([{ Items: [item('reconcile_required', 900)] }]);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof PutCommand) throw new Error('conditional conflict');
    return original(command);
  });
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).not.toHaveBeenCalled();
});

it('未完配送は期限が来ても消さず、期限後も同じ配送IDで再試行できる', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送結果不明'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(110_000);
  expect([...records.values()][0]).not.toHaveProperty('ttlAt');
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'complete', removed: 0 });
  await expect(monitor.run(runId, 1000, 2000)).resolves.toMatchObject({ reconcileRequired: 1 });
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
  expect([...records.values()][0]?.ttlAt).toBe(132);
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
});

it('完了記録は保持期間前に削除せず、期限後に物理削除し後着を拒否する', async () => {
  const { monitor, records, advance, notify } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  expect([...records.values()][0]?.ttlAt).toBe(22);
  advance(20_999);
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'complete', removed: 0 });
  expect(records.size).toBe(1);
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(1);
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'complete', removed: 1 });
  expect(records.size).toBe(0);
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).not.toHaveBeenCalled();
});

it('期限内の再送は同じ結果を返し、発行時刻・受付期限の変更を拒否する', async () => {
  const { monitor, notify } = setup([{ Items: [item('awaiting_store', 900)] }]);
  await monitor.run(runId, 1000, 100_000);
  await expect(monitor.run(runId, 1000, 100_000)).resolves.toMatchObject({ awaitingStore: 1 });
  await expect(monitor.run(runId, 1000, 100_001)).rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.run(runId, 999, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).toHaveBeenCalledOnce();
});

it('削除の条件競合は成功扱いせず、完了記録を残して再試行する', async () => {
  const { monitor, records, advance } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  advance(21_000);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  let fail = true;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof DeleteCommand && fail) {
      fail = false;
      throw new Error('delete conflict');
    }
    return original(command);
  });
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'item_failed', itemFailures: 1 });
  expect(records.size).toBe(1);
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'complete', removed: 1 });
  expect(records.size).toBe(0);
});

it('削除走査後に同じ期限の別配送へ置換されたとき、別配送を削除しない', async () => {
  const { monitor, records, advance } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  advance(21_000);
  const pk = `PLAN_CHANGE_MONITOR#${runId}`;
  const original = send.getMockImplementation();
  if (!original) throw new Error('mock missing');
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof DeleteCommand) {
      const record = records.get(pk);
      if (!record) throw new Error('record missing');
      records.set(pk, { ...record, deliveryId: 'b6fce201-9185-42ed-bff0-e069dc0451de' });
    }
    return original(command);
  });
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({
    status: 'item_failed', itemFailures: 1, removed: 0,
  });
  expect(records.get(pk)?.deliveryId).toBe('b6fce201-9185-42ed-bff0-e069dc0451de');
});

it('削除対象に未完配送が紛れたら削除せず異常にする', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('awaiting_store', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(30_000);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':prefix']) {
      return { Items: [{ ...[...records.values()][0], ttlAt: 22 }] };
    }
    return original(command);
  });
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'item_failed', itemFailures: 1 });
  expect(records.size).toBe(1);
  expect(send.mock.calls.some(([command]) => command instanceof DeleteCommand)).toBe(false);
});

it('保持期限より前の不正な TTL は削除せず異常にする', async () => {
  const { monitor, records, advance } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  advance(21_000);
  const record = [...records.values()][0];
  if (!record) throw new Error('Expected record');
  record.ttlAt = 3;
  await expect(monitor.purgeCompleted(cipher, context)).resolves.toMatchObject({ status: 'item_failed', itemFailures: 1 });
  expect(records.size).toBe(1);
  expect(send.mock.calls.some(([command]) => command instanceof DeleteCommand)).toBe(false);
});

it('走査中に受付期限を過ぎた初回要求は保存も通知もしない', async () => {
  const { monitor, records, notify, advance } = setup([{ Items: [item('awaiting_store', 900)] }]);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  send.mockImplementation(async (command: unknown) => {
    const result = await original(command);
    if (command instanceof ScanCommand) advance(1001);
    return result;
  });
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  expect(records.size).toBe(0);
  expect(notify).not.toHaveBeenCalled();
});

it('物理削除の走査ページ上限超過は未完了とし、途中で削除した分は安全に再実行できる', async () => {
  const { monitor, records, advance } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  advance(21_000);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  let first = true;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':prefix']) {
      const entries = first ? [...records.values()] : [];
      first = false;
      return { Items: entries, LastEvaluatedKey: { pk: 'cursor', sk: 'cursor' } };
    }
    return original(command);
  });
  const result = await monitor.purgeCompleted(cipher, context);
  expect(result).toMatchObject({ status: 'incomplete', removed: 1, nextCursor: expect.any(String) });
  expect(records.size).toBe(0);
  send.mockImplementation(original);
  await expect(monitor.purgeCompleted(cipher, context, result.nextCursor)).resolves.toMatchObject({ status: 'complete', removed: 0 });
});

it('走査の失敗や不正な記録は未通知の成功にしない', async () => {
  const invalid = setup([{ Items: [item('unexpected', 900)] }]);
  await expect(invalid.monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(invalid.notify).not.toHaveBeenCalled();
  expect(invalid.records.size).toBe(0);
  const failure = setup([]);
  send.mockRejectedValueOnce(new Error('device-secret'));
  await expect(failure.monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(failure.notify).not.toHaveBeenCalled();
  expect(failure.records.size).toBe(0);
});

it('未完配送を再収集し、失敗があっても他の配送を再試行する', async () => {
  const secondId = 'c0f55083-0b0b-4007-8b78-5ff186a8bc00';
  const { monitor, notify, records, advance, clock } = setup([
    { Items: [item('reconcile_required', 900)] },
    { Items: [item('awaiting_store', 900)] },
  ]);
  notify.mockRejectedValueOnce(new Error('配送失敗')).mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.run(secondId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({
    status: 'complete', retried: 0, activeLeases: 2,
  });
  advance(10_000);
  const restarted = new PlanChangeMonitor('table', { send: notify }, 4, 10_000, 5000, 20_000, clock);
  notify.mockRejectedValueOnce(new Error('再配送失敗'));
  await expect(restarted.retryPending(cipher, context)).resolves.toMatchObject({ status: 'item_failed', itemFailures: 1 });
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[2]?.[0]);
  expect(notify.mock.calls[1]?.[0]).toBe(notify.mock.calls[3]?.[0]);
  expect(records.get(`PLAN_CHANGE_MONITOR#${runId}`)?.status).toBe('delivering');
  expect(records.get(`PLAN_CHANGE_MONITOR#${secondId}`)?.status).toBe('delivered');
  advance(10_000);
  await expect(restarted.retryPending(cipher, context)).resolves.toMatchObject({ status: 'complete', retried: 1 });
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[4]?.[0]);
  expect(records.get(`PLAN_CHANGE_MONITOR#${runId}`)?.status).toBe('delivered');
});

it('配送リースの取得前に停止した pending 記録を再起動後に配送する', async () => {
  const { monitor, notify, records, clock } = setup([{ Items: [item('reconcile_required', 900)] }]);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  let fail = true;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof UpdateCommand && fail) {
      fail = false;
      throw new Error('lease failure');
    }
    return original(command);
  });
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  expect([...records.values()][0]?.status).toBe('pending');
  expect(notify).not.toHaveBeenCalled();
  const restarted = new PlanChangeMonitor('table', { send: notify }, 4, 10_000, 5000, 20_000, clock);
  await expect(restarted.retryPending(cipher, context)).resolves.toMatchObject({ status: 'complete', retried: 1 });
  expect([...records.values()][0]?.status).toBe('delivered');
  expect(notify).toHaveBeenCalledOnce();
});

it('再収集時の不正な配送記録は異常とし、正常な未完配送は処理する', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('awaiting_store', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  const brokenId = 'c0f55083-0b0b-4007-8b78-5ff186a8bc00';
  records.set(`PLAN_CHANGE_MONITOR#${brokenId}`, {
    ...records.get(`PLAN_CHANGE_MONITOR#${runId}`),
    pk: `PLAN_CHANGE_MONITOR#${brokenId}`, leaseUntilMs: 'invalid',
  });
  advance(10_000);
  await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({ status: 'item_failed', itemFailures: 1 });
  expect(records.get(`PLAN_CHANGE_MONITOR#${runId}`)?.status).toBe('delivered');
  expect(records.get(`PLAN_CHANGE_MONITOR#${brokenId}`)?.status).toBe('delivering');
  expect(notify).toHaveBeenCalledTimes(2);
});

it('再収集の走査ページ上限と読取失敗は完了にしない', async () => {
  const { monitor } = setup([]);
  send.mockResolvedValue({ Items: [], LastEvaluatedKey: { pk: 'cursor', sk: 'cursor' } });
  await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({ status: 'incomplete', nextCursor: expect.any(String) });
  expect(send).toHaveBeenCalledTimes(4);
  send.mockReset().mockRejectedValue(new Error('read failure'));
  await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({ status: 'scan_failed', nextCursor: null });
});

it('再収集は空ページの後も走査を続け、後続ページの未完配送を処理する', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(10_000);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  let scanned = 0;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':pending']) {
      scanned++;
      if (scanned === 1) return { Items: [], LastEvaluatedKey: { pk: 'cursor', sk: 'cursor' } };
      expect(command.input.ExclusiveStartKey).toEqual({ pk: 'cursor', sk: 'cursor' });
      return { Items: [...records.values()] };
    }
    return original(command);
  });
  await expect(monitor.retryPending(cipher, context)).resolves.toMatchObject({ status: 'complete', retried: 1 });
  expect(scanned).toBe(2);
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
});

it('暗号化したカーソルで空ページ・不正記録・走査障害を越え、後続の正常記録に進む', async () => {
  const { monitor, notify, records, advance, clock } = setup([{ Items: [item('reconcile_required', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(10_000);
  const record = records.get(`PLAN_CHANGE_MONITOR#${runId}`);
  if (!record) throw new Error('Expected record');
  const broken = {
    ...record, pk: 'PLAN_CHANGE_MONITOR#c0f55083-0b0b-4007-8b78-5ff186a8bc00', leaseUntilMs: 'invalid',
  };
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  const firstKey = { pk: 'secret-owner-1', sk: 'private-key-1' };
  const secondKey = { pk: 'secret-owner-2', sk: 'private-key-2' };
  let fail = true;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':pending']) {
      const start = command.input.ExclusiveStartKey;
      if (!start) return { Items: [], LastEvaluatedKey: firstKey };
      if (start.pk === firstKey.pk) return { Items: [broken], LastEvaluatedKey: secondKey };
      if (start.pk === secondKey.pk && fail) {
        fail = false;
        throw new Error('secret database error');
      }
      if (start.pk === secondKey.pk) return { Items: [record] };
      throw new Error('unexpected cursor');
    }
    return original(command);
  });
  const scanner = new PlanChangeMonitor('table', { send: notify }, 1, 10_000, 5000, 20_000, clock);
  const first = await scanner.retryPending(cipher, context);
  expect(first).toMatchObject({ status: 'incomplete', itemFailures: 0, retried: 0 });
  expect(first.nextCursor).toBeTruthy();
  expect(JSON.stringify(first)).not.toContain('secret-owner-1');
  const second = await scanner.retryPending(cipher, context, first.nextCursor);
  expect(second).toMatchObject({ status: 'incomplete', itemFailures: 1, retried: 0 });
  expect(JSON.stringify(second)).not.toContain('secret-owner-2');
  const third = await scanner.retryPending(cipher, context, second.nextCursor);
  expect(third).toMatchObject({ status: 'scan_failed', itemFailures: 1, nextCursor: second.nextCursor });
  expect(JSON.stringify(third)).not.toContain('secret database error');
  const fourth = await scanner.retryPending(cipher, context, third.nextCursor);
  expect(fourth).toMatchObject({ status: 'item_failed', itemFailures: 1, retried: 1, nextCursor: null });
  expect(record.status).toBe('delivered');
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
});

it('カーソルの改ざん・復号不能・暗号化失敗は走査完了として扱わない', async () => {
  const { monitor, notify } = setup([]);
  await expect(monitor.retryPending(cipher, context, 'AAAA')).rejects.toMatchObject({ statusCode: 503 });
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValue({ Items: [], LastEvaluatedKey: { pk: 'secret', sk: 'private' } });
  await expect(monitor.retryPending({
    ...cipher, sealMonitorCursor: async () => { throw new Error('key unavailable'); },
  }, context)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).not.toHaveBeenCalled();
});

it('同一呼出中の後続ページ読取障害は直前の継続位置を返す', async () => {
  const { monitor } = setup([]);
  let calls = 0;
  send.mockImplementation(async (command: unknown) => {
    if (!(command instanceof ScanCommand)) throw new Error('unexpected command');
    calls++;
    if (calls === 1) return { Items: [], LastEvaluatedKey: { pk: 'secret-owner', sk: 'private-key' } };
    if (calls === 2) throw new Error('read failed');
    expect(command.input.ExclusiveStartKey).toEqual({ pk: 'secret-owner', sk: 'private-key' });
    return { Items: [] };
  });
  const failed = await monitor.retryPending(cipher, context);
  expect(failed).toMatchObject({ status: 'scan_failed', nextCursor: expect.any(String) });
  expect(JSON.stringify(failed)).not.toContain('secret-owner');
  await expect(monitor.retryPending(cipher, context, failed.nextCursor)).resolves.toMatchObject({
    status: 'complete', nextCursor: null,
  });
});

it('100項目を超える空のフィルタ結果の後も次回から走査し配送する', async () => {
  const { monitor, notify, records, advance } = setup([{ Items: [item('reconcile_required', 900)] }]);
  notify.mockRejectedValueOnce(new Error('配送失敗'));
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(10_000);
  const record = records.get(`PLAN_CHANGE_MONITOR#${runId}`);
  const original = send.getMockImplementation();
  if (!record || !original) throw new Error('Expected record and database');
  const starts: string[] = [];
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':pending']) {
      const start = String(command.input.ExclusiveStartKey?.pk ?? '0');
      starts.push(start);
      const next = Number(start) + 1;
      if (next <= 5) return { Items: [], LastEvaluatedKey: { pk: String(next), sk: 'private' } };
      return { Items: [record] };
    }
    return original(command);
  });
  const first = await monitor.retryPending(cipher, context);
  expect(first).toMatchObject({ status: 'incomplete', retried: 0 });
  expect(starts).toEqual(['0', '1', '2', '3']);
  const second = await monitor.retryPending(cipher, context, first.nextCursor);
  expect(second).toMatchObject({ status: 'complete', retried: 1 });
  expect(starts).toEqual(['0', '1', '2', '3', '4', '5']);
  expect(notify.mock.calls[0]?.[0]).toBe(notify.mock.calls[1]?.[0]);
});

it('カーソルを別テーブル・リソース・ジョブ・処理では使用できない', async () => {
  const { monitor, notify, clock } = setup([]);
  send.mockResolvedValue({ Items: [], LastEvaluatedKey: { pk: 'cursor', sk: 'cursor' } });
  const limited = new PlanChangeMonitor('table', { send: notify }, 1, 10_000, 5000, 20_000, clock);
  const result = await limited.retryPending(cipher, context);
  expect(result.status).toBe('incomplete');
  const otherTable = new PlanChangeMonitor('other-table', { send: notify }, 1, 10_000, 5000, 20_000, clock);
  await expect(otherTable.retryPending(cipher, context, result.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.retryPending(cipher, { ...context, resourceId: 'other:table' }, result.nextCursor))
    .rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.retryPending(cipher, { ...context, jobId: 'other-job' }, result.nextCursor))
    .rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.purgeCompleted(cipher, context, result.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
  await expect(monitor.retryPending({
    ...cipher, openMonitorCursor: async () => { throw new Error('revoked key'); },
  }, context, result.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
});

it('暗号器が用途を確認しなくても復号後の用途の不一致を拒否する', async () => {
  const { notify, clock } = setup([]);
  const unbound = {
    sealMonitorCursor: async (_scope: PlanChangeCursorScope, value: string) => value,
    openMonitorCursor: async (_scope: PlanChangeCursorScope, value: string) => value,
  };
  send.mockResolvedValue({ Items: [], LastEvaluatedKey: { pk: 'cursor', sk: 'cursor' } });
  const limited = new PlanChangeMonitor('table', { send: notify }, 1, 10_000, 5000, 20_000, clock);
  const result = await limited.retryPending(unbound, context);
  await expect(limited.purgeCompleted(unbound, context, result.nextCursor)).rejects.toMatchObject({ statusCode: 503 });
  await expect(limited.retryPending(unbound, { ...context, jobId: 'other-job' }, result.nextCursor))
    .rejects.toMatchObject({ statusCode: 503 });
});

it('文字エスケープで4KiBを超える正当なキーを扱い、範囲外のキーを拒否する', async () => {
  const { notify, clock } = setup([]);
  const limited = new PlanChangeMonitor('table', { send: notify }, 1, 10_000, 5000, 20_000, clock);
  const longKey = { pk: '\u0001'.repeat(2048), sk: '\u0001'.repeat(1024) };
  send.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: longKey }).mockResolvedValueOnce({ Items: [] });
  const result = await limited.retryPending(cipher, context);
  expect(result.status).toBe('incomplete');
  expect(result.nextCursor?.length).toBeGreaterThan(4096);
  await expect(limited.retryPending(cipher, context, result.nextCursor))
    .resolves.toMatchObject({ status: 'complete' });
  const scan = send.mock.calls[1]?.[0] as ScanCommand;
  expect(scan.input.ExclusiveStartKey).toEqual(longKey);
  send.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: { pk: 'a'.repeat(2049), sk: 'a' } });
  await expect(limited.retryPending(cipher, context)).rejects.toMatchObject({ statusCode: 503 });
  send.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: { pk: '\ud800', sk: 'a' } });
  await expect(limited.retryPending(cipher, context)).rejects.toMatchObject({ statusCode: 503 });
});

it('削除走査は個別失敗と読取障害を保持し、後続ページの正常記録を削除する', async () => {
  const { monitor, records, notify, advance, clock } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  advance(21_000);
  const record = records.get(`PLAN_CHANGE_MONITOR#${runId}`);
  const original = send.getMockImplementation();
  if (!record || !original) throw new Error('Expected record and database');
  const bad = { ...record, pk: 'PLAN_CHANGE_MONITOR#c0f55083-0b0b-4007-8b78-5ff186a8bc00', ttlAt: 3 };
  let fault = true;
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof ScanCommand && command.input.ExpressionAttributeValues?.[':now'] !== undefined) {
      const index = Number(command.input.ExclusiveStartKey?.pk ?? 0);
      if (index === 3 && fault) {
        fault = false;
        throw new Error('read failure');
      }
      if (index === 5) return { Items: [record] };
      return { Items: index === 1 ? [bad] : [], LastEvaluatedKey: { pk: String(index + 1), sk: 'private' } };
    }
    return original(command);
  });
  const limited = new PlanChangeMonitor('table', { send: notify }, 2, 10_000, 5000, 20_000, clock);
  const first = await limited.purgeCompleted(cipher, context);
  expect(first).toMatchObject({ status: 'incomplete', itemFailures: 1, removed: 0 });
  const second = await limited.purgeCompleted(cipher, context, first.nextCursor);
  expect(second).toMatchObject({ status: 'scan_failed', itemFailures: 1, removed: 0 });
  const third = await limited.purgeCompleted(cipher, context, second.nextCursor);
  expect(third).toMatchObject({ status: 'incomplete', itemFailures: 1 });
  const fourth = await limited.purgeCompleted(cipher, context, third.nextCursor);
  expect(fourth).toMatchObject({ status: 'item_failed', itemFailures: 1, removed: 1 });
  expect(records.size).toBe(0);
});

it('配送開始前に記録の配送IDが置換された場合は送信しない', async () => {
  const { monitor, notify, records } = setup([{ Items: [item('reconcile_required', 900)] }]);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  const pk = `PLAN_CHANGE_MONITOR#${runId}`;
  const replacementId = '697eaac2-5415-4319-8850-a1b5b2fb5b67';
  send.mockImplementation(async (command: unknown) => {
    const result = await original(command);
    if (command instanceof PutCommand) {
      const record = records.get(pk);
      if (record) record.deliveryId = replacementId;
    }
    return result;
  });
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).not.toHaveBeenCalled();
  expect(records.get(pk)?.deliveryId).toBe(replacementId);
});

it('配送中に記録の配送IDが置換された場合は完了扱いしない', async () => {
  const { monitor, notify, records } = setup([{ Items: [item('reconcile_required', 900)] }]);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  const pk = `PLAN_CHANGE_MONITOR#${runId}`;
  const replacementId = '697eaac2-5415-4319-8850-a1b5b2fb5b67';
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof UpdateCommand &&
        command.input.ExpressionAttributeValues?.[':delivered']) {
      const record = records.get(pk);
      if (record) record.deliveryId = replacementId;
    }
    return original(command);
  });
  await expect(monitor.run(runId, 1000, 100_000)).rejects.toMatchObject({ statusCode: 503 });
  expect(notify).toHaveBeenCalledOnce();
  expect(records.get(pk)?.status).toBe('delivering');
  expect(records.get(pk)?.deliveryId).toBe(replacementId);
});
