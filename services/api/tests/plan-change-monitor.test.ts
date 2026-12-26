import { DeleteCommand, GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { expect, it, vi } from 'vitest';
import { PlanChangeMonitor } from '../src/integrations/plan-change-monitor.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const runId = '57f26d92-1b14-4c80-a591-d085c7d26629';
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
      if (!record || !values || record.deliveryId !== values[':deliveryId'] ||
          record.status !== values[':status'] ||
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
      if (values[':delivered']) {
        if (record.status !== 'delivering' || record.leaseOwner !== values[':owner'] ||
            record.deliveryId !== values[':deliveryId'] ||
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
        if (record.deliveryId !== values[':deliveryId']) throw new Error('delivery replaced');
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
  await expect(monitor.purgeCompleted()).resolves.toBe(0);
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
  await expect(monitor.purgeCompleted()).resolves.toBe(0);
  expect(records.size).toBe(1);
  await expect(monitor.run(runId, 1000, 2000)).rejects.toMatchObject({ statusCode: 503 });
  advance(1);
  await expect(monitor.purgeCompleted()).resolves.toBe(1);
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
  await expect(monitor.purgeCompleted()).rejects.toMatchObject({ statusCode: 503 });
  expect(records.size).toBe(1);
  await expect(monitor.purgeCompleted()).resolves.toBe(1);
  expect(records.size).toBe(0);
});

it('完了記録の配送IDが走査後に置換された場合は削除しない', async () => {
  const { monitor, records, advance } = setup([{ Items: [] }]);
  await monitor.run(runId, 1000, 2000);
  advance(21_000);
  const original = send.getMockImplementation();
  if (!original) throw new Error('Expected database');
  const pk = `PLAN_CHANGE_MONITOR#${runId}`;
  const replacementId = '697eaac2-5415-4319-8850-a1b5b2fb5b67';
  send.mockImplementation(async (command: unknown) => {
    if (command instanceof DeleteCommand) {
      const record = records.get(pk);
      if (record) record.deliveryId = replacementId;
    }
    return original(command);
  });
  await expect(monitor.purgeCompleted()).rejects.toMatchObject({ statusCode: 503 });
  expect(records.get(pk)?.deliveryId).toBe(replacementId);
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
  await expect(monitor.purgeCompleted()).rejects.toMatchObject({ statusCode: 503 });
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
  await expect(monitor.purgeCompleted()).rejects.toMatchObject({ statusCode: 503 });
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
  await expect(monitor.purgeCompleted()).rejects.toMatchObject({ statusCode: 503 });
  expect(records.size).toBe(0);
  send.mockImplementation(original);
  await expect(monitor.purgeCompleted()).resolves.toBe(0);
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
