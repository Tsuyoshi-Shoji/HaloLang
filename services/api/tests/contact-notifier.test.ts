import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { ContactNotificationNotSentError, DynamoContactNotifier, type ContactNotificationSender } from '../src/integrations/contact-notifier.js';

const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const conflict = () => Object.assign(new Error('conflict'), {
  name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
});
const conditional = () => Object.assign(new Error('conflict'), { name: 'ConditionalCheckFailedException' });

function fixture() {
  let now = 100;
  let notice: Record<string, unknown> | undefined = { caseNumber, category: 'bug', ttlAt: 2000 };
  let contact: Record<string, unknown> | undefined = { caseNumber, category: 'bug', ttlAt: 2000, status: 'unconfirmed' };
  let deleteFailure = false;
  let updateFailure = false;
  let updateResponseLost = false;
  let claimResponseLost = false;
  let onClaim: (() => void) | undefined;
  let page: { Items: Record<string, unknown>[]; LastEvaluatedKey?: Record<string, unknown> } = { Items: [] };
  dbSend.mockImplementation(async (command: GetCommand | QueryCommand | TransactWriteCommand | UpdateCommand | DeleteCommand) => {
    if (command instanceof QueryCommand) return page;
    if (command instanceof GetCommand) {
      const current = command.input.Key?.pk === `CASE#${caseNumber}` ? contact : notice;
      return current ? { Item: { ...current } } : {};
    }
    if (command instanceof TransactWriteCommand) {
      const [check, update] = command.input.TransactItems!;
      expect(check!.ConditionCheck!.ConditionExpression).toContain('ttlAt > :now');
      expect(update!.Update!.ConditionExpression).toContain('ttlAt = :ttl AND ttlAt > :now');
      const cv = check!.ConditionCheck!.ExpressionAttributeValues!;
      if (cv[':completed']) expect(check!.ConditionCheck!.ConditionExpression).toContain('#status <> :completed');
      const v = update!.Update!.ExpressionAttributeValues!;
      if (v[':previousAttempts'] === undefined) {
        expect(update!.Update!.ConditionExpression).toContain('attribute_not_exists(deliveryState)');
      } else {
        expect(update!.Update!.ConditionExpression).toContain('nextAttemptAt <= :now');
        expect(update!.Update!.ConditionExpression).toContain('deliveryToken = :previousToken');
        expect(update!.Update!.ConditionExpression).toContain('deliveryAttempts = :previousAttempts');
      }
      if (!contact || contact.caseNumber !== cv[':caseNumber'] || contact.category !== cv[':category'] ||
          Number(contact.ttlAt) <= Number(cv[':now']) || (cv[':completed'] && contact.status === cv[':completed']) ||
          !notice || notice.caseNumber !== v[':caseNumber'] || notice.category !== v[':category'] ||
          notice.ttlAt !== v[':ttl'] || Number(notice.ttlAt) <= Number(v[':now']) ||
          (v[':previousAttempts'] === undefined
            ? notice.deliveryState !== undefined || notice.deliveryAttempts !== undefined || notice.nextAttemptAt !== undefined
            : notice.deliveryState !== 'sending' || notice.deliveryToken !== v[':previousToken'] ||
              notice.deliveryAttempts !== v[':previousAttempts'] || notice.nextAttemptAt !== v[':previousNext'] ||
              Number(notice.nextAttemptAt) > Number(v[':now']))) {
        throw conflict();
      }
      notice.deliveryState = v[':sending'];
      notice.deliveryToken = v[':token'];
      notice.deliveryAttempts = v[':attempts'];
      notice.nextAttemptAt = v[':next'];
      onClaim?.();
      if (claimResponseLost) throw new Error('response lost');
      return {};
    }
    if (command instanceof UpdateCommand) {
      if (updateFailure) throw new Error('storage unavailable');
      const v = command.input.ExpressionAttributeValues!;
      if (!notice || notice.deliveryState !== v[':sending'] || notice.deliveryToken !== v[':token'] ||
          (v[':now'] !== undefined && Number(notice.ttlAt) <= Number(v[':now']))) throw conditional();
      if (command.input.UpdateExpression?.startsWith('REMOVE')) {
        delete notice.deliveryState;
        delete notice.deliveryToken;
      } else {
        notice.deliveryState = v[':sent'];
      }
      if (updateResponseLost) throw new Error('response lost');
      return {};
    }
    if (command instanceof DeleteCommand) {
      if (deleteFailure) throw new Error('storage unavailable');
      const v = command.input.ExpressionAttributeValues!;
      if (!notice || (v[':state'] !== undefined
        ? notice.deliveryState !== v[':state'] || notice.deliveryToken !== v[':token']
        : notice.ttlAt !== v[':ttl'] || Number(notice.ttlAt) > Number(v[':now']))) throw conditional();
      notice = undefined;
      return {};
    }
    throw new Error('unexpected command');
  });
  const send = vi.fn<ContactNotificationSender['send']>().mockResolvedValue(undefined);
  const notifier = new DynamoContactNotifier('contacts', { send }, () => now * 1000);
  return {
    notifier, send,
    notice: () => notice,
    contact: () => contact,
    setNow: (value: number) => { now = value; },
    deleteContact: () => { contact = undefined; },
    deleteNotice: () => { notice = undefined; },
    replaceNotice: () => { notice = { caseNumber, category: 'bug', ttlAt: 2000 }; },
    failDelete: (value: boolean) => { deleteFailure = value; },
    failUpdate: (value: boolean) => { updateFailure = value; },
    loseUpdateResponse: (value: boolean) => { updateResponseLost = value; },
    loseClaimResponse: (value = true) => { claimResponseLost = value; },
    afterClaim: (callback?: () => void) => { onClaim = callback; },
    setPage: (value: typeof page) => { page = value; },
  };
}

