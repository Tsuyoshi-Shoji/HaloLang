import { EventEmitter } from 'node:events';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { connectQwenProbe, qwenProbeEndpoint, runQwenProbe } from '../src/integrations/qwen-poc.js';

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

const moderate = vi.fn(async () => false);
const audioIdentity = {
  response_id: 'r1',
  item_id: 'output-1',
  output_index: 0,
  content_index: 0,
};

function commitInput(socket: ProbeSocket, transcript = 'safe input'): void {
  socket.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
  socket.receive({
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'input-1',
    transcript,
  });
}

function completeResponse(socket: ProbeSocket, transcript = 'safe reply'): void {
  socket.receive({ type: 'response.audio.delta', ...audioIdentity, delta: 'AQI=' });
  socket.receive({ type: 'response.audio.done', ...audioIdentity });
  socket.receive({
    type: 'response.audio_transcript.done',
    ...audioIdentity,
    transcript,
  });
  socket.receive({
    type: 'response.done',
    response: {
      id: 'r1',
      status: 'completed',
      usage: { total_tokens: 9, input_tokens: 5, output_tokens: 4 },
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  moderate.mockReset();
  moderate.mockResolvedValue(false);
});

describe('Qwen 音声 PoC', () => {
  it('許可された workspace とリージョンだけに接続する', () => {
    expect(qwenProbeEndpoint('ws-test', 'ap-southeast-1')).toBe(
      'wss://ws-test.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime',
    );
    expect(() => qwenProbeEndpoint('bad.example.com', 'ap-southeast-1')).toThrow();
    expect(() => qwenProbeEndpoint('ws-test', 'other')).toThrow();
  });

  it('モデルとワークスペースのZDR確認が未受入なら接続を拒否する', () => {
    expect(() => connectQwenProbe('ws-test', 'ap-southeast-1', 'synthetic-key'))
      .toThrow('ZDR確認が未受入');
  });

  it('入力転写のModeration通過後だけ応答生成し、出力転写検査後に統計を返す', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    const input = Buffer.alloc(3_200, 1);
    const result = runQwenProbe(socket, input, 'Tina', moderate);
    socket.receive({ type: 'session.created' });
    expect(socket.sent[0]).toMatchObject({
      type: 'session.update',
      session: {
        turn_detection: null,
        input_audio_transcription: { model: 'qwen3-asr-flash-realtime' },
      },
    });
    socket.receive({ type: 'session.updated' });
    expect(socket.sent[1]).toEqual({
      type: 'input_audio_buffer.append',
      audio: input.toString('base64'),
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(socket.sent[2]).toEqual({ type: 'input_audio_buffer.commit' });
    socket.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    socket.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1',
      transcript: 'secret input transcript',
    });
    await vi.waitFor(() => expect(socket.sent[3]).toEqual({ type: 'response.create' }));
    expect(moderate).toHaveBeenCalledTimes(1);
    expect(moderate).toHaveBeenCalledWith('secret input transcript', expect.any(AbortSignal));

    completeResponse(socket, 'secret output transcript');
    const stats = await result;
    expect(moderate).toHaveBeenCalledTimes(2);
    expect(moderate).toHaveBeenLastCalledWith('secret output transcript', expect.any(AbortSignal));
    expect(stats).toMatchObject({
      inputDurationMs: 100,
      outputBytes: 2,
      totalTokens: 9,
      inputModerationBlocked: false,
      outputModerationBlocked: false,
    });
    expect(stats.responseCompletedAfterCommitMs).toBeGreaterThanOrEqual(
      stats.firstAudioAfterCommitMs ?? 0,
    );
    expect(JSON.stringify(stats)).not.toContain('secret');
    expect(socket.terminated).toBe(true);
  });

  it('入力Moderationでブロックしたとき、応答を生成しない', async () => {
    vi.useFakeTimers();
    moderate.mockResolvedValueOnce(true);
    const socket = new ProbeSocket();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', moderate);
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    socket.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    socket.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1',
      transcript: 'unsafe input',
    });

    await expect(result).resolves.toMatchObject({
      inputModerationBlocked: true,
      outputModerationBlocked: null,
      firstAudioAfterCommitMs: null,
    });
    expect(socket.sent.some((event) => event.type === 'response.create')).toBe(false);
    expect(moderate).toHaveBeenCalledOnce();
    expect(socket.terminated).toBe(true);
  });

  it('入力文字起こしの不一致・失敗・不正な応答を fail closed で終了する', async () => {
    vi.useFakeTimers();
    for (const event of [
      { type: 'conversation.item.input_audio_transcription.failed' },
      {
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'wrong-item',
        transcript: 'safe input',
      },
    ]) {
      const socket = new ProbeSocket();
      const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', moderate);
      socket.receive({ type: 'session.created' });
      socket.receive({ type: 'session.updated' });
      await vi.advanceTimersByTimeAsync(1);
      socket.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
      socket.receive(event);
      await expect(result).rejects.toThrow();
      expect(socket.sent.some((message) => message.type === 'response.create')).toBe(false);
      expect(socket.terminated).toBe(true);
    }

    const invalid = new ProbeSocket();
    await expect(runQwenProbe(invalid, Buffer.alloc(0), 'Tina', moderate)).rejects.toThrow();
    expect(invalid.terminated).toBe(true);
  });

  it('Moderationが失敗した場合、応答生成前に終了する', async () => {
    vi.useFakeTimers();
    moderate.mockRejectedValueOnce(new Error('unavailable'));
    const socket = new ProbeSocket();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', moderate);
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    socket.receive({ type: 'input_audio_buffer.committed', item_id: 'input-1' });
    socket.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'input-1',
      transcript: 'safe input',
    });
    await expect(result).rejects.toThrow('安全性検査');
    expect(socket.sent.some((event) => event.type === 'response.create')).toBe(false);
    expect(socket.terminated).toBe(true);
  });

  it.each(['input', 'output'] as const)('%s 検査の不正な結果は成功としない', async (direction) => {
    vi.useFakeTimers();
    if (direction === 'output') moderate.mockResolvedValueOnce(false);
    moderate.mockResolvedValueOnce(undefined as unknown as boolean);
    const socket = new ProbeSocket();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', moderate);
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    commitInput(socket);
    if (direction === 'output') {
      await vi.waitFor(() => expect(socket.sent).toContainEqual({ type: 'response.create' }));
      completeResponse(socket);
    }
    await expect(result).rejects.toThrow('安全性検査');
    if (direction === 'input') {
      expect(socket.sent.some((event) => event.type === 'response.create')).toBe(false);
    }
    expect(socket.terminated).toBe(true);
  });

  it('入力検査が同期例外を投げても応答を生成しない', async () => {
    vi.useFakeTimers();
    const socket = new ProbeSocket();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', () => {
      throw new Error('unavailable');
    });
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    commitInput(socket);
    await expect(result).rejects.toThrow('安全性検査');
    expect(socket.sent.some((event) => event.type === 'response.create')).toBe(false);
    expect(socket.terminated).toBe(true);
  });

  it('応答文字起こしのModerationでブロックした結果を記録する', async () => {
    vi.useFakeTimers();
    moderate.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const socket = new ProbeSocket();
    const result = runQwenProbe(socket, Buffer.alloc(32), 'Tina', moderate);
    socket.receive({ type: 'session.created' });
    socket.receive({ type: 'session.updated' });
    await vi.advanceTimersByTimeAsync(1);
    commitInput(socket);
    await vi.waitFor(() => expect(socket.sent).toContainEqual({ type: 'response.create' }));
    completeResponse(socket);

    await expect(result).resolves.toMatchObject({
      inputModerationBlocked: false,
      outputModerationBlocked: true,
    });
    expect(socket.terminated).toBe(true);
  });

  it('ローカルの模擬 WebSocket でも入力検査後に応答を生成する', async () => {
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
          peer.send(JSON.stringify({ type: 'input_audio_buffer.committed', item_id: 'input-1' }));
          peer.send(JSON.stringify({
            type: 'conversation.item.input_audio_transcription.completed',
            item_id: 'input-1',
            transcript: 'safe input',
          }));
        }
        if (event.type === 'response.create') {
          peer.send(JSON.stringify({ type: 'response.audio.delta', ...audioIdentity, delta: 'AQI=' }));
          peer.send(JSON.stringify({ type: 'response.audio.done', ...audioIdentity }));
          peer.send(JSON.stringify({
            type: 'response.audio_transcript.done',
            ...audioIdentity,
            transcript: 'safe reply',
          }));
          peer.send(JSON.stringify({
            type: 'response.done',
            response: { id: 'r1', status: 'completed' },
          }));
        }
      });
      peer.send(JSON.stringify({ type: 'session.created' }));
    });
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
      const result = await runQwenProbe(socket, Buffer.alloc(32), 'Tina', moderate, 5_000);
      expect(result.outputBytes).toBe(2);
      expect(received).toEqual([
        'session.update',
        'input_audio_buffer.append',
        'input_audio_buffer.commit',
        'response.create',
      ]);
    } finally {
      server.close();
      await once(server, 'close');
    }
  });
});
