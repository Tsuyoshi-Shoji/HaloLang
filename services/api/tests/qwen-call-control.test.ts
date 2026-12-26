import { withQwenCostGuard } from '../src/integrations/qwen-cost-guard.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CallControlError,
  QwenCallControl,
  type CallConnectionEvidence,
  type CallConfiguration,
  type CallControlDependencies,
  type CallReservation,
  type CallTurnResult,
  type CallUpstreamStop,
} from '../src/integrations/qwen-call-control.js';

const config: CallConfiguration = {
  callId: '01234567-89ab-4cde-8123-456789abcdef',
  idempotencyKey: '11234567-89ab-4cde-8123-456789abcdef',
  learningLanguage: 'ja',
  conversationMode: 'daily',
  voiceType: 'female',
};

function reservation(): CallReservation {
  return {
    reservationId: 'reservation', revision: '1', fence: 1,
    permitUntilMs: Date.now() + 60 * 60_000, leaseUntilMs: Date.now() + 60 * 60_000,
  };
}

function next(current: CallReservation): CallReservation {
  return { ...current, revision: String(Number(current.revision) + 1) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function setup() {
  const identity = { deviceId: 'device', platform: 'ios' as const, expiresAtMs: Date.now() + 3_600_000 };
  const auth = vi.fn(async () => identity);
  const entitlement = vi.fn(async () => ({
    plan: 'premium' as 'free' | 'standard' | 'premium', entitled: true, expiresAtMs: Date.now() + 3_600_000,
  }));
  const callEnabled = vi.fn(async () => true);
  const occupationEnabled = vi.fn(async () => true);
  const reserve = vi.fn(async () => ({ acquired: true, reservation: reservation() }));
  const markConnecting = vi.fn(async (input: { reservation: CallReservation }) => next(input.reservation));
  const confirmStarted = vi.fn(async (input: { reservation: CallReservation }) => next(input.reservation));
  const extend = vi.fn(async (input: { reservation: CallReservation }) => next(input.reservation));
  const requestStop = vi.fn(async (input: { reservation: CallReservation }) => next(input.reservation));
  const settle = vi.fn(async (input: { proof: unknown }): Promise<'settled' | 'pending' | 'unknown'> => {
    if (!input.proof) throw new Error('proof required');
    return 'settled';
  });
  let connection: CallConnectionEvidence | undefined;
  const connect = vi.fn(async (): Promise<CallConnectionEvidence> => {
    connection = { connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() };
    return connection;
  });
  const transcribe = vi.fn(async () => '入力');
  const generate = vi.fn(async (): Promise<{ audio: Buffer; transcript: string; matchesAudio: boolean }> =>
    ({ audio: Buffer.from([1, 2]), transcript: '応答', matchesAudio: true }));
  const stop = vi.fn(async (): Promise<CallUpstreamStop> => connection
    ? { kind: 'disconnected', connection, disconnectedAtMs: Date.now(), disconnectedAtMonotonicMs: performance.now() }
    : { kind: 'neverConnected', checkedAtMs: Date.now() });
  const check = vi.fn(async (): Promise<'allow' | 'block'> => 'allow');
  const onStopped = vi.fn();
  const approved: CallTurnResult[] = [];
  const onApprovedTurn = vi.fn((result: CallTurnResult): undefined => {
    approved.push({ ...result, audio: Buffer.from(result.audio) });
    return undefined;
  });
  const deps: CallControlDependencies = {
    authenticate: auth,
    entitlement,
    callEnabled,
    occupationEnabled,
    validateScenario: async () => true,
    reservations: { reserve, markConnecting, confirmStarted, extend, requestStop, settle },
    upstream: { connect, transcribe, generate, stop },
    safety: { check },
    onApprovedTurn,
    operationTimeoutMs: 40,
    onStopped,
  };
  return { deps, identity, auth, entitlement, callEnabled, occupationEnabled, reserve, markConnecting, confirmStarted, extend,
    requestStop, settle, connect, transcribe, generate, stop, check, onStopped, onApprovedTurn, approved };
}

afterEach(() => vi.useRealTimers());

describe('非公開通話制御コア', () => {
  it('依存未設定や不完全な設定では開始しない', async () => {
    await expect(new QwenCallControl().start('token', config))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    const ctx = setup();
    const incomplete = { ...ctx.deps, safety: undefined } as unknown as CallControlDependencies;
    await expect(new QwenCallControl(incomplete).start('token', config))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(ctx.reserve).not.toHaveBeenCalled();
  });

  it('権利・スイッチ・予約と開始確定後に検査済みの応答だけを返す', async () => {
    const ctx = setup();
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await core.commitTurn(randomUUID(), Buffer.from([1, 2]));
    expect(ctx.approved).toEqual([{ inputTranscript: '入力', transcript: '応答', audio: Buffer.from([1, 2]) }]);
    expect(ctx.reserve).toHaveBeenCalledOnce();
    expect(ctx.markConnecting).toHaveBeenCalledOnce();
    expect(ctx.confirmStarted).toHaveBeenCalledOnce();
    expect(ctx.check.mock.calls.length).toBe(2);
    expect(ctx.connect.mock.invocationCallOrder[0]).toBeGreaterThan(ctx.markConnecting.mock.invocationCallOrder[0]!);
    expect(ctx.confirmStarted.mock.invocationCallOrder[0]).toBeGreaterThan(ctx.connect.mock.invocationCallOrder[0]!);
    expect(await core.stop()).toEqual({ reason: 'user', stopConfirmed: true, settlement: 'settled' });
  });

  it('文字起こし中の停止は上流停止が未確認でも入力音声を直ちに消去する', async () => {
    const ctx = setup();
    const transcription = deferred<string>();
    const stopping = deferred<CallUpstreamStop>();
    let activeAudio: Buffer | undefined;
    let audioAtAbort: Buffer | undefined;
    const transcribe = vi.fn((audio: Buffer, signal: AbortSignal) => {
      activeAudio = audio;
      signal.addEventListener('abort', () => { audioAtAbort = Buffer.from(audio); });
      return transcription.promise;
    });
    ctx.stop.mockImplementation(() => stopping.promise);
    const core = new QwenCallControl({
      ...ctx.deps, operationTimeoutMs: 1_000,
      upstream: { ...ctx.deps.upstream, transcribe },
    });
    await core.start('token', config);
    const turn = core.commitTurn(randomUUID(), Buffer.from([1, 2])).catch((error: unknown) => error);
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce(), { interval: 1 });
    expect(activeAudio).toEqual(Buffer.from([1, 2]));
    const stopped = core.stop();
    expect(activeAudio).toEqual(Buffer.alloc(2));
    expect(audioAtAbort).toEqual(Buffer.alloc(2));
    transcription.resolve('遅延結果');
    stopping.resolve({ kind: 'unknown' });
    expect(await stopped).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(await turn).toBeInstanceOf(CallControlError);
    expect(ctx.approved).toEqual([]);
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'stop'] as const)(
    '生成の%sによる中断と同時に返った未検査音声を破棄する', async (cause) => {
      const ctx = setup();
      const audio = Buffer.from([1, 2]);
      const generate = vi.fn((_text: string, signal: AbortSignal) =>
        new Promise<{ audio: Buffer; transcript: string; matchesAudio: boolean }>((resolve) => {
          signal.addEventListener('abort', () => resolve({ audio, transcript: '応答', matchesAudio: true }));
        }));
      ctx.stop.mockResolvedValue({ kind: 'unknown' });
      const core = new QwenCallControl({
        ...ctx.deps, operationTimeoutMs: 100,
        upstream: { ...ctx.deps.upstream, generate },
      });
      await core.start('token', config);
      const turn = core.commitTurn(randomUUID(), Buffer.from([3, 4])).catch((error: unknown) => error);
      await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce(), { interval: 1 });
      if (cause === 'stop') await core.stop();
      expect(await turn).toBeInstanceOf(CallControlError);
      expect(audio).toEqual(Buffer.alloc(2));
      expect(ctx.onApprovedTurn).not.toHaveBeenCalled();
      expect(ctx.settle).not.toHaveBeenCalled();
      expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    },
  );

  it('中断通知から再入した停止も同一操作として集約する', async () => {
    const ctx = setup();
    let nested: Promise<unknown> | undefined;
    const transcribe = vi.fn((_audio: Buffer, signal: AbortSignal) => {
      signal.addEventListener('abort', () => { nested = core.stop('nested'); });
      return new Promise<string>(() => {});
    });
    const core = new QwenCallControl({
      ...ctx.deps, operationTimeoutMs: 1_000,
      upstream: { ...ctx.deps.upstream, transcribe },
    });
    await core.start('token', config);
    const turn = core.commitTurn(randomUUID(), Buffer.from([1, 2])).catch((error: unknown) => error);
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce(), { interval: 1 });
    const stopped = core.stop('user');
    expect(nested).toBe(stopped);
    expect(await stopped).toMatchObject({ reason: 'user', stopConfirmed: true, settlement: 'settled' });
    expect(await turn).toBeInstanceOf(CallControlError);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.requestStop).toHaveBeenCalledOnce();
    expect(ctx.settle).toHaveBeenCalledOnce();
    expect(ctx.onStopped).toHaveBeenCalledOnce();
  });

  it('不正な生成音声は停止処理が未完でも直ちに消去し再生しない', async () => {
    const ctx = setup();
    const stopping = deferred<CallUpstreamStop>();
    const audio = Buffer.from([1, 2]);
    ctx.generate.mockResolvedValue({ audio, transcript: '応答', matchesAudio: false });
    ctx.stop.mockImplementation(() => stopping.promise);
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    await core.start('token', config);
    const turn = core.commitTurn(randomUUID(), Buffer.from([3, 4])).catch((error: unknown) => error);
    await vi.waitFor(() => expect(ctx.stop).toHaveBeenCalledOnce(), { interval: 1 });
    expect(audio).toEqual(Buffer.alloc(2));
    expect(ctx.approved).toEqual([]);
    stopping.resolve({ kind: 'unknown' });
    expect(await turn).toBeInstanceOf(CallControlError);
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it.each(['allow', 'block', 'stop'] as const)(
    '出力検査中の生成元の変更は検査済み応答に影響せず、%s 時も安全に処理する', async (outcome) => {
      const ctx = setup();
      const gate = deferred<'allow' | 'block'>();
      const generated = { audio: Buffer.from([1, 2]), transcript: '検査対象', matchesAudio: true };
      ctx.generate.mockResolvedValue(generated);
      ctx.check.mockResolvedValueOnce('allow').mockImplementationOnce(() => gate.promise);
      const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
      await core.start('token', config);
      const pending = core.commitTurn(randomUUID(), Buffer.from([3, 4]));
      const result = pending.then(() => undefined, (error: unknown) => error);
      await vi.waitFor(() => expect(ctx.check).toHaveBeenCalledTimes(2));
      expect([...generated.audio]).toEqual([0, 0]);
      generated.audio.fill(9);
      generated.transcript = '未検査';
      if (outcome === 'stop') await core.stop();
      gate.resolve(outcome === 'block' ? 'block' : 'allow');
      if (outcome === 'allow') {
        expect(await result).toBeUndefined();
        expect(ctx.approved).toEqual([{
          inputTranscript: '入力', transcript: '検査対象', audio: Buffer.from([1, 2]),
        }]);
        await core.stop();
      } else {
        expect(await result).toBeInstanceOf(CallControlError);
        expect(ctx.approved).toEqual([]);
      }
    },
  );

  it.each(['auth', 'entitlement', 'switch'] as const)('開始前の %s 不成立は予約しない', async (failure) => {
    const ctx = setup();
    if (failure === 'auth') ctx.auth.mockRejectedValue(new Error('invalid'));
    if (failure === 'entitlement') ctx.entitlement.mockResolvedValue({
      plan: 'premium', entitled: false, expiresAtMs: Date.now() + 100_000,
    });
    if (failure === 'switch') ctx.callEnabled.mockResolvedValue(false);
    const core = new QwenCallControl(ctx.deps);
    await expect(core.start('token', config)).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.reserve).not.toHaveBeenCalled();
    expect(ctx.connect).not.toHaveBeenCalled();
  });

  it.each([
    [false, 'PROTOCOL_ERROR'], [1, 'SERVICE_UNAVAILABLE'],
    ['true', 'SERVICE_UNAVAILABLE'], [{}, 'SERVICE_UNAVAILABLE'],
  ])('シナリオ確認結果 %s が真でなければ予約しない', async (result, code) => {
    const ctx = setup();
    const core = new QwenCallControl({
      ...ctx.deps, validateScenario: async () => result as unknown as boolean,
    });
    const outcome = await core.start('token', {
      ...config, conversationMode: 'business', scenario: { occupation: 'teacher', sceneId: 'meeting' },
    }).then(() => undefined, (error: unknown) => error);
    await core.stop();
    expect(outcome).toMatchObject({ code });
    expect(ctx.reserve).not.toHaveBeenCalled();
    expect(ctx.connect).not.toHaveBeenCalled();
  });

  it.each(['auth', 'entitlement', 'switch'] as const)('稼働中の %s 失効で停止し精算する', async (failure) => {
    vi.useFakeTimers();
    const ctx = setup();
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    if (failure === 'auth') ctx.auth.mockRejectedValue(new Error('expired'));
    if (failure === 'entitlement') ctx.entitlement.mockResolvedValue({
      plan: 'premium', entitled: false, expiresAtMs: Date.now() + 100_000,
    });
    if (failure === 'switch') ctx.callEnabled.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).toHaveBeenCalledOnce();
    await expect(core.commitTurn(randomUUID(), Buffer.from([1, 2])))
      .rejects.toMatchObject({ code: 'CALL_NOT_ACTIVE' });
    expect(ctx.onStopped).toHaveBeenCalledWith({ reason: 'guard', stopConfirmed: true, settlement: 'settled' });
  });

  it('職業別シナリオ中の職業スイッチ停止も検知する', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', {
      ...config, conversationMode: 'business', scenario: { occupation: 'teacher', sceneId: 'meeting' },
    });
    ctx.occupationEnabled.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).toHaveBeenCalledOnce();
  });

  it('予約失敗または既存予約では上流を開始せず不明状態を残す', async () => {
    for (const duplicate of [false, true]) {
      const ctx = setup();
      if (duplicate) ctx.reserve.mockResolvedValue({ acquired: false, reservation: reservation() });
      else ctx.reserve.mockRejectedValue(new Error('unknown'));
      const core = new QwenCallControl(ctx.deps);
      await expect(core.start('token', config)).rejects.toBeInstanceOf(CallControlError);
      expect(ctx.connect).not.toHaveBeenCalled();
      expect(ctx.settle).not.toHaveBeenCalled();
      expect(await core.stop()).toEqual({ reason: duplicate ? 'CONFLICT' : 'SERVICE_UNAVAILABLE',
        stopConfirmed: false, settlement: 'unknown' });
    }
  });

  it.each([1, 'true', {}])('予約取得の不正な結果 %s は保留し上流へ接続しない', async (result) => {
    const ctx = setup();
    ctx.reserve.mockResolvedValue({ acquired: result as unknown as boolean, reservation: reservation() });
    const core = new QwenCallControl(ctx.deps);
    const outcome = await core.start('token', config).then(() => undefined, (error: unknown) => error);
    await core.stop();
    expect(outcome).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(ctx.markConnecting).not.toHaveBeenCalled();
    expect(ctx.connect).not.toHaveBeenCalled();
    expect(ctx.settle).not.toHaveBeenCalled();
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
  });

  it('接続中への遷移が不明なら上流を開始せず精算しない', async () => {
    const ctx = setup();
    ctx.markConnecting.mockRejectedValue(new Error('uncertain'));
    const core = new QwenCallControl(ctx.deps);
    await expect(core.start('token', config)).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.connect).not.toHaveBeenCalled();
    expect(ctx.settle).not.toHaveBeenCalled();
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
  });

  it('開始確定の応答が不明なら上流を停止し、古いrevisionで精算しない', async () => {
    const ctx = setup();
    ctx.confirmStarted.mockRejectedValue(new Error('uncertain'));
    const core = new QwenCallControl(ctx.deps);
    await expect(core.start('token', config)).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).not.toHaveBeenCalled();
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
  });

  it.each(['markConnecting', 'confirmStarted'] as const)(
    '%s の応答待ち中の停止は遅延確定しても確認済みにしない',
    async (operation) => {
      const ctx = setup();
      const pending = deferred<CallReservation>();
      ctx[operation].mockImplementation(() => pending.promise);
      const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
      const starting = core.start('token', config).catch((error: unknown) => error);
      await vi.waitFor(() => expect(ctx[operation]).toHaveBeenCalledOnce(), { interval: 1 });
      expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
      pending.resolve(next(reservation()));
      await starting;
      expect(ctx.requestStop).not.toHaveBeenCalled();
      expect(ctx.settle).not.toHaveBeenCalled();
      expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    },
  );

  it('停止中に予約が遅れて成功しても上流開始せず回収は不明として残す', async () => {
    const pending = deferred<{ acquired: boolean; reservation: CallReservation }>();
    const ctx = setup();
    ctx.reserve.mockImplementation(() => pending.promise);
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    const started = core.start('token', config).catch((error: unknown) => error);
    await vi.waitFor(() => expect(ctx.reserve).toHaveBeenCalledOnce(), { interval: 1 });
    const result = await core.stop();
    expect(result).toEqual({ reason: 'user', stopConfirmed: false, settlement: 'unknown' });
    pending.resolve({ acquired: true, reservation: reservation() });
    await started;
    expect(ctx.connect).not.toHaveBeenCalled();
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it('同時開始・確定の再送は二重実行せず、終了後の再開を拒否する', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    ctx.transcribe.mockImplementation(() => pending.promise);
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    const first = core.start('token', config);
    const same = core.start('token', config);
    expect(same).toBe(first);
    await expect(core.start('other-token', config)).rejects.toMatchObject({ code: 'CONFLICT' });
    await first;
    const id = randomUUID();
    const turn = core.commitTurn(id, Buffer.from([1, 2]));
    await vi.waitFor(() => expect(ctx.transcribe).toHaveBeenCalledOnce(), { interval: 1 });
    await expect(core.commitTurn(id, Buffer.from([1, 2]))).rejects.toMatchObject({ code: 'CONFLICT' });
    pending.resolve('入力');
    await turn;
    await expect(core.commitTurn(id, Buffer.from([1, 2]))).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(ctx.generate).toHaveBeenCalledOnce();
    await core.stop();
    await expect(core.start('token', config)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(ctx.connect).toHaveBeenCalledOnce();
  });

  it('別インスタンスでの同一予約再送は所有者だけが上流接続する', async () => {
    const ctx = setup();
    let claimed = false;
    ctx.reserve.mockImplementation(async () => {
      const acquired = !claimed;
      claimed = true;
      return { acquired, reservation: reservation() };
    });
    const first = new QwenCallControl(ctx.deps);
    const second = new QwenCallControl(ctx.deps);
    const outcomes = await Promise.allSettled([first.start('token', config), second.start('token', config)]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(ctx.connect).toHaveBeenCalledOnce();
    expect((await second.stop()).settlement).toBe('unknown');
    await first.stop();
  });

  it('検査の期限超過では生成せず停止する', async () => {
    const ctx = setup();
    ctx.check.mockImplementation(() => new Promise(() => {}));
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await expect(core.commitTurn(randomUUID(), Buffer.from([1, 2]))).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.generate).not.toHaveBeenCalled();
    expect(ctx.onApprovedTurn).not.toHaveBeenCalled();
    expect(ctx.stop).toHaveBeenCalledOnce();
  });

  it('出力検査の期限超過で未許可音声を消去する', async () => {
    const ctx = setup();
    const audio = Buffer.from([1, 2]);
    ctx.generate.mockResolvedValue({ audio, transcript: '応答', matchesAudio: true });
    ctx.check.mockResolvedValueOnce('allow').mockImplementationOnce(() => new Promise(() => {}));
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await expect(core.commitTurn(randomUUID(), Buffer.from([1, 2]))).rejects.toBeInstanceOf(CallControlError);
    expect([...audio]).toEqual([0, 0]);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.onApprovedTurn).not.toHaveBeenCalled();
  });

  it('音声とテキストの不一致は再生せず音声を消去する', async () => {
    const ctx = setup();
    const audio = Buffer.from([1, 2]);
    ctx.generate.mockResolvedValue({ audio, transcript: '応答', matchesAudio: false });
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await expect(core.commitTurn(randomUUID(), Buffer.from([1, 2]))).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.onApprovedTurn).not.toHaveBeenCalled();
    expect([...audio]).toEqual([0, 0]);
    expect(ctx.stop).toHaveBeenCalledOnce();
  });

  it('出力検査中に権利が失効すると検査済み音声も解放しない', async () => {
    const ctx = setup();
    const pending = deferred<'allow' | 'block'>();
    const audio = Buffer.from([1, 2]);
    ctx.generate.mockResolvedValue({ audio, transcript: '応答', matchesAudio: true });
    ctx.check.mockResolvedValueOnce('allow').mockImplementationOnce(() => pending.promise);
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    await core.start('token', config);
    const turn = core.commitTurn(randomUUID(), Buffer.from([1, 2])).catch((error: unknown) => error);
    await vi.waitFor(() => expect(ctx.check).toHaveBeenCalledTimes(2), { interval: 1 });
    ctx.entitlement.mockResolvedValue({ plan: 'premium', entitled: false, expiresAtMs: Date.now() + 100_000 });
    pending.resolve('allow');
    expect(await turn).toBeInstanceOf(CallControlError);
    expect(ctx.onApprovedTurn).not.toHaveBeenCalled();
    expect([...audio]).toEqual([0, 0]);
  });

  it('生成が期限を無視して遅延しても未許可音声を消去する', async () => {
    const ctx = setup();
    const pending = deferred<{ audio: Buffer; transcript: string; matchesAudio: boolean }>();
    ctx.generate.mockImplementation(() => pending.promise);
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await expect(core.commitTurn(randomUUID(), Buffer.from([1, 2]))).rejects.toBeInstanceOf(CallControlError);
    const audio = Buffer.from([1, 2]);
    pending.resolve({ audio, transcript: '応答', matchesAudio: true });
    await vi.waitFor(() => expect([...audio]).toEqual([0, 0]));
  });

  it('上流停止未確認時には精算せず、重複停止でも再実行しない', async () => {
    const ctx = setup();
    ctx.stop.mockResolvedValue({ kind: 'unknown' });
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    const first = core.stop();
    expect(core.stop()).toBe(first);
    expect(await first).toEqual({ reason: 'user', stopConfirmed: false, settlement: 'unknown' });
    expect(ctx.settle).not.toHaveBeenCalled();
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.requestStop).toHaveBeenCalledOnce();
  });

  it('予約の停止要求が不明でも上流を止め、精算を保留する', async () => {
    const ctx = setup();
    ctx.requestStop.mockRejectedValue(new Error('uncertain'));
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    expect(await core.stop()).toEqual({ reason: 'user', stopConfirmed: false, settlement: 'unknown' });
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it('予約停止の応答待ち中も上流停止を即時要求する', async () => {
    const ctx = setup();
    const pending = deferred<CallReservation>();
    ctx.requestStop.mockImplementation(() => pending.promise);
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    await core.start('token', config);
    const ending = core.stop();
    await vi.waitFor(() => expect(ctx.stop).toHaveBeenCalledOnce(), { interval: 1 });
    expect(ctx.settle).not.toHaveBeenCalled();
    pending.resolve(next(next(next(reservation()))));
    expect((await ending).settlement).toBe('settled');
  });

  it('接続途中の未接続回答では精算せず、遅れた接続を開始確定しない', async () => {
    const ctx = setup();
    const pending = deferred<CallConnectionEvidence>();
    ctx.connect.mockImplementation(() => pending.promise);
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    const starting = core.start('token', config).catch((error: unknown) => error);
    await vi.waitFor(() => expect(ctx.connect).toHaveBeenCalledOnce(), { interval: 1 });
    expect(await core.stop()).toEqual({ reason: 'user', stopConfirmed: false, settlement: 'unknown' });
    pending.resolve({ connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() });
    await starting;
    expect(ctx.confirmStarted).not.toHaveBeenCalled();
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it('接続応答が不明な間は切断の模擬回答だけで停止確認しない', async () => {
    const ctx = setup();
    const pending = deferred<CallConnectionEvidence>();
    ctx.connect.mockImplementation(() => pending.promise);
    ctx.stop.mockImplementation(async () => {
      const connection = { connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() };
      return { kind: 'disconnected', connection, disconnectedAtMs: Date.now(),
        disconnectedAtMonotonicMs: performance.now() };
    });
    const core = new QwenCallControl({ ...ctx.deps, operationTimeoutMs: 1_000 });
    const starting = core.start('token', config).catch((error: unknown) => error);
    await vi.waitFor(() => expect(ctx.connect).toHaveBeenCalledOnce(), { interval: 1 });
    expect(await core.stop()).toMatchObject({ stopConfirmed: false, settlement: 'unknown' });
    pending.resolve({ connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() });
    await starting;
    expect(ctx.confirmStarted).not.toHaveBeenCalled();
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it('精算不明を成功扱いせず、再送で二重精算しない', async () => {
    const ctx = setup();
    ctx.settle.mockResolvedValue('unknown');
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    expect(await core.stop()).toMatchObject({ stopConfirmed: true, settlement: 'unknown' });
    expect(await core.stop()).toMatchObject({ stopConfirmed: true, settlement: 'unknown' });
    expect(ctx.settle).toHaveBeenCalledOnce();
  });

  it('原価未確定は保留とし、単調時計の計測時間を停止証跡に渡す', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    ctx.settle.mockResolvedValue('pending');
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await core.stop()).settlement).toBe('pending');
    expect(ctx.settle).toHaveBeenCalledWith(
      expect.objectContaining({ proof: expect.objectContaining({ kind: 'disconnected', measuredElapsedMs: 2_000 }) }),
      expect.any(AbortSignal),
    );
    expect(ctx.confirmStarted).toHaveBeenCalledWith(
      expect.objectContaining({ connectedAtMs: expect.any(Number) }), expect.any(AbortSignal),
    );
  });

  it('上流が不正な停止証跡を返した場合は精算しない', async () => {
    const ctx = setup();
    ctx.stop.mockResolvedValue({ kind: 'neverConnected', checkedAtMs: Date.now() });
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    expect(await core.stop()).toEqual({ reason: 'user', stopConfirmed: false, settlement: 'unknown' });
    expect(ctx.settle).not.toHaveBeenCalled();
  });

  it('リース更新は予約の revision とフェンスを用い、更新失敗時は保留して停止する', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ctx.extend).toHaveBeenCalledWith(
      expect.objectContaining({ reservation: expect.objectContaining({ revision: '3', fence: 1 }), additionalMs: 0 }),
      expect.any(AbortSignal),
    );
    ctx.extend.mockRejectedValue(new Error('uncertain'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).not.toHaveBeenCalled();
    expect((await core.stop()).settlement).toBe('unknown');
  });

  it('JST月替わりの前に停止する', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T14:59:50.000Z'));
    const ctx = setup();
    const core = new QwenCallControl(ctx.deps);
    await core.start('token', config);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ctx.stop).toHaveBeenCalledOnce();
    expect(ctx.settle).toHaveBeenCalledOnce();
  });
});

