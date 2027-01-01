import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  QwenValidationRelay,
  type QwenValidationInspection,
  type QwenValidationRelayOptions,
} from '../src/integrations/qwen-validation-relay.js';

class FakeSocket extends EventEmitter {
  sent: Record<string, unknown>[] = [];
  closed = false;
  terminated = false;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.closed = true;
  }

  terminate(): void {
    this.terminated = true;
    this.emit('close');
  }

  receive(value: object): void {
    this.emit('message', Buffer.from(JSON.stringify(value)), false);
  }
}

const startMessage = {
  type: 'call.start',
  accessToken: 'token',
  learningLanguage: 'en',
  conversationMode: 'daily',
  voiceType: 'female',
};

function setup(
  overrides: Partial<QwenValidationRelayOptions> = {},
  finishImpl: (transcript: string) => Promise<QwenValidationInspection> =
    async () => ({ flagged: false }),
) {
  const client = new FakeSocket();
  const upstream = new FakeSocket();
  const inspect = vi.fn(finishImpl);
  const moderateInput = vi.fn(overrides.moderateInput ?? (async () => false));
  const signals: AbortSignal[] = [];
  const startInspection = vi.fn<QwenValidationRelayOptions['startInspection']>(({ signal }) => {
    signals.push(signal);
    return { finish: inspect };
  });
  const log = vi.fn<(event: Record<string, string | number | boolean>) => void>();
  const relay = new QwenValidationRelay({
    ...overrides,
    authorize: overrides.authorize ?? (async (token) => token === 'token'),
    connectUpstream: overrides.connectUpstream ?? (() => upstream),
    instructions: overrides.instructions ?? (() => 'instructions'),
    moderateInput,
    startInspection,
    log,
  });
  relay.handle(client);
  return { relay, client, upstream, inspect, moderateInput, startInspection, signals, log };
}

async function connect(context: ReturnType<typeof setup>): Promise<void> {
  context.client.receive(startMessage);
  await vi.waitFor(() => expect(context.upstream.listenerCount('message')).toBe(1));
  context.upstream.receive({ type: 'session.created' });
  context.upstream.receive({
    type: 'session.updated',
    session: { turn_detection: { type: 'server_vad', create_response: false } },
  });
}

async function beginTurn(
  context: ReturnType<typeof setup>,
  itemId = 'input-1',
  transcript = 'safe input',
): Promise<void> {
  const initialResponseCount = context.upstream.sent.filter(
    (event) => event.type === 'response.create',
  ).length;
  context.client.receive({
    type: 'input_audio.append',
    audio: Buffer.alloc(640, 1).toString('base64'),
  });
  context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
  context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: itemId });
  context.upstream.receive({
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: itemId,
    transcript,
  });
  await vi.waitFor(() => expect(
    context.upstream.sent.filter((event) => event.type === 'response.create').length,
  ).toBe(initialResponseCount + 1));
}

function respond(upstream: FakeSocket, id: string, audio: Buffer, status = 'completed'): void {
  const identity = { response_id: id, item_id: `item-${id}`, output_index: 0, content_index: 0 };
  upstream.receive({ type: 'response.audio.delta', ...identity, delta: audio.toString('base64') });
  upstream.receive({ type: 'response.audio.done', ...identity });
  upstream.receive({ type: 'response.audio_transcript.done', ...identity, transcript: 'Hello there.' });
  upstream.receive({ type: 'response.done', response: { id, status } });
}

