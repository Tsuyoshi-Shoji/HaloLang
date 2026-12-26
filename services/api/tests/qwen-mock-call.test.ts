import { describe, expect, it, vi } from 'vitest';
import { QwenMockCallSession, type QwenMockCallDependencies } from '../src/integrations/qwen-mock-call.js';

const start = {
  type: 'call.start',
  accessToken: 'mock-token',
  callId: '01234567-89ab-4cde-8123-456789abcdef',
  idempotencyKey: '11234567-89ab-4cde-8123-456789abcdef',
  learningLanguage: 'ja',
  conversationMode: 'daily',
  voiceType: 'female',
};

function setup(overrides: Partial<QwenMockCallDependencies> = {}) {
  const sent: Readonly<Record<string, unknown>>[] = [];
  const moderate = vi.fn(async () => false);
  const generate = vi.fn(async () => ({
    audio: Buffer.from([1, 2]), transcript: '応答', matchesAudio: true,
  }));
  const session = new QwenMockCallSession({
    authorize: async () => true,
    transcribe: async () => '入力',
    moderate,
    generate,
    send: (event) => sent.push(event),
    timeoutMs: 100,
    ...overrides,
  });
  const receive = (value: object) => session.receive(JSON.stringify(value));
  return { sent, moderate, generate, session, receive };
}