describe('通話の原価停止', () => {
  it.each(['未初期化', '読み取り失敗', '既存判定で拒否'])('%sでは予約も接続もしない', async (reason) => {
    const ctx = setup();
    const store = new MemoryCostGuardStore();
    const switches = new CostGuardSwitches(store);
    if (reason === '読み取り失敗') vi.spyOn(store, 'read').mockRejectedValue(new Error());
    if (reason === '既存判定で拒否') {
      await switches.changeManual('call', 'on', 'off', null, 'admin', 'recovery');
      ctx.callEnabled.mockResolvedValue(false);
    }
    const core = new QwenCallControl(withQwenCostGuard(ctx.deps, switches));
    await expect(core.start('token', config)).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.reserve).not.toHaveBeenCalled();
    expect(ctx.connect).not.toHaveBeenCalled();
  });

  it('職業別の停止を独立に判定し、開始後の停止も反映する', async () => {
    const switches = new CostGuardSwitches(new MemoryCostGuardStore());
    const active = await switches.changeManual('call', 'on', 'off', null, 'admin', 'recovery');
    const ctx = setup();
    const deps = withQwenCostGuard(ctx.deps, switches);
    expect(await deps.occupationEnabled(new AbortController().signal)).toBe(false);
    const core = new QwenCallControl(deps);
    await core.start('token', config);
    await switches.changeManual('call', 'off', 'on', active.revision, 'admin', 'incident');
    await expect(core.commitTurn(randomUUID(), Buffer.from([1]))).rejects.toBeInstanceOf(CallControlError);
    expect(ctx.transcribe).not.toHaveBeenCalled();
    await core.stop();
  });
});