describe('Qwen 検証通話中継', () => {
  it('同意済みの場合だけ安全性検査後に利用者の発話を端末へ送る', async () => {
    let resolveModeration: (flagged: boolean) => void = () => {};
    const context = setup({
      moderateInput: () => new Promise((resolve) => { resolveModeration = resolve; }),
    });
    context.client.receive({ ...startMessage, collectFeedback: true });
    await vi.waitFor(() => expect(context.upstream.listenerCount('message')).toBe(1));
    context.upstream.receive({ type: 'session.created' });
    context.upstream.receive({
      type: 'session.updated',
      session: { turn_detection: { type: 'server_vad', create_response: false } },
    });
    context.client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1', transcript: 'safe input',
    });
    await vi.waitFor(() => expect(context.moderateInput).toHaveBeenCalledOnce());
    expect(context.client.sent.some((event) => event.type === 'call.transcript')).toBe(false);
    resolveModeration(false);
    await vi.waitFor(() => expect(context.client.sent).toContainEqual({
      type: 'call.transcript', role: 'user', text: 'safe input',
    }));
    context.client.receive({ type: 'call.end' });
  });

  it('同意済みでも不合格の発話は端末へ送らない', async () => {
    const context = setup({ moderateInput: async () => true });
    context.client.receive({ ...startMessage, collectFeedback: true });
    await vi.waitFor(() => expect(context.upstream.listenerCount('message')).toBe(1));
    context.upstream.receive({ type: 'session.created' });
    context.upstream.receive({
      type: 'session.updated',
      session: { turn_detection: { type: 'server_vad', create_response: false } },
    });

    context.client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1', transcript: 'blocked input',
    });
    await vi.waitFor(() => expect(context.client.sent.some((event) => event.type === 'call.safety_blocked')).toBe(true));
    expect(context.client.sent.some((event) => event.type === 'call.transcript')).toBe(false);
  });

  it('通話終了後に遅れて検査が完了しても発話を送らない', async () => {
    let resolveModeration: (flagged: boolean) => void = () => {};
    const context = setup({
      moderateInput: () => new Promise((resolve) => { resolveModeration = resolve; }),
    });
    context.client.receive({ ...startMessage, collectFeedback: true });
    await vi.waitFor(() => expect(context.upstream.listenerCount('message')).toBe(1));
    context.upstream.receive({ type: 'session.created' });
    context.upstream.receive({
      type: 'session.updated',
      session: { turn_detection: { type: 'server_vad', create_response: false } },
    });
    context.client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1', transcript: 'safe input',
    });
    await vi.waitFor(() => expect(context.moderateInput).toHaveBeenCalledOnce());
    context.client.receive({ type: 'call.end' });
    resolveModeration(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context.client.sent.some((event) => event.type === 'call.transcript')).toBe(false);
    expect(context.upstream.sent.some((event) => event.type === 'response.create')).toBe(false);
  });

  it('上流が自動応答の無効化を確認しない場合は接続を拒否する', async () => {
    const context = setup();
    context.client.receive(startMessage);
    await vi.waitFor(() => expect(context.upstream.listenerCount('message')).toBe(1));
    context.upstream.receive({ type: 'session.created' });
    context.upstream.receive({
      type: 'session.updated',
      session: { turn_detection: { type: 'server_vad' } },
    });
    expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    });
    expect(context.upstream.terminated).toBe(true);
  });

  it('発話終了後の遅延音声は破棄し、ミュートではバッファを消すだけにする', async () => {
    const context = setup();
    await connect(context);
    const audio = Buffer.alloc(640, 1).toString('base64');
    context.client.receive({ type: 'input_audio.append', audio });
    context.client.receive({ type: 'input_audio.clear' });
    expect(context.upstream.sent.at(-1)).toEqual({ type: 'input_audio_buffer.clear' });
    expect(context.upstream.sent.some((event) => event.type === 'input_audio_buffer.commit')).toBe(false);
    context.client.receive({ type: 'input_audio.append', audio });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    const count = context.upstream.sent.length;
    context.client.receive({ type: 'input_audio.append', audio });
    expect(context.upstream.sent).toHaveLength(count);
    expect(context.upstream.terminated).toBe(false);
    context.client.receive({ type: 'call.end' });
  });

  it('再生終了の通知後に次の発話を受け付け、各ターンを検査する', async () => {
    const context = setup();
    await connect(context);
    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)?.type).toBe('call.response'));
    const count = context.upstream.sent.length;
    context.client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
    expect(context.upstream.sent).toHaveLength(count);
    context.client.receive({ type: 'call.input.resume' });
    expect(context.upstream.sent.at(-1)).toEqual({ type: 'input_audio_buffer.clear' });
    await beginTurn(context, 'input-2', 'second safe input');
    respond(context.upstream, 'r2', Buffer.alloc(480, 2));
    await vi.waitFor(() => expect(context.client.sent.filter((event) => event.type === 'call.response')).toHaveLength(2));
    expect(context.moderateInput).toHaveBeenCalledTimes(2);
    expect(context.inspect).toHaveBeenCalledTimes(2);
    context.client.receive({ type: 'call.end' });
  });

  it('入力転写のModeration後にだけ応答を生成し、出力検査後に音声全体を解放する', async () => {
    let resolveInputModeration: (flagged: boolean) => void = () => {};
    const context = setup({
      moderateInput: () => new Promise((resolve) => { resolveInputModeration = resolve; }),
    });
    await connect(context);
    expect(context.upstream.sent[0]).toMatchObject({
      type: 'session.update',
      session: {
        instructions: 'instructions',
        audio: { output: { voice: 'Tina' } },
        turn_detection: { type: 'server_vad', silence_duration_ms: 400, create_response: false },
        input_audio_transcription: { model: 'qwen3-asr-flash-realtime' },
      },
    });
    expect(context.client.sent[0]).toMatchObject({ type: 'call.connected' });

    context.client.receive({
      type: 'input_audio.append',
      audio: Buffer.alloc(640, 1).toString('base64'),
    });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    expect(context.upstream.sent[1]).toMatchObject({ type: 'input_audio_buffer.append' });
    expect(context.client.sent[1]).toEqual({ type: 'call.input_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1',
      transcript: 'private input text',
    });
    await vi.waitFor(() => expect(context.moderateInput).toHaveBeenCalledWith('private input text'));
    expect(context.upstream.sent.some((event) => event.type === 'response.create')).toBe(false);
    resolveInputModeration(false);
    await vi.waitFor(() => expect(context.upstream.sent).toContainEqual({ type: 'response.create' }));

    const audio = Buffer.alloc(4_800, 2);
    respond(context.upstream, 'r1', audio);
    await vi.waitFor(() => expect(context.client.sent).toHaveLength(3));
    expect(context.inspect).toHaveBeenCalledWith('Hello there.');
    expect(context.client.sent[2]).toEqual({
      type: 'call.response',
      sequence: 1,
      audio: audio.toString('base64'),
      transcript: 'Hello there.',
    });
    expect(JSON.stringify(context.client.sent)).not.toContain('private input text');
    const inputTiming = context.log.mock.calls
      .map(([event]) => event)
      .find((event) => event.event === 'qwen_validation_response_timing');
    expect(inputTiming).toMatchObject({
      outcome: 'release_pending',
      transcriptionMs: expect.any(Number),
      inputModerationMs: expect.any(Number),
    });
  });

  it('監視記録が開始前に失敗したら上流接続せず再接続も拒否する', async () => {
    const context = setup();
    context.log.mockImplementation(() => { throw new Error('test'); });
    context.client.receive(startMessage);
    await vi.waitFor(() => expect(context.client.closed).toBe(true));
    expect(context.upstream.listenerCount('message')).toBe(0);
    expect(context.client.sent).toContainEqual({ type: 'call.error', code: 'SERVICE_UNAVAILABLE' });
    const next = new FakeSocket();
    context.relay.handle(next);
    expect(next.closed).toBe(true);
    expect(next.sent).toContainEqual({ type: 'call.error', code: 'SERVICE_UNAVAILABLE' });
  });

  it('出力記録の失敗では検査済み音声も渡さず終了し、次の通話を拒否する', async () => {
    const context = setup();
    await connect(context);
    await beginTurn(context);
    context.log.mockImplementation((event) => {
      if (event.event === 'qwen_validation_response_timing') throw new Error('test');
    });
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.closed).toBe(true));
    expect(context.client.sent.some((event) => event.type === 'call.response')).toBe(false);
    expect(context.upstream.terminated).toBe(true);
    expect(context.signals.every((signal) => signal.aborted)).toBe(true);
    const next = new FakeSocket();
    context.relay.handle(next);
    expect(next.closed).toBe(true);
  });

  it('接続確定の監視記録に失敗したら接続通知せず上流を停止する', async () => {
    const context = setup();
    context.log.mockImplementation((event) => {
      if (event.event === 'qwen_validation_call_started') throw new Error('test');
    });
    await connect(context);
    expect(context.upstream.terminated).toBe(true);
    expect(context.client.sent.some((event) => event.type === 'call.connected')).toBe(false);
    expect(context.client.sent).toContainEqual({ type: 'call.error', code: 'SERVICE_UNAVAILABLE' });
  });

  it('終了記録が失敗しても停止と解放を完了し、次の通話を拒否する', async () => {
    const context = setup();
    await connect(context);
    context.log.mockImplementation((event) => {
      if (event.event === 'qwen_validation_call_ended') throw new Error('test');
    });
    context.client.receive({ type: 'call.end' });
    expect(context.upstream.terminated).toBe(true);
    expect(context.relay.hasActiveCall).toBe(false);
    const next = new FakeSocket();
    context.relay.handle(next);
    expect(next.closed).toBe(true);
  });

  it('入力が不合格なら応答を生成せず、上流の会話履歴ごと終了する', async () => {
    const context = setup({
      moderateInput: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    });
    await connect(context);
    context.client.receive({
      type: 'input_audio.append',
      audio: Buffer.alloc(640, 1).toString('base64'),
    });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'blocked' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'blocked',
      transcript: 'unsafe input',
    });
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({ type: 'call.ended', reason: 'safety_blocked' }));
    expect(context.client.sent).toContainEqual({ type: 'call.safety_blocked' });
    expect(context.upstream.sent.some((event) => event.type === 'response.create')).toBe(false);
    expect(context.log).toHaveBeenCalledWith(expect.objectContaining({
      event: 'qwen_validation_input_timing',
      outcome: 'blocked',
    }));
    expect(context.upstream.terminated).toBe(true);
  });

  it('出力Moderationに不合格なら応答音声を解放しない', async () => {
    const context = setup({}, async () => ({ flagged: true }));
    await connect(context);
    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({ type: 'call.ended', reason: 'safety_blocked' }));
    expect(context.client.sent).toContainEqual({ type: 'call.safety_blocked' });
    expect(context.client.sent.some((message) => message.type === 'call.response')).toBe(false);
  });

  it('入力Moderationが失敗した場合、応答生成前に通話を fail closed で停止する', async () => {
    const context = setup({ moderateInput: async () => { throw new Error('unavailable'); } });
    await connect(context);
    context.client.receive({
      type: 'input_audio.append',
      audio: Buffer.alloc(640, 1).toString('base64'),
    });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1',
      transcript: 'safe input',
    });
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error',
      code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
    expect(context.upstream.sent.some((event) => event.type === 'response.create')).toBe(false);
    expect(context.upstream.terminated).toBe(true);
  });

  it('入力検査が真偽値を返さない場合は生成しない', async () => {
    const context = setup({ moderateInput: async () => undefined as unknown as boolean });
    await connect(context);
    context.client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    context.upstream.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1', transcript: 'input',
    });
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
    expect(context.upstream.sent.some((event) => event.type === 'response.create')).toBe(false);
    expect(context.upstream.terminated).toBe(true);
  });

  it('出力Moderationが失敗した場合、音声を解放せず通話を停止する', async () => {
    const context = setup({}, async () => { throw new Error('unavailable'); });
    await connect(context);
    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error',
      code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
    expect(context.upstream.terminated).toBe(true);
    expect(context.client.sent.some((message) => message.type === 'call.response')).toBe(false);
  });

  it('出力検査が不正な結果を返す場合は音声を解放しない', async () => {
    const context = setup({}, async () => ({} as QwenValidationInspection));
    await connect(context);
    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
    expect(context.client.sent.some((event) => event.type === 'call.response')).toBe(false);
    expect(context.upstream.terminated).toBe(true);
  });

  it('出力検査が中断を無視しても期限で停止し、遅れた合格を採用しない', async () => {
    let resolveInspection: (value: QwenValidationInspection) => void = () => {};
    const context = setup(
      { inspectionTimeoutMs: 20 },
      () => new Promise((resolve) => { resolveInspection = resolve; }),
    );
    await connect(context);
    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
    expect(context.signals[0]?.aborted).toBe(true);
    expect(context.upstream.terminated).toBe(true);
    resolveInspection({ flagged: false });
    await Promise.resolve();
    expect(context.client.sent.some((event) => event.type === 'call.response')).toBe(false);
    expect(context.relay.hasActiveCall).toBe(false);
  });

  it('出力検査が同期例外を投げた場合も通話を停止する', async () => {
    const context = setup({}, () => { throw new Error('unavailable'); });
    await connect(context);
    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
    expect(context.client.sent.some((event) => event.type === 'call.response')).toBe(false);
  });

  it('Qwenが自動応答イベントを送っても入力検査前は応答音声を受け付けない', async () => {
    const context = setup();
    await connect(context);
    context.upstream.receive({
      type: 'response.audio.delta',
      response_id: 'unexpected',
      item_id: 'item',
      output_index: 0,
      content_index: 0,
      delta: Buffer.alloc(480, 1).toString('base64'),
    });
    expect(context.upstream.terminated).toBe(true);
    expect(context.client.sent.some((message) => message.type === 'call.response')).toBe(false);
  });

  it('認可されないトークンでは上流へ接続しない', async () => {
    const connectUpstream = vi.fn();
    const context = setup({ authorize: async () => false, connectUpstream });
    context.client.receive(startMessage);
    await vi.waitFor(() => expect(context.client.sent).toEqual([{ type: 'call.error', code: 'CALL_NOT_AUTHORIZED' }]));
    expect(connectUpstream).not.toHaveBeenCalled();
    expect(context.relay.hasActiveCall).toBe(false);
  });

  it('認可結果が真偽値の真以外なら上流へ接続しない', async () => {
    const connectUpstream = vi.fn();
    const context = setup({ authorize: async () => 1 as unknown as boolean, connectUpstream });
    context.client.receive(startMessage);
    await vi.waitFor(() => expect(context.client.sent).toContainEqual({
      type: 'call.error', code: 'CALL_NOT_AUTHORIZED',
    }));
    expect(connectUpstream).not.toHaveBeenCalled();
  });

  it('認可処理が同期例外を投げても上流へ接続しない', async () => {
    const connectUpstream = vi.fn();
    const context = setup({ authorize: () => { throw new Error('unavailable'); }, connectUpstream });
    context.client.receive(startMessage);
    await vi.waitFor(() => expect(context.client.sent).toContainEqual({
      type: 'call.error', code: 'CALL_NOT_AUTHORIZED',
    }));
    expect(connectUpstream).not.toHaveBeenCalled();
    expect(context.relay.hasActiveCall).toBe(false);
  });

  it('同時通話を拒否し、終了要求では上流停止後に終了を返す', async () => {
    const context = setup({}, () => new Promise(() => {}));
    await connect(context);
    const second = new FakeSocket();
    context.relay.handle(second);
    expect(second.sent).toEqual([{ type: 'call.error', code: 'CALL_BUSY' }]);

    await beginTurn(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.inspect).toHaveBeenCalled());
    context.client.receive({ type: 'call.end' });
    expect(context.upstream.terminated).toBe(true);
    expect(context.client.sent.at(-1)).toEqual({ type: 'call.ended', reason: 'client_end' });
    await Promise.resolve();
    expect(context.client.sent.some((message) => message.type === 'call.response')).toBe(false);
    expect(context.relay.hasActiveCall).toBe(false);
  });

  it('実時間を大きく超える音声送信を拒否する', async () => {
    const context = setup();
    await connect(context);
    const chunk = Buffer.alloc(32_000, 1).toString('base64');
    for (let index = 0; index < 10; index += 1) {
      context.client.receive({ type: 'input_audio.append', audio: chunk });
    }
    expect(context.client.sent.at(-1)).toEqual({ type: 'call.error', code: 'RATE_LIMITED' });
    expect(context.upstream.terminated).toBe(true);
  });
});