describe('隔離された通話状態機械', () => {
  it('固定の模擬許可だけを受け付け、予約処理を呼ばない', async () => {
    const reserveWithPermit = vi.fn(async () => true);
    const context = setup({ reserveWithPermit } as Partial<QwenMockCallDependencies>);
    await context.receive({ ...start, startPermit: 'mock-signed-permit' });
    expect(reserveWithPermit).not.toHaveBeenCalled();
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.connected' });
    await context.receive({ type: 'call.end' });
    const failed = setup();
    await failed.receive({ ...start, startPermit: 'actual-signed-permit' });
    expect(failed.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'CALL_NOT_AUTHORIZED' });
  });

  it('シナリオ確認後に模擬許可を判定し、シナリオ拒否時は接続しない', async () => {
    const validateScenario = vi.fn(async () => false);
    const context = setup({ validateScenario });
    await context.receive({
      ...start, conversationMode: 'business', startPermit: 'actual-signed-permit',
      scenario: { occupation: 'teacher', sceneId: 'meeting' },
    });
    expect(validateScenario).toHaveBeenCalledOnce();
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'PROTOCOL_ERROR' });
  });

  it('シナリオ確認中の切断後は遅れた成功でも接続しない', async () => {
    let finish: (value: boolean) => void = () => {};
    const validateScenario = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    const context = setup({ validateScenario });
    const starting = context.receive({
      ...start, conversationMode: 'business', startPermit: 'mock-signed-permit',
      scenario: { occupation: 'teacher', sceneId: 'meeting' },
    });
    await vi.waitFor(() => expect(validateScenario).toHaveBeenCalledOnce());
    context.session.disconnect();
    finish(true);
    await starting;
    expect(context.sent.some((item) => item.type === 'call.connected')).toBe(false);
  });

  it('開始通知の送信失敗後は模擬セッションを停止する', async () => {
    const send = vi.fn(() => { throw new Error('socket closed'); });
    const context = setup({ send });
    await context.receive({ ...start, startPermit: 'mock-signed-permit' });
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(send).toHaveBeenCalledOnce();
    expect(context.generate).not.toHaveBeenCalled();
  });

  it.each(['exception', 'timeout'] as const)(
    'シナリオ確認の%s時は接続せず、遅れた結果を採用しない', async (failure) => {
      let finish: (value: boolean) => void = () => {};
      const validateScenario = failure === 'exception'
        ? async () => { throw new Error('unavailable'); }
        : () => new Promise<boolean>((resolve) => { finish = resolve; });
      const context = setup({ validateScenario, timeoutMs: 10 });
      await context.receive({
        ...start, conversationMode: 'business', startPermit: 'mock-signed-permit',
        scenario: { occupation: 'teacher', sceneId: 'meeting' },
      });
      finish(true);
      await Promise.resolve();
      expect(context.sent).toContainEqual({ type: 'call.error', code: 'SERVICE_UNAVAILABLE' });
      expect(context.sent.some((item) => item.type === 'call.connected')).toBe(false);
    },
  );
  it.each(['ja', 'en', 'zh-Hans', 'ko'])('学習言語 %s で2声・2モードを開始できる', async (learningLanguage) => {
    for (const voiceType of ['male', 'female']) {
      for (const conversationMode of ['daily', 'business']) {
        const context = setup();
        await context.receive({ ...start, learningLanguage, voiceType, conversationMode });
        expect(context.sent.at(-1)).toMatchObject({ type: 'call.connected' });
        await context.receive({ type: 'call.end' });
      }
    }
  });

  it('認可された職業別シナリオだけで通話を開始する', async () => {
    const validateScenario = vi.fn(async () => true);
    const context = setup({ validateScenario });
    await context.receive({
      ...start, conversationMode: 'business',
      scenario: { occupation: 'teacher', sceneId: 'meeting' },
    });
    expect(validateScenario).toHaveBeenCalledWith('teacher', 'meeting');
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.connected' });
    await context.receive({ type: 'call.end' });
  });

  it('明示的確定と検査の後だけ履歴と音声全体を送る', async () => {
    let approveInput: (blocked: boolean) => void = () => {};
    const moderation = vi.fn()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => { approveInput = resolve; }))
      .mockResolvedValue(false);
    const context = setup({ moderate: moderation });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    const committed = context.receive({ type: 'input_audio.commit' });
    await vi.waitFor(() => expect(moderation).toHaveBeenCalledOnce());
    expect(context.generate).not.toHaveBeenCalled();
    expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    approveInput(false);
    await committed;
    expect(context.sent).toContainEqual({ type: 'call.transcript', role: 'user', text: '入力' });
    expect(context.sent).toContainEqual({
      type: 'call.response', sequence: 1, audio: 'AQI=', transcript: '応答',
    });
    await context.receive({ type: 'call.end' });
    expect(context.sent.at(-1)).toMatchObject({
      type: 'call.ended', stopConfirmed: false, settlement: 'unknown',
    });
  });

  it.each(['allow', 'block', 'disconnect'] as const)(
    '出力検査中の生成元の変更を分離し、%s 時も未承認音声を送らない', async (outcome) => {
      let finish: (value: boolean) => void = () => {};
      const moderate = vi.fn().mockResolvedValueOnce(false)
        .mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
      const generated = { audio: Buffer.from([1, 2]), transcript: '検査対象', matchesAudio: true };
      const context = setup({ moderate, generate: async () => generated, timeoutMs: 1_000 });
      await context.receive(start);
      await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
      const pending = context.receive({ type: 'input_audio.commit' });
      await vi.waitFor(() => expect(moderate).toHaveBeenCalledTimes(2));
      expect([...generated.audio]).toEqual([0, 0]);
      generated.audio.fill(9);
      generated.transcript = '未検査';
      if (outcome === 'disconnect') context.session.disconnect();
      finish(outcome === 'block');
      await pending;
      const responses = context.sent.filter((event) => event.type === 'call.response');
      if (outcome === 'allow') {
        expect(responses).toEqual([{
          type: 'call.response', sequence: 1, audio: 'AQI=', transcript: '検査対象',
        }]);
        await context.receive({ type: 'call.end' });
      } else {
        expect(responses).toEqual([]);
      }
    },
  );

  it('重複した確定は停止し、遅れた検査結果で生成しない', async () => {
    let resolve: (value: boolean) => void = () => {};
    const context = setup({ moderate: () => new Promise<boolean>((done) => { resolve = done; }) });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    const first = context.receive({ type: 'input_audio.commit' });
    await vi.waitFor(() => expect(context.sent.at(-1)?.type).toBe('call.input_stopped'));
    await context.receive({ type: 'input_audio.commit' });
    resolve(false);
    await first;
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'PROTOCOL_ERROR' });
    expect(context.generate).not.toHaveBeenCalled();
  });

  it('出力検査が中断を無視しても期限に停止し保持音声を消去する', async () => {
    const audio = Buffer.from([1, 2]);
    const moderate = vi.fn().mockResolvedValueOnce(false)
      .mockImplementationOnce(() => new Promise<boolean>(() => {}));
    const context = setup({
      timeoutMs: 10,
      moderate,
      generate: async () => ({ audio, transcript: '応答', matchesAudio: true }),
    });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE' });
    expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    expect([...audio]).toEqual([0, 0]);
  });

  it.each([
    ['入力の検査拒否', { moderate: async () => true }],
    ['音声と字幕の不一致', {
      generate: async () => ({ audio: Buffer.from([1, 2]), transcript: '応答', matchesAudio: false }),
    }],
    ['出力上限超過', {
      generate: async () => ({ audio: Buffer.alloc(1_440_002), transcript: '応答', matchesAudio: true }),
    }],
  ])('%s のとき、音声を送らず停止する', async (_label, overrides) => {
    const context = setup(overrides);
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    expect(context.sent.some((item) => item.type === 'call.error' || item.type === 'call.safety_blocked')).toBe(true);
  });

  it('入力上限や空確定を拒否し、キャンセルした音声で生成しない', async () => {
    const context = setup();
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: Buffer.alloc(32_002).toString('base64') });
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'PROTOCOL_ERROR' });
    const cleared = setup();
    await cleared.receive(start);
    await cleared.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await cleared.receive({ type: 'input_audio.clear' });
    await cleared.receive({ type: 'input_audio.commit' });
    expect(cleared.generate).not.toHaveBeenCalled();
    expect(cleared.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'PROTOCOL_ERROR' });
  });

  it('認証不能や不明な場面では接続を許可しない', async () => {
    const unauthorized = setup({ authorize: async () => false });
    await unauthorized.receive(start);
    expect(unauthorized.sent.at(-1)).toMatchObject({
      type: 'call.error', code: 'CALL_NOT_AUTHORIZED',
    });
    const unknownScenario = setup({ validateScenario: async () => false });
    await unknownScenario.receive({
      ...start, conversationMode: 'business',
      scenario: { occupation: 'teacher', sceneId: 'meeting' },
    });
    expect(unknownScenario.sent.at(-1)).toMatchObject({
      type: 'call.error', code: 'PROTOCOL_ERROR',
    });
    const invalidScenario = setup();
    await invalidScenario.receive({
      ...start, scenario: { occupation: 'teacher', sceneId: 'meeting' },
    });
    expect(invalidScenario.sent.at(-1)).toMatchObject({
      type: 'call.error', code: 'PROTOCOL_ERROR',
    });
  });

  it('入力の文字起こしが応答しない場合も期限に停止する', async () => {
    const context = setup({
      timeoutMs: 10,
      transcribe: () => new Promise<string>(() => {}),
    });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(context.sent.at(-1)).toMatchObject({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    });
    expect(context.generate).not.toHaveBeenCalled();
  });

  it.each(['end', 'disconnect'] as const)(
    '%s の中断通知前に文字起こし中の入力音声を消去する', async (cause) => {
      let audioAtAbort: Buffer | undefined;
      const transcribe = vi.fn((audio: Buffer, signal: AbortSignal) => {
        signal.addEventListener('abort', () => { audioAtAbort = Buffer.from(audio); });
        return new Promise<string>(() => {});
      });
      const context = setup({ transcribe, timeoutMs: 1_000 });
      await context.receive(start);
      await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
      const pending = context.receive({ type: 'input_audio.commit' });
      await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce(), { interval: 1 });
      if (cause === 'end') await context.receive({ type: 'call.end' });
      else context.session.disconnect();
      expect(audioAtAbort).toEqual(Buffer.alloc(2));
      await pending;
      expect(context.generate).not.toHaveBeenCalled();
      expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    },
  );

  it('出力検査で拒否された音声を消去する', async () => {
    const audio = Buffer.from([1, 2]);
    const context = setup({
      moderate: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
      generate: async () => ({ audio, transcript: '応答', matchesAudio: true }),
    });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    expect(context.sent.some((item) => item.type === 'call.safety_blocked')).toBe(true);
    expect([...audio]).toEqual([0, 0]);
  });

  it.each(['input', 'output'] as const)('%s 検査の不正な結果は許可せず停止する', async (direction) => {
    const audio = Buffer.from([1, 2]);
    const moderate = vi.fn()
      .mockResolvedValueOnce(direction === 'input' ? null : false)
      .mockResolvedValueOnce(null);
    const context = setup({
      moderate,
      generate: async () => ({ audio, transcript: '応答', matchesAudio: true }),
    });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(context.sent.at(-1)).toMatchObject({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    });
    expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    if (direction === 'output') expect([...audio]).toEqual([0, 0]);
  });

  it('音声とテキストの一致が真偽値で確認できない場合は停止する', async () => {
    const audio = Buffer.from([1, 2]);
    const context = setup({
      generate: async () => ({ audio, transcript: '応答', matchesAudio: 'yes' as unknown as boolean }),
    });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    await context.receive({ type: 'input_audio.commit' });
    expect(context.sent.some((item) => item.type === 'call.response')).toBe(false);
    expect([...audio]).toEqual([0, 0]);
  });

  it('認証結果が真偽値の真でない場合は接続しない', async () => {
    const context = setup({ authorize: async () => 1 as unknown as boolean });
    await context.receive(start);
    expect(context.sent.at(-1)).toMatchObject({ type: 'call.error', code: 'CALL_NOT_AUTHORIZED' });
    expect(context.sent.some((item) => item.type === 'call.connected')).toBe(false);
  });

  it('切断後に遅れて生成された音声を消去し、送信しない', async () => {
    let resolve: (value: { audio: Buffer; transcript: string; matchesAudio: boolean }) => void = () => {};
    const audio = Buffer.from([1, 2]);
    const context = setup({
      generate: () => new Promise((done) => { resolve = done; }),
    });
    await context.receive(start);
    await context.receive({ type: 'input_audio.append', audio: 'AQI=' });
    const pending = context.receive({ type: 'input_audio.commit' });
    await vi.waitFor(() => expect(context.sent.some((event) => event.type === 'call.transcript')).toBe(true));
    context.session.disconnect();
    resolve({ audio, transcript: '応答', matchesAudio: true });
    await pending;
    expect([...audio]).toEqual([0, 0]);
    expect(context.sent.some((event) => event.type === 'call.response')).toBe(false);
  });
});
