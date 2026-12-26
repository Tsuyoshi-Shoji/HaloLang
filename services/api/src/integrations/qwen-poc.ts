import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';

const MODEL = 'qwen3.8-omni-flash-realtime';
const SAMPLE_BYTES_PER_SECOND = 32_000;
const MAX_INPUT_BYTES = 10 * SAMPLE_BYTES_PER_SECOND;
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
  readonly inputTranscriptionMs: number;
  readonly inputModerationMs: number;
  readonly firstAudioAfterCommitMs: number | null;
  readonly responseCompletedAfterCommitMs: number | null;
  readonly outputBytes: number;
  readonly totalTokens: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly inputModerationBlocked: boolean;
  readonly outputModerationBlocked: boolean | null;
  readonly outputModerationMs: number | null;
}

export type QwenProbeModerator = (
  transcript: string,
  signal: AbortSignal,
) => Promise<boolean>;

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
  moderate: QwenProbeModerator,
  timeoutMs = 45_000,
): Promise<QwenProbeResult> {
  if (input.length === 0 || input.length > MAX_INPUT_BYTES || input.length % 2 !== 0 ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(voice) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    socket.on('error', () => {});
    socket.terminate();
    return Promise.reject(new QwenPocError('PoC の音声、声、またはタイムアウトが不正です。'));
  }

  return new Promise((resolve, reject) => {
    let state: 'created' | 'updated' | 'sending' | 'committed' | 'transcribing_input' |
      'moderating_input' | 'response' | 'moderating_output' | 'done' = 'created';
    let offset = 0;
    let outputBytes = 0;
    let committedAt = 0;
    let firstAudioAfterCommitMs: number | null = null;
    let inputItemId: string | undefined;
    let inputTranscriptionMs = 0;
    let inputModerationMs = 0;
    let inputModerationBlocked = false;
    let outputModerationMs = 0;
    const inspectionAbort = new AbortController();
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
      socket.terminate();
    }

    function fail(message: string): void {
      if (state === 'done') return;
      finish();
      reject(new QwenPocError(message));
    }

    function complete(
      inputBlocked: boolean,
      outputBlocked: boolean | null,
      usage?: Record<string, unknown>,
    ): void {
      const result: QwenProbeResult = {
        inputDurationMs: input.length / SAMPLE_BYTES_PER_SECOND * 1000,
        inputTranscriptionMs,
        inputModerationMs,
        firstAudioAfterCommitMs,
        responseCompletedAfterCommitMs: firstAudioAfterCommitMs === null
          ? null : performance.now() - committedAt,
        outputBytes,
        totalTokens: tokenCount(usage?.total_tokens),
        inputTokens: tokenCount(usage?.input_tokens),
        outputTokens: tokenCount(usage?.output_tokens),
        inputModerationBlocked: inputBlocked,
        outputModerationBlocked: outputBlocked,
        outputModerationMs: outputBlocked === null ? null : outputModerationMs,
      };
      finish();
      resolve(result);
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
      if (state === 'done') return;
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
            input_audio_transcription: { model: 'qwen3-asr-flash-realtime' },
            enable_search: false,
            max_tokens: 512,
          },
        });
      } else if (event.type === 'session.updated' && state === 'updated') {
        state = 'sending';
        sendChunk();
      } else if (event.type === 'input_audio_buffer.committed' && state === 'committed') {
        if (typeof event.item_id !== 'string' || !event.item_id) {
          fail('Qwen の入力音声確定情報が不正です。');
          return;
        }
        inputItemId = event.item_id;
        state = 'transcribing_input';
      } else if (event.type === 'conversation.item.input_audio_transcription.failed') {
        fail('Qwen の入力文字起こしに失敗しました。');
      } else if (event.type === 'conversation.item.input_audio_transcription.completed') {
        if (state !== 'transcribing_input' ||
            event.item_id !== inputItemId ||
            typeof event.transcript !== 'string' ||
            !event.transcript.trim() ||
            event.transcript.length > 4_000) {
          fail('Qwen の入力文字起こしが不正です。');
          return;
        }
        inputTranscriptionMs = performance.now() - committedAt;
        state = 'moderating_input';
        const moderationStartedAt = performance.now();
        const inputTranscript = event.transcript;
        void Promise.resolve().then(() => moderate(inputTranscript, inspectionAbort.signal)).then((flagged) => {
          if (state !== 'moderating_input') return;
          if (typeof flagged !== 'boolean') {
            fail('Qwen 入力文字起こしの安全性検査に失敗しました。');
            return;
          }
          inputModerationMs = performance.now() - moderationStartedAt;
          inputModerationBlocked = flagged;
          if (flagged) {
            complete(true, null);
            return;
          }
          state = 'response';
          send({ type: 'response.create' });
        }, () => fail('Qwen 入力文字起こしの安全性検査に失敗しました。'));
      } else if (event.type === 'response.audio.delta') {
        if (state !== 'response' || typeof event.delta !== 'string' ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(event.delta)) {
          fail('Qwen の音声イベントが不正です。');
          return;
        }
        const bytes = Buffer.byteLength(event.delta, 'base64');
        if (bytes === 0 || outputBytes + bytes > 1_440_000) {
          fail('Qwen の音声出力が不正または上限超過です。');
          return;
        }
        const identity = eventIdentity(event);
        if (!identity || audioDone || (audioIdentity && audioIdentity !== identity)) {
          fail('Qwen の音声識別情報が不正です。');
          return;
        }
        audioIdentity = identity;
        outputBytes += bytes;
        if (firstAudioAfterCommitMs === null) {
          firstAudioAfterCommitMs = performance.now() - committedAt;
        }
      } else if (event.type === 'response.audio.done') {
        if (state !== 'response' || !audioIdentity || audioDone || eventIdentity(event) !== audioIdentity) {
          fail('Qwen の音声終了情報が不正です。');
          return;
        }
        audioDone = true;
      } else if (event.type === 'response.audio_transcript.done') {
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
        if (response?.status !== 'completed' || firstAudioAfterCommitMs === null) {
          fail('Qwen の音声応答は完了しませんでした。');
          return;
        }
        if (!audioDone || !transcript || !audioIdentity ||
            typeof response.id !== 'string' || !audioIdentity.startsWith(`${response.id}\0`) ||
            outputBytes % 2 !== 0) {
          fail('Qwen の音声または字幕が不完全です。');
          return;
        }
        state = 'moderating_output';
        const moderationStartedAt = performance.now();
        const outputTranscript = transcript;
        void Promise.resolve().then(() => moderate(outputTranscript, inspectionAbort.signal)).then((flagged) => {
          if (state !== 'moderating_output') return;
          if (typeof flagged !== 'boolean') {
            fail('Qwen 応答文字起こしの安全性検査に失敗しました。');
            return;
          }
          outputModerationMs = performance.now() - moderationStartedAt;
          complete(inputModerationBlocked, flagged, usage);
        }, () => fail('Qwen 応答文字起こしの安全性検査に失敗しました。'));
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
