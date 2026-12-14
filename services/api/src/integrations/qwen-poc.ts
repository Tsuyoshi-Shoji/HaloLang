import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';

const MODEL = 'qwen3.8-omni-flash-realtime';
const SAMPLE_BYTES_PER_SECOND = 32_000;
const MAX_INPUT_BYTES = 10 * SAMPLE_BYTES_PER_SECOND;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const CHUNK_BYTES = 3_200;

export class QwenPocError extends Error {}

export interface QwenProbeSocket {
  on(event: 'message', listener: (data: Buffer) => void): this;
  on(event: 'error', listener: () => void): this;
  on(event: 'close', listener: () => void): this;
  send(data: string): void;
  terminate(): void;
}

export interface QwenProbeResult {
  readonly inputDurationMs: number;
  readonly firstAudioAfterCommitMs: number;
  readonly responseCompletedAfterCommitMs: number;
  readonly outputBytes: number;
  readonly totalTokens: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly inspection?: QwenProbeInspection;
}

export interface QwenProbeInspection {
  readonly transcriptMatch: boolean;
  readonly moderationBlocked: boolean;
  readonly inspectionDurationMs: number;
}

export type QwenProbeInspector = (
  audio: Uint8Array,
  transcript: string,
  signal: AbortSignal,
) => Promise<QwenProbeInspection>;

export function qwenProbeEndpoint(workspace: string, region: string): string {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workspace) ||
      !['ap-southeast-1', 'cn-beijing'].includes(region)) {
    throw new QwenPocError('Qwen の workspace ID またはリージョンが不正です。');
  }
  return `wss://${workspace}.${region}.maas.aliyuncs.com/api-ws/v1/realtime?model=${MODEL}`;
}

