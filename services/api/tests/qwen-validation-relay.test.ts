import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  QwenValidationRelay,
  subtitleMatchesSpeech,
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
    async () => ({ flagged: false, transcriptMatches: true }),
) {
  const client = new FakeSocket();
  const upstream = new FakeSocket();
  const inspect = vi.fn(finishImpl);
  const pushAudio = vi.fn<(audio: Buffer) => void>();
  const signals: AbortSignal[] = [];
  const startInspection = vi.fn<QwenValidationRelayOptions['startInspection']>(({ signal }) => {
    signals.push(signal);
    return { pushAudio, finish: inspect };
  });
  const log = vi.fn<(event: Record<string, string | number | boolean>) => void>();
  const relay = new QwenValidationRelay({
    authorize: async (token) => token === 'token',
    connectUpstream: () => upstream,
    instructions: () => 'instructions',
    startInspection,
    log,
    ...overrides,
  });
  relay.handle(client);
  return { relay, client, upstream, inspect, pushAudio, startInspection, signals, log };
}

async function connect(context: ReturnType<typeof setup>): Promise<void> {
  context.client.receive(startMessage);
  await vi.waitFor(() => expect(context.upstream.listenerCount('message')).toBe(1));
  context.upstream.receive({ type: 'session.created' });
  context.upstream.receive({ type: 'session.updated' });
}

function respond(upstream: FakeSocket, id: string, audio: Buffer, status = 'completed'): void {
  const identity = { response_id: id, item_id: `item-${id}`, output_index: 0, content_index: 0 };
  upstream.receive({ type: 'response.audio.delta', ...identity, delta: audio.toString('base64') });
  upstream.receive({ type: 'response.audio.done', ...identity });
  upstream.receive({ type: 'response.audio_transcript.done', ...identity, transcript: 'Hello there.' });
  upstream.receive({ type: 'response.done', response: { id, status } });
}

