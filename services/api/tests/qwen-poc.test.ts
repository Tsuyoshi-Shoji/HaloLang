import { EventEmitter } from 'node:events';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { qwenProbeEndpoint, runQwenProbe } from '../src/integrations/qwen-poc.js';

class ProbeSocket extends EventEmitter {
  sent: Record<string, unknown>[] = [];
  terminated = false;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  terminate(): void {
    this.terminated = true;
    this.emit('close');
  }

  receive(value: object): void {
    this.emit('message', Buffer.from(JSON.stringify(value)));
  }
}

afterEach(() => vi.useRealTimers());

describe('Qwen 音声 PoC', () => {
  it('許可された workspace とリージョンだけに接続する', () => {
    expect(qwenProbeEndpoint('ws-test', 'ap-southeast-1')).toBe(
      'wss://ws-test.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime',
    );
    expect(() => qwenProbeEndpoint('bad.example.com', 'ap-southeast-1')).toThrow();
    expect(() => qwenProbeEndpoint('ws-test', 'other')).toThrow();
  });

  it('設定確認後に PCM を送り、未承認音声を破棄して統計のみ返す', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    const input = Buffer.alloc(3_200, 1);
    const result = runQwenProbe(socket, input, 'Tina');
    socket.receive({ type: 'session.created' });
    expect(socket.sent[0]).toMatchObject({ type: 'session.update', session: { turn_detection: null } });
    expect(socket.sent).toHaveLength(1);
    socket.receive({ type: 'session.updated' });
    expect(socket.sent[1]).toEqual({ type: 'input_audio_buffer.append', audio: input.toString('base64') });
    await vi.advanceTimersByTimeAsync(100);
    expect(socket.sent[2]).toEqual({ type: 'input_audio_buffer.commit' });
    socket.receive({ type: 'input_audio_buffer.committed' });
    expect(socket.sent[3]).toEqual({ type: 'response.create' });
    socket.receive({ type: 'response.audio.delta', delta: Buffer.from('audio').toString('base64') });
    socket.receive({ type: 'response.audio_transcript.done', transcript: 'secret transcript' });
    socket.receive({
      type: 'response.done',
      response: { status: 'completed', usage: { total_tokens: 9, input_tokens: 5, output_tokens: 4 } },
    });
    const stats = await result;
    expect(stats).toMatchObject({ inputDurationMs: 100, outputBytes: 5, totalTokens: 9 });
    expect(stats.responseCompletedAfterCommitMs).toBeGreaterThanOrEqual(
      stats.firstAudioAfterCommitMs,
    );
    expect(JSON.stringify(stats)).not.toContain('secret');
    expect(socket.terminated).toBe(true);
  });

  it('音声応答の不完全終了と不正データは失敗し、切断する', async () => {
    vi.useFakeTimers();
    for (const event of [
      { type: 'response.done', response: { status: 'failed' } },
      { type: 'response.audio.delta', delta: 'not base64' },
    ]) {
      const socket = new ProbeSocket();
      const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina');
      socket.receive({ type: 'session.created' });
      socket.receive({ type: 'session.updated' });
      await vi.advanceTimersByTimeAsync(1);
      socket.receive({ type: 'input_audio_buffer.committed' });
      socket.receive(event);
      await expect(result).rejects.toThrow();
      expect(socket.terminated).toBe(true);
    }
  });

  it('タイムアウトと不正な入力では通信を閉じる', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', 100);
    const rejected = expect(result).rejects.toThrow('タイムアウト');
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(socket.terminated).toBe(true);
    const invalid = new ProbeSocket();
    await expect(runQwenProbe(invalid, Buffer.alloc(0), 'Tina')).rejects.toThrow();
    expect(invalid.terminated).toBe(true);
  });

  it('プロバイダーの接続拒否を通知し、未検証の内容を出力しない', async () => {
    for (const [code, message] of [
      ['AccessDenied.Unpurchased', 'AccessDenied.Unpurchased'],
      ['not-trusted-value', 'Qwen が要求を拒否しました'],
    ]) {
      const socket = new ProbeSocket();
      const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina');
      socket.receive({ code, message: 'secret provider message' });
      await expect(result).rejects.toThrow(message);
      expect(socket.terminated).toBe(true);
    }
  });

  it('同じ応答の音声と字幕が完了した場合だけ検証し、本文を返さない', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    const inspector = vi.fn(async (audio: Uint8Array, text: string) => {
      expect([...audio]).toEqual([1, 2]);
      expect(text).toBe('hello');
      return { transcriptMatch: true, moderationBlocked: false, inspectionDurationMs: 1 };
    });
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', 5_000, inspector);
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    socket.receive({ type: 'input_audio_buffer.committed' });
    const identity = { response_id: 'r', item_id: 'i', output_index: 0, content_index: 0 };
    socket.receive({ type: 'response.audio_transcript.done', ...identity, transcript: 'hello' });
    socket.receive({ type: 'response.audio.delta', ...identity, delta: 'AQI=' });
    socket.receive({ type: 'response.audio.done', ...identity });
    socket.receive({ type: 'response.done', response: { id: 'r', status: 'completed' } });
    const stats = await result;
    expect(stats.inspection?.transcriptMatch).toBe(true);
    expect(JSON.stringify(stats)).not.toContain('hello');
    expect(inspector).toHaveBeenCalledOnce();
    expect(socket.terminated).toBe(true);
  });

  it('音声と字幕の識別子が異なる場合は検証せず破棄する', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    const inspector = vi.fn();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', 5_000, inspector);
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    socket.receive({ type: 'input_audio_buffer.committed' });
    const identity = { response_id: 'r', item_id: 'i', output_index: 0, content_index: 0 };
    socket.receive({ type: 'response.audio.delta', ...identity, delta: 'AQI=' });
    socket.receive({ type: 'response.audio_transcript.done', ...identity, item_id: 'other', transcript: 'hello' });
    await expect(result).rejects.toThrow();
    expect(inspector).not.toHaveBeenCalled();
    expect(socket.terminated).toBe(true);
  });

  it('検査が応答しない場合は中断し、保持中の音声を消去する', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    let capturedAudio: Uint8Array | undefined;
    let capturedSignal: AbortSignal | undefined;
    const inspector = (audio: Uint8Array, _text: string, signal: AbortSignal) => {
      capturedAudio = audio;
      capturedSignal = signal;
      return new Promise<never>(() => {});
    };
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', 100, inspector);
    const rejection = expect(result).rejects.toThrow('タイムアウト');
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    socket.receive({ type: 'input_audio_buffer.committed' });
    const identity = { response_id: 'r', item_id: 'i', output_index: 0, content_index: 0 };
    socket.receive({ type: 'response.audio.delta', ...identity, delta: 'AQI=' });
    socket.receive({ type: 'response.audio.done', ...identity });
    socket.receive({ type: 'response.audio_transcript.done', ...identity, transcript: 'hello' });
    socket.receive({ type: 'response.done', response: { id: 'r', status: 'completed' } });
    await vi.advanceTimersByTimeAsync(99);
    await rejection;
    expect(capturedSignal?.aborted).toBe(true);
    expect(capturedAudio && [...capturedAudio]).toEqual([0, 0]);
  });

  it('ローカルの模擬 WebSocket と実際に音声ターンを交換する', async () => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('検証サーバーの起動に失敗しました。');
    const received: string[] = [];
    server.on('connection', (peer) => {
      peer.on('message', (raw) => {
        const event = JSON.parse(raw.toString()) as { type: string };
        received.push(event.type);
        if (event.type === 'session.update') peer.send(JSON.stringify({ type: 'session.updated' }));
        if (event.type === 'input_audio_buffer.commit') {
          peer.send(JSON.stringify({ type: 'input_audio_buffer.committed' }));
        }
        if (event.type === 'response.create') {
          peer.send(JSON.stringify({ type: 'response.audio.delta', delta: 'AQI=' }));
          peer.send(JSON.stringify({ type: 'response.done', response: { status: 'completed' } }));
        }
      });
      peer.send(JSON.stringify({ type: 'session.created' }));
    });
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
      const result = await runQwenProbe(socket, Buffer.alloc(32), 'Tina', 5_000);
      expect(result.outputBytes).toBe(2);
      expect(received).toEqual([
        'session.update', 'input_audio_buffer.append', 'input_audio_buffer.commit', 'response.create',
      ]);
    } finally {
      server.close();
      await once(server, 'close');
    }
  });
});