beforeEach(() => { dbSend.mockReset(); });

describe('問い合わせ通知の送信制御', () => {
  it('並行ワーカーは同じ通知を同時送信しない', async () => {
    const f = fixture();
    let finish!: () => void;
    f.send.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const first = f.notifier.send(caseNumber);
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    await expect(f.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send).toHaveBeenCalledWith({ caseNumber, category: 'bug' });
    finish();
    await first;
    expect(f.notice()).toBeUndefined();
  });

  it('両ワーカーが未取得を読み取っても条件付き取得は一方だけ成功する', async () => {
    const f = fixture();
    await Promise.all([f.notifier.send(caseNumber), f.notifier.send(caseNumber)]);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.notice()).toBeUndefined();
  });

  it('未受理が確実な失敗は受付を残して次回送信できる', async () => {
    const f = fixture();
    f.send.mockRejectedValueOnce(new ContactNotificationNotSentError());
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    await expect(f.notifier.send(caseNumber)).resolves.toBe('pending');
    f.setNow(400);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('settled');
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.notice()).toBeUndefined();
  });

  it('未受理・応答不明のいずれも5分未満は再送しない', async () => {
    const f = fixture();
    f.send.mockRejectedValueOnce(new ContactNotificationNotSentError('private'));
    await expect(f.notifier.send(caseNumber)).rejects.toThrow('通知を送信できませんでした。');
    expect(f.notice()?.deliveryState).toBe('sending');
    f.setNow(400);
    f.send.mockRejectedValueOnce(new Error('response lost'));
    await expect(f.notifier.send(caseNumber)).rejects.toThrow('通知を送信できませんでした。');
    expect(f.notice()?.deliveryState).toBe('sending');
    f.setNow(699);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(f.notice()?.ttlAt).toBe(2000);
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('初回と再送3回を超えず上限到達をページから検出する', async () => {
    const f = fixture();
    f.send.mockRejectedValue(new Error('response lost'));
    for (const [index, time] of [100, 400, 700, 1000].entries()) {
      f.setNow(time);
      await expect(f.notifier.send(caseNumber)).rejects.toThrow();
      expect(f.notice()?.deliveryAttempts).toBe(index + 1);
      expect(f.notice()?.nextAttemptAt).toBe(time + 300);
      f.setNow(time + 299);
      expect(await f.notifier.send(caseNumber)).toBe(index === 3 ? 'exhausted' : 'pending');
    }
    f.setNow(1500);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('exhausted');
    f.setPage({ Items: [{ pk: `NOTICE#${caseNumber}`, sk: 'PENDING' }] });
    expect(await f.notifier.sendPage()).toEqual({ pending: 0, exhausted: 1, failed: 0 });
    expect(f.send).toHaveBeenCalledTimes(4);
    expect(f.notice()?.ttlAt).toBe(2000);
  });

  it('再送の同時取得は1件だけ成立し、古い試行の遅延完了は新試行を消せない', async () => {
    const f = fixture();
    let firstFinish!: () => void;
    let secondFinish!: () => void;
    f.send.mockImplementationOnce(() => new Promise<void>((resolve) => { firstFinish = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { secondFinish = resolve; }));
    const first = f.notifier.send(caseNumber);
    const firstResult = expect(first).rejects.toThrow();
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    const firstToken = f.notice()?.deliveryToken;
    f.setNow(400);
    const retry = f.notifier.send(caseNumber);
    const concurrent = f.notifier.send(caseNumber);
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2));
    expect(await concurrent).toBe('pending');
    expect(f.notice()?.deliveryAttempts).toBe(2);
    expect(f.notice()?.deliveryToken).not.toBe(firstToken);
    const secondToken = f.notice()?.deliveryToken;
    firstFinish();
    await firstResult;
    expect(f.notice()?.deliveryToken).toBe(secondToken);
    secondFinish();
    await expect(retry).resolves.toBe('settled');
    expect(f.notice()).toBeUndefined();
  });

  it('取得応答喪失と送信前停止も試行枠を消費し、期限前には再試行しない', async () => {
    const f = fixture();
    f.loseClaimResponse();
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    expect(f.notice()?.deliveryAttempts).toBe(1);
    f.loseClaimResponse(false);
    f.setNow(399);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(f.send).not.toHaveBeenCalled();
    f.setNow(400);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('settled');
    expect(f.send).toHaveBeenCalledTimes(1);

    const g = fixture();
    g.afterClaim(() => g.setNow(400));
    await expect(g.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(g.send).not.toHaveBeenCalled();
    expect(g.notice()?.deliveryAttempts).toBe(1);
    g.afterClaim();
    await expect(g.notifier.send(caseNumber)).resolves.toBe('settled');
  });

  it('旧形式の試行回数不明な通知は自動再送しない', async () => {
    const f = fixture();
    f.notice()!.deliveryState = 'sending';
    f.notice()!.deliveryToken = caseNumber;
    f.setNow(1000);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(f.send).not.toHaveBeenCalled();
  });

  it('再送時にケースが完了または期限切れなら送信しない', async () => {
    const f = fixture();
    f.send.mockRejectedValueOnce(new Error('response lost'));
    await expect(f.notifier.send(caseNumber, '2026-12-16')).rejects.toThrow();
    f.contact()!.status = 'completed';
    f.setNow(400);
    await expect(f.notifier.send(caseNumber, '2026-12-16')).resolves.toBe('pending');
    expect(f.send).toHaveBeenCalledTimes(1);
    const g = fixture();
    g.send.mockRejectedValueOnce(new Error('response lost'));
    await expect(g.notifier.send(caseNumber)).rejects.toThrow();
    g.setNow(2000);
    await expect(g.notifier.send(caseNumber)).resolves.toBe('settled');
    expect(g.send).toHaveBeenCalledTimes(1);
    expect(g.notice()).toBeUndefined();
  });

  it('送信後の削除失敗は送信済みのまま回復し、再送しない', async () => {
    const f = fixture();
    f.failDelete(true);
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    expect(f.notice()?.deliveryState).toBe('sent');
    f.failDelete(false);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('settled');
    expect(f.notice()).toBeUndefined();
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('送信済み記録の応答喪失後は保存済み状態を読み取り、再送せず削除する', async () => {
    const f = fixture();
    f.loseUpdateResponse(true);
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    expect(f.notice()?.deliveryState).toBe('sent');
    f.loseUpdateResponse(false);
    f.setNow(400);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('settled');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.notice()).toBeUndefined();
  });

  it('送信後の記録失敗や取得応答喪失は不明状態のまま再送しない', async () => {
    const f = fixture();
    f.failUpdate(true);
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    expect(f.notice()?.deliveryState).toBe('sending');
    f.failUpdate(false);
    await expect(f.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(f.send).toHaveBeenCalledTimes(1);

    const g = fixture();
    g.loseClaimResponse();
    await expect(g.notifier.send(caseNumber)).rejects.toThrow();
    await expect(g.notifier.send(caseNumber)).resolves.toBe('pending');
    expect(g.send).not.toHaveBeenCalled();
    expect(g.notice()?.deliveryState).toBe('sending');
  });

  it('完了・削除・期限切れと競合した再通知を送らない', async () => {
    const f = fixture();
    f.contact()!.status = 'completed';
    await f.notifier.send(caseNumber, '2026-12-16');
    expect(f.send).not.toHaveBeenCalled();
    f.contact()!.status = 'unconfirmed';
    f.afterClaim(() => { f.contact()!.status = 'completed'; });
    await f.notifier.send(caseNumber, '2026-12-16');
    expect(f.send).not.toHaveBeenCalled();
    expect(f.notice()).toBeUndefined();

    const g = fixture();
    g.afterClaim(() => g.deleteContact());
    await g.notifier.send(caseNumber);
    expect(g.send).not.toHaveBeenCalled();
    const h = fixture();
    h.afterClaim(() => h.setNow(2000));
    await h.notifier.send(caseNumber);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.notice()).toBeUndefined();
  });

  it('送信中のケース削除や期限経過で記録を再作成せず、期限切れ状態も掃除する', async () => {
    const f = fixture();
    f.send.mockImplementationOnce(async () => { f.deleteNotice(); });
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    expect(f.notice()).toBeUndefined();
    const g = fixture();
    g.send.mockRejectedValueOnce(new Error('response lost'));
    await expect(g.notifier.send(caseNumber)).rejects.toThrow();
    g.setNow(2000);
    await g.notifier.send(caseNumber);
    expect(g.notice()).toBeUndefined();
    expect(g.send).toHaveBeenCalledTimes(1);
  });

  it('古いワーカーは置換された通知を更新・削除しない', async () => {
    const f = fixture();
    f.send.mockImplementationOnce(async () => { f.replaceNotice(); });
    await expect(f.notifier.send(caseNumber)).rejects.toThrow();
    expect(f.notice()).toEqual({ caseNumber, category: 'bug', ttlAt: 2000 });
  });

  it('応答不明をページ集計に含め、他の通知と後続ページを継続する', async () => {
    const f = fixture();
    f.send.mockRejectedValueOnce(new Error('private@example.com 本文'));
    await expect(f.notifier.send(caseNumber)).rejects.toThrow('通知を送信できませんでした。');
    const cursor = { pk: 'cursor', sk: 'cursor' };
    f.setPage({
      Items: [
        { pk: `NOTICE#${caseNumber}`, sk: 'PENDING' },
        { pk: `NOTICE#${caseNumber}`, sk: 'REMINDER#2026-12-16' },
        { pk: `NOTICE#${caseNumber}`, sk: 'REMINDER#2026-12-17' },
        { pk: 'invalid-private@example.com', sk: 'PENDING' },
      ],
      LastEvaluatedKey: cursor,
    });
    const realSend = f.notifier.send.bind(f.notifier);
    const process = vi.spyOn(f.notifier, 'send').mockImplementation(async (id, day) => {
      if (day === '2026-12-16') throw new Error('private@example.com 本文');
      if (day === '2026-12-17') return 'settled';
      return realSend(id, day);
    });
    const result = await f.notifier.sendPage();
    expect(result).toEqual({ pending: 1, exhausted: 0, failed: 2, cursor });
    expect(JSON.stringify(result)).not.toContain('private@example.com');
    expect(process).toHaveBeenCalledTimes(3);
    expect(f.send).toHaveBeenCalledTimes(1);
    f.setPage({ Items: [{ pk: `NOTICE#${caseNumber}`, sk: 'REMINDER#2026-12-17' }] });
    expect(await f.notifier.sendPage(result.cursor)).toEqual({ pending: 0, exhausted: 0, failed: 0 });
    const query = dbSend.mock.calls.at(-1)?.[0] as QueryCommand;
    expect(query.input.ExclusiveStartKey).toEqual(cursor);
  });

  it('取得エラーは秘匿してジョブに失敗を返す', async () => {
    const f = fixture();
    dbSend.mockRejectedValueOnce(new Error('private@example.com 本文'));
    await expect(f.notifier.sendPage()).rejects.toThrow('通知一覧を取得できませんでした。');
    dbSend.mockRejectedValueOnce(new Error('private@example.com 本文'));
    await expect(f.notifier.send(caseNumber)).rejects.toThrow('通知を送信できませんでした。');
  });
});