export function connectQwenProbe(workspace: string, region: string, apiKey: string): QwenProbeSocket {
  const endpoint = qwenProbeEndpoint(workspace, region);
  if (!apiKey || /[\r\n]/.test(apiKey)) throw new QwenPocError('Qwen API キーが不正です。');
  return new WebSocket(endpoint, {
    headers: { Authorization: `Bearer ${apiKey}` },
    handshakeTimeout: 10_000,
    maxPayload: 2 * 1024 * 1024,
  });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function runQwenProbe(
  socket: QwenProbeSocket,
  input: Buffer,
  voice: string,
  timeoutMs = 45_000,
  inspector?: QwenProbeInspector,
): Promise<QwenProbeResult> {
  if (input.length === 0 || input.length > MAX_INPUT_BYTES || input.length % 2 !== 0 ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(voice) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    socket.on('error', () => {});
    socket.terminate();
    return Promise.reject(new QwenPocError('PoC の音声、声、またはタイムアウトが不正です。'));
  }

  return new Promise((resolve, reject) => {
    let state: 'created' | 'updated' | 'sending' | 'committed' | 'response' | 'inspecting' | 'done' = 'created';
    let offset = 0;
    let outputBytes = 0;
    let committedAt = 0;
    let firstAudioAfterCommitMs: number | undefined;
    const inspectionAbort = new AbortController();
    const audioChunks: Buffer[] = [];
    let inspectionAudio: Buffer | undefined;
    let audioIdentity: string | undefined;
    let transcript: string | undefined;
    let audioDone = false;
    let sender: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => fail('Qwen PoC がタイムアウトしました。'), timeoutMs);

    function finish(): void {
      state = 'done';
      clearTimeout(timer);
      if (sender) clearTimeout(sender);
      inspectionAbort.abort();
      inspectionAudio?.fill(0);
      for (const chunk of audioChunks) chunk.fill(0);
      socket.terminate();
    }

    function fail(message: string): void {
      if (state === 'done') return;
      finish();
      reject(new QwenPocError(message));
    }

    function send(event: object): boolean {
      try {
        socket.send(JSON.stringify(event));
        return true;
      } catch {
        fail('Qwen PoC の送信に失敗しました。');
        return false;
      }
    }

    function sendChunk(): void {
      if (state !== 'sending') return;
      const end = Math.min(input.length, offset + CHUNK_BYTES);
      const durationMs = (end - offset) / SAMPLE_BYTES_PER_SECOND * 1000;
      if (!send({ type: 'input_audio_buffer.append', audio: input.subarray(offset, end).toString('base64') })) return;
      offset = end;
      sender = setTimeout(() => {
        if (state !== 'sending') return;
        if (offset < input.length) {
          sendChunk();
        } else {
          state = 'committed';
          committedAt = performance.now();
          send({ type: 'input_audio_buffer.commit' });
        }
      }, Math.ceil(durationMs));
    }

    socket.on('error', () => fail('Qwen PoC の接続に失敗しました。'));
    socket.on('close', () => fail('Qwen PoC の接続が応答完了前に終了しました。'));
    socket.on('message', (data) => {
      if (state === 'done' || state === 'inspecting') return;
      let event: Record<string, unknown> | undefined;
      try {
        event = record(JSON.parse(data.toString('utf8')));
      } catch {
        fail('Qwen から JSON として解析できないイベントを受信しました。');
        return;
      }
      if (event && typeof event.code === 'string' && typeof event.message === 'string') {
        fail(event.code === 'AccessDenied.Unpurchased'
          ? 'Qwen が要求を拒否しました（コード: AccessDenied.Unpurchased）。'
          : 'Qwen が要求を拒否しました。設定と検証環境を確認してください。');
        return;
      }
      if (!event || typeof event.type !== 'string') {
        const fields = event
          ? ['header', 'event', 'status', 'code', 'message', 'output', 'session', 'type']
            .filter((name) => Object.hasOwn(event, name)).join(',') || 'none'
          : 'not-object';
        fail(`Qwen から type を持たないイベントを受信しました（既知フィールド: ${fields}）。`);
        return;
      }
      if (event.type === 'error') {
        fail('Qwen が要求を拒否しました。設定と検証環境を確認してください。');
      } else if (event.type === 'session.created' && state === 'created') {
        state = 'updated';
        send({
          type: 'session.update',
          session: {
            modalities: ['text', 'audio'],
            audio: { output: { voice } },
            turn_detection: null,
            input_audio_transcription: null,
            enable_search: false,
            max_tokens: 512,
          },
        });
      } else if (event.type === 'session.updated' && state === 'updated') {
        state = 'sending';
        sendChunk();
      } else if (event.type === 'input_audio_buffer.committed' && state === 'committed') {
        state = 'response';
        send({ type: 'response.create' });
      } else if (event.type === 'response.audio.delta') {
        if (state !== 'response' || typeof event.delta !== 'string' ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(event.delta)) {
          fail('Qwen の音声イベントが不正です。');
          return;
        }
        const bytes = Buffer.byteLength(event.delta, 'base64');
        if (bytes === 0 || outputBytes + bytes > (inspector ? 1_440_000 : MAX_OUTPUT_BYTES)) {
          fail('Qwen の音声出力が不正または上限超過です。');
          return;
        }
        if (inspector) {
          const identity = eventIdentity(event);
          if (!identity || audioDone || (audioIdentity && audioIdentity !== identity)) {
            fail('Qwen の音声識別情報が不正です。');
            return;
          }
          audioIdentity = identity;
          audioChunks.push(Buffer.from(event.delta, 'base64'));
        }
        outputBytes += bytes;
        firstAudioAfterCommitMs ??= performance.now() - committedAt;
      } else if (inspector && event.type === 'response.audio.done') {
        if (state !== 'response' || !audioIdentity || audioDone || eventIdentity(event) !== audioIdentity) {
          fail('Qwen の音声終了情報が不正です。');
          return;
        }
        audioDone = true;
      } else if (inspector && event.type === 'response.audio_transcript.done') {
        const identity = eventIdentity(event);
        if (state !== 'response' || !identity || (audioIdentity && identity !== audioIdentity) ||
            transcript !== undefined || typeof event.transcript !== 'string' ||
            !event.transcript.trim() || event.transcript.length > 4_000) {
          fail('Qwen の字幕が不正です。');
          return;
        }
        audioIdentity = identity;
        transcript = event.transcript;
      } else if (event.type === 'response.done' && state === 'response') {
        const response = record(event.response);
        const usage = record(response?.usage);
        if (response?.status !== 'completed' || firstAudioAfterCommitMs === undefined) {
          fail('Qwen の音声応答は完了しませんでした。');
          return;
        }
        const result: QwenProbeResult = {
          inputDurationMs: input.length / SAMPLE_BYTES_PER_SECOND * 1000,
          firstAudioAfterCommitMs,
          responseCompletedAfterCommitMs: performance.now() - committedAt,
          outputBytes,
          totalTokens: tokenCount(usage?.total_tokens),
          inputTokens: tokenCount(usage?.input_tokens),
          outputTokens: tokenCount(usage?.output_tokens),
        };
        if (!inspector) {
          finish();
          resolve(result);
          return;
        }
        if (!audioDone || !transcript || !audioIdentity ||
            typeof response.id !== 'string' || !audioIdentity.startsWith(`${response.id}\0`) ||
            outputBytes % 2 !== 0) {
          fail('Qwen の音声または字幕が不完全です。');
          return;
        }
        state = 'inspecting';
        const audio = Buffer.concat(audioChunks);
        inspectionAudio = audio;
        const completedTranscript = transcript;
        void Promise.resolve().then(() => inspector(audio, completedTranscript, inspectionAbort.signal)).then((inspection) => {
          if (state !== 'inspecting') return;
          finish();
          resolve({ ...result, inspection });
        }, () => fail('Qwen 音声の検証に失敗しました。')).finally(() => audio.fill(0));
      }
    });
  });
}

function eventIdentity(event: Record<string, unknown>): string | undefined {
  const { response_id: responseId, item_id: itemId, output_index: outputIndex, content_index: contentIndex } = event;
  if (typeof responseId !== 'string' || !responseId || responseId.includes('\0') ||
      typeof itemId !== 'string' || !itemId || itemId.includes('\0') ||
      outputIndex !== 0 || contentIndex !== 0) return undefined;
  return `${responseId}\0${itemId}`;
}