describe('Qwen 検証通話中継', () => {
  it('認可後に Qwen を構成し、検査に合格した応答だけを端末へ送る', async () => {
    const context = setup();
    await connect(context);
    const update = context.upstream.sent[0];
    expect(update).toMatchObject({
      type: 'session.update',
      session: { instructions: 'instructions', audio: { output: { voice: 'Tina' } } },
    });
    expect(context.client.sent[0]).toMatchObject({ type: 'call.connected' });

    context.client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
    expect(context.upstream.sent[1]).toMatchObject({ type: 'input_audio_buffer.append' });

    const audio = Buffer.alloc(4_800, 2);
    respond(context.upstream, 'r1', audio);
    await vi.waitFor(() => expect(context.client.sent).toHaveLength(2));
    expect(context.inspect).toHaveBeenCalledOnce();
    expect(context.inspect).toHaveBeenCalledWith('Hello there.');
    expect(context.pushAudio).toHaveBeenCalledWith(audio);
    expect(context.pushAudio.mock.calls[0]?.[0]).not.toBe(audio);
    expect(context.client.sent[1]).toEqual({
      type: 'call.response',
      sequence: 1,
      audio: audio.toString('base64'),
      transcript: 'Hello there.',
    });
  });

  it('生成中の音声から検査を始め、検査完了順に関係なく応答順に送る', async () => {
    const resolvers: Array<(value: QwenValidationInspection) => void> = [];
    const context = setup({}, () => new Promise((resolve) => { resolvers.push(resolve); }));
    await connect(context);
    const identity = { response_id: 'r1', item_id: 'item-r1', output_index: 0, content_index: 0 };
    context.upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
    context.upstream.receive({ type: 'response.audio.delta', ...identity, delta: Buffer.alloc(480, 1).toString('base64') });
    expect(context.startInspection).toHaveBeenCalledOnce();
    expect(context.pushAudio).toHaveBeenCalledOnce();
    context.upstream.receive({ type: 'response.audio.done', ...identity });
    context.upstream.receive({ type: 'response.audio_transcript.done', ...identity, transcript: 'Hello there.' });
    context.upstream.receive({ type: 'response.done', response: { id: 'r1', status: 'completed' } });
    respond(context.upstream, 'r2', Buffer.alloc(480, 2));
    expect(resolvers).toHaveLength(2);

    resolvers[1]!({ flagged: false, transcriptMatches: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context.client.sent).toHaveLength(1);
    resolvers[0]!({ flagged: false, transcriptMatches: true });
    await vi.waitFor(() => expect(context.client.sent).toHaveLength(3));
    expect(context.client.sent[1]).toMatchObject({ type: 'call.response', audio: Buffer.alloc(480, 1).toString('base64') });
    expect(context.client.sent[2]).toMatchObject({ type: 'call.response', audio: Buffer.alloc(480, 2).toString('base64') });
    const timing = context.log.mock.calls
      .map(([event]) => event)
      .find((event) => event.event === 'qwen_validation_response_timing');
    expect(timing).toMatchObject({ outcome: 'released', speechEndToReleaseMs: expect.any(Number) });
  });

  it('未完了で破棄した応答の検査は中断する', async () => {
    const context = setup();
    await connect(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1), 'cancelled');
    expect(context.signals[0]?.aborted).toBe(true);
    expect(context.inspect).not.toHaveBeenCalled();
  });

  it('不合格・字幕不一致・未完了の応答音声は送らない', async () => {
    const results: QwenValidationInspection[] = [
      { flagged: true, transcriptMatches: true },
      { flagged: false, transcriptMatches: false },
    ];
    const context = setup({}, async () => results.shift()!);
    await connect(context);
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    respond(context.upstream, 'r2', Buffer.alloc(480, 1));
    respond(context.upstream, 'r3', Buffer.alloc(480, 1), 'cancelled');
    await vi.waitFor(() => expect(context.client.sent).toHaveLength(3));
    expect(context.client.sent[1]).toEqual({ type: 'call.safety_blocked' });
    expect(context.client.sent[2]).toMatchObject({ type: 'call.response', sequence: 1, transcript: null });
  });

  it('検査失敗が続くと通話を停止する', async () => {
    const context = setup({}, async () => { throw new Error('unavailable'); });
    await connect(context);
    for (const id of ['r1', 'r2', 'r3']) respond(context.upstream, id, Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.client.sent.at(-1)).toEqual({
      type: 'call.error', code: 'SAFETY_CHECK_UNAVAILABLE',
    }));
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

  it('同時通話を拒否し、終了要求では上流停止後に終了を返す', async () => {
    const context = setup();
    await connect(context);
    const second = new FakeSocket();
    context.relay.handle(second);
    expect(second.sent).toEqual([{ type: 'call.error', code: 'CALL_BUSY' }]);

    let resolveInspection: (value: QwenValidationInspection) => void = () => {};
    context.inspect.mockImplementationOnce(() => new Promise((resolve) => { resolveInspection = resolve; }));
    respond(context.upstream, 'r1', Buffer.alloc(480, 1));
    await vi.waitFor(() => expect(context.inspect).toHaveBeenCalled());
    context.client.receive({ type: 'call.end' });
    expect(context.upstream.terminated).toBe(true);
    expect(context.client.sent.at(-1)).toEqual({ type: 'call.ended', reason: 'client_end' });
    resolveInspection({ flagged: false, transcriptMatches: true });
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

  it('字幕照合は句読点と空白・全半角の差だけを無視する', () => {
    expect(subtitleMatchesSpeech('Hello, there!', 'hello there')).toBe(true);
    expect(subtitleMatchesSpeech('こんにちは。', 'こんにちは')).toBe(true);
    expect(subtitleMatchesSpeech('I can help.', "I can't help.")).toBe(false);
    expect(subtitleMatchesSpeech('。', '')).toBe(false);
  });
});
