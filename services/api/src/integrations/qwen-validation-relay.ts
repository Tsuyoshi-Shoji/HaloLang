import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { QwenProbeSocket } from './qwen-poc.js';

/**
 * 検証ユーザー限定の Qwen 通話中継。
 *
 * - Qwen の応答音声は端末へ逐次転送せず、応答単位でメモリに保持する。
 * - 音声の文字起こしは生成中から並行して進め、応答完了後に字幕と文字起こしの両方の安全性検査が
 *   終わった応答だけを、応答順に端末へ送る。
 * - 不合格・検査失敗・中断の音声は端末へ送らずにゼロ埋めして破棄する。
 * - 会話本文・音声・トークンはログに出さない。
 */

export const QWEN_VALIDATION_CALL_PATH = '/v1/validation/qwen-call';

const INPUT_BYTES_PER_SECOND = 32_000;
const MAX_INPUT_MESSAGE_BYTES = INPUT_BYTES_PER_SECOND;
const MAX_CLIENT_MESSAGE_CHARS = 64 * 1024;
const MAX_RESPONSE_AUDIO_BYTES = 24_000 * 2 * 30;
const MAX_TRANSCRIPT_CHARS = 4_000;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export type QwenValidationLanguage = 'ja' | 'en' | 'zh-Hans' | 'ko';
export type QwenValidationMode = 'daily' | 'business';
export type QwenValidationVoice = 'male' | 'female';

export interface QwenValidationCallRequest {
  readonly learningLanguage: QwenValidationLanguage;
  readonly conversationMode: QwenValidationMode;
  readonly voiceType: QwenValidationVoice;
}

export interface QwenValidationInspection {
  readonly flagged: boolean;
  /** 検査内訳の所要時間（ミリ秒）。ログ専用で本文を含めない。 */
  readonly timingsMs?: Readonly<Record<string, number>>;
}

/** 1応答分の検査。応答完了後にテキストを検査する。 */
export interface QwenValidationInspectionSession {
  finish(transcript: string): Promise<QwenValidationInspection>;
}

export interface QwenValidationRelayOptions {
  authorize(accessToken: string): Promise<boolean>;
  connectUpstream(): QwenProbeSocket;
  instructions(request: QwenValidationCallRequest): string;
  moderateInput(transcript: string): Promise<boolean>;
  /** 応答の最初の音声が届いた時点で呼ぶ。signal の中断で検査も中断する。 */
  startInspection(input: { readonly signal: AbortSignal }): QwenValidationInspectionSession;
  log(event: Record<string, string | number | boolean>): void;
  readonly maxCallMs?: number;
  readonly idleMs?: number;
  readonly startTimeoutMs?: number;
  readonly inspectionTimeoutMs?: number;
  readonly maxResponses?: number;
}

export interface QwenValidationClientSocket {
  on(event: 'message', listener: (data: unknown, isBinary: boolean) => void): this;
  on(event: 'close', listener: () => void): this;
  on(event: 'error', listener: () => void): this;
  send(data: string): void;
  close(code?: number): void;
}

const VOICES: Readonly<Record<QwenValidationVoice, string>> = {
  female: 'Tina',
  male: 'Raymond',
};

export class QwenValidationRelay {
  private active: RelaySession | undefined;
  private monitoringFailed = false;

  constructor(private readonly options: QwenValidationRelayOptions) {}

  get hasActiveCall(): boolean {
    return this.active !== undefined;
  }

  handle(client: QwenValidationClientSocket): void {
    if (this.monitoringFailed) {
      sendJson(client, { type: 'call.error', code: 'SERVICE_UNAVAILABLE' });
      client.close(1008);
      return;
    }
    if (this.active) {
      // 検証環境では同時に1通話だけを許可し、利用量を抑える。
      sendJson(client, { type: 'call.error', code: 'CALL_BUSY' });
      client.close(1008);
      return;
    }
    const session = new RelaySession(client, this.options, () => {
      if (this.active === session) this.active = undefined;
    }, () => { this.monitoringFailed = true; });
    this.active = session;
  }
}

export function attachQwenValidationRelay(server: Server, relay: QwenValidationRelay): void {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_CHARS * 4 });
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'https://localhost');
    // ブラウザーからの接続（Origin 付き）は受け付けない。
    if (url.pathname !== QWEN_VALIDATION_CALL_PATH || url.search || request.headers.origin) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => relay.handle(client));
  });
}

interface PendingResponse {
  readonly id: string;
  identity: string | undefined;
  readonly chunks: Buffer[];
  bytes: number;
  audioDone: boolean;
  transcript: string | undefined;
  discarded: boolean;
  readonly controller: AbortController;
  inspection: QwenValidationInspectionSession | undefined;
  readonly speechStoppedAt: number | undefined;
  firstAudioAt: number | undefined;
}

type SessionState = 'awaiting_start' | 'authorizing' | 'upstream' | 'active' | 'closed';

class RelaySession {
  private state: SessionState = 'awaiting_start';
  private request: QwenValidationCallRequest | undefined;
  private upstream: QwenProbeSocket | undefined;
  private upstreamUpdated = false;
  private readonly abort = new AbortController();
  private readonly responses = new Map<string, PendingResponse>();
  private readonly pendingInspections = new Map<PendingResponse, Buffer>();
  private inspectionQueue: Promise<void> = Promise.resolve();
  private completedResponses = 0;
  private releasedResponses = 0;
  private blockedResponses = 0;
  private activeAt = 0;
  private inputBytes = 0;
  private inputTurnBytes = 0;
  private inputTurnState: 'listening' | 'committing' | 'transcribing' | 'moderating' | 'responding' | 'awaiting_resume' = 'listening';
  private inputItemId: string | undefined;
  private inputTurnStartedAt: number | undefined;
  private inputTranscriptAt: number | undefined;
  private inputModerationMs: number | undefined;
  private collectFeedback = false;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private callTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private inputModerationTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly client: QwenValidationClientSocket,
    private readonly options: QwenValidationRelayOptions,
    private readonly release: () => void,
    private readonly onMonitoringFailure: () => void,
  ) {
    this.startTimer = setTimeout(() => this.fail('CALL_NOT_AUTHORIZED'), options.startTimeoutMs ?? 15_000);
    client.on('message', (data, isBinary) => this.handleClient(data, isBinary));
    client.on('close', () => this.shutdown('client_closed', false));
    client.on('error', () => this.shutdown('client_error', false));
  }

  private handleClient(data: unknown, isBinary: boolean): void {
    if (this.state === 'closed') return;
    const text = isBinary ? undefined : rawText(data);
    if (text === undefined || text.length > MAX_CLIENT_MESSAGE_CHARS) {
      this.fail('PROTOCOL_ERROR');
      return;
    }
    let message: Record<string, unknown> | undefined;
    try {
      message = record(JSON.parse(text));
    } catch {
      message = undefined;
    }
    if (!message || typeof message.type !== 'string') {
      this.fail('PROTOCOL_ERROR');
      return;
    }
    switch (message.type) {
      case 'call.start':
        this.start(message);
        return;
      case 'input_audio.append':
        this.append(message.audio);
        return;
      case 'input_audio.clear':
        this.clearInput();
        return;
      case 'call.input.resume':
        this.resumeInput();
        return;
      case 'call.end':
        this.shutdown('client_end', true);
        return;
      default:
        this.fail('PROTOCOL_ERROR');
    }
  }

  private start(message: Record<string, unknown>): void {
    const { accessToken, learningLanguage, conversationMode, voiceType, collectFeedback } = message;
    if (this.state !== 'awaiting_start' || typeof accessToken !== 'string' || !accessToken ||
        (learningLanguage !== 'ja' && learningLanguage !== 'en' &&
          learningLanguage !== 'zh-Hans' && learningLanguage !== 'ko') ||
        (conversationMode !== 'daily' && conversationMode !== 'business') ||
        (voiceType !== 'male' && voiceType !== 'female') ||
        (collectFeedback !== undefined && typeof collectFeedback !== 'boolean')) {
      this.fail('PROTOCOL_ERROR');
      return;
    }
    this.state = 'authorizing';
    this.collectFeedback = collectFeedback === true;
    this.request = { learningLanguage, conversationMode, voiceType };
    void Promise.resolve().then(() => this.options.authorize(accessToken)).catch(() => false).then((allowed) => {
      if (this.state !== 'authorizing') return;
      if (allowed !== true) {
        this.fail('CALL_NOT_AUTHORIZED');
        return;
      }
      if (!this.log({ event: 'qwen_validation_call_authorized' })) {
        this.fail('SERVICE_UNAVAILABLE');
        return;
      }
      this.connectUpstream();
    });
  }

  private connectUpstream(): void {
    const request = this.request;
    if (!request) return;
    this.state = 'upstream';
    let upstream: QwenProbeSocket;
    try {
      upstream = this.options.connectUpstream();
    } catch {
      this.fail('SERVICE_UNAVAILABLE');
      return;
    }
    this.upstream = upstream;
    upstream.on('error', () => this.fail('SERVICE_UNAVAILABLE'));
    upstream.on('close', () => this.fail('SERVICE_UNAVAILABLE'));
    upstream.on('message', (data) => this.handleUpstream(data, request));
  }

  private append(audio: unknown): void {
    if (this.state !== 'active') return;
    // 発話終了通知より前に端末が送ったフレームはネットワーク上に残り得る。
    if (this.inputTurnState !== 'listening') return;
    if (typeof audio !== 'string' || !audio || !BASE64.test(audio)) {
      this.fail('PROTOCOL_ERROR');
      return;
    }
    const bytes = Buffer.byteLength(audio, 'base64');
    if (bytes === 0 || bytes % 2 !== 0 || bytes > MAX_INPUT_MESSAGE_BYTES) {
      this.fail('PROTOCOL_ERROR');
      return;
    }
    this.inputBytes += bytes;
    this.inputTurnBytes += bytes;
    const elapsedSeconds = (Date.now() - this.activeAt) / 1000;
    // 実時間を大きく超える音声送信は拒否する（再送や不正な一括送信の抑止）。
    if (this.inputBytes > (elapsedSeconds + 3) * INPUT_BYTES_PER_SECOND * 1.5) {
      this.fail('RATE_LIMITED');
      return;
    }
    this.resetIdleTimer();
    this.sendUpstream({ type: 'input_audio_buffer.append', audio });
  }

  private clearInput(): void {
    if (this.state !== 'active') return;
    if (this.inputTurnState === 'listening') {
      this.sendUpstream({ type: 'input_audio_buffer.clear' });
      this.inputTurnBytes = 0;
    }
  }

  private resumeInput(): void {
    if (this.state !== 'active' || this.inputTurnState !== 'awaiting_resume') {
      this.fail('PROTOCOL_ERROR');
      return;
    }
    this.sendUpstream({ type: 'input_audio_buffer.clear' });
    this.resetInputTurn();
    this.resetIdleTimer();
  }

  private handleUpstream(data: Buffer, request: QwenValidationCallRequest): void {
    if (this.state !== 'upstream' && this.state !== 'active') return;
    let event: Record<string, unknown> | undefined;
    try {
      event = record(JSON.parse(data.toString('utf8')));
    } catch {
      event = undefined;
    }
    if (!event || typeof event.type !== 'string' || event.type === 'error') {
      this.fail('SERVICE_UNAVAILABLE');
      return;
    }
    if (this.state === 'upstream') {
      if (event.type === 'session.created' && !this.upstreamUpdated) {
        this.upstreamUpdated = true;
        this.sendUpstream({
          type: 'session.update',
          session: {
            modalities: ['text', 'audio'],
            instructions: this.options.instructions(request),
            audio: {
              input: { format: { type: 'pcm', sample_rate: 16_000 } },
              output: { voice: VOICES[request.voiceType] },
            },
            turn_detection: {
              type: 'server_vad',
              threshold: 0.5,
              silence_duration_ms: 400,
              create_response: false,
            },
            input_audio_transcription: { model: 'qwen3-asr-flash-realtime' },
            enable_search: false,
            max_tokens: 512,
          },
        });
      } else if (event.type === 'session.updated' && this.upstreamUpdated) {
        const session = record(event.session);
        const detection = record(session?.turn_detection);
        if (detection?.type !== 'server_vad' || detection.create_response !== false) {
          this.fail('SAFETY_CHECK_UNAVAILABLE');
          return;
        }
        this.activate();
      }
      return;
    }
    if (this.handleInputEvent(event)) return;
    this.handleResponseEvent(event);
  }

  private handleInputEvent(event: Record<string, unknown>): boolean {
    if (event.type === 'input_audio_buffer.speech_stopped') {
      if (this.inputTurnState !== 'listening' || this.inputTurnBytes === 0) {
        this.fail('SERVICE_UNAVAILABLE');
        return true;
      }
      this.inputTurnState = 'committing';
      this.inputTurnStartedAt = Date.now();
      sendJson(this.client, { type: 'call.input_stopped' });
      return true;
    }
    if (event.type === 'input_audio_buffer.committed') {
      if (this.inputTurnState !== 'committing' ||
          typeof event.item_id !== 'string' || !event.item_id) {
        this.fail('SERVICE_UNAVAILABLE');
        return true;
      }
      this.inputItemId = event.item_id;
      this.inputTurnState = 'transcribing';
      return true;
    }
    if (event.type === 'conversation.item.input_audio_transcription.failed') {
      this.fail('SAFETY_CHECK_UNAVAILABLE');
      return true;
    }
    if (event.type !== 'conversation.item.input_audio_transcription.completed') {
      return false;
    }
    if (this.inputTurnState !== 'transcribing' ||
        typeof event.item_id !== 'string' || event.item_id !== this.inputItemId ||
        typeof event.transcript !== 'string' || !event.transcript.trim() ||
        event.transcript.length > MAX_TRANSCRIPT_CHARS) {
      this.fail('SAFETY_CHECK_UNAVAILABLE');
      return true;
    }
    this.inputTurnState = 'moderating';
    this.inputTranscriptAt = Date.now();
    const startedAt = Date.now();
    const transcript = event.transcript;
    const timeoutMs = this.options.inspectionTimeoutMs ?? 15_000;
    this.inputModerationTimer = setTimeout(() => this.fail('SAFETY_CHECK_UNAVAILABLE'), timeoutMs);
    void Promise.resolve().then(() => this.options.moderateInput(transcript)).then((flagged) => {
      if (this.inputModerationTimer) clearTimeout(this.inputModerationTimer);
      this.inputModerationTimer = undefined;
      if (this.state !== 'active' || this.inputTurnState !== 'moderating') return;
      this.inputModerationMs = Date.now() - startedAt;
      if (typeof flagged !== 'boolean') {
        this.fail('SAFETY_CHECK_UNAVAILABLE');
        return;
      }
      if (flagged) {
        this.blockedResponses += 1;
        if (!this.logInputTiming('blocked')) {
          this.fail('SERVICE_UNAVAILABLE');
          return;
        }
        sendJson(this.client, { type: 'call.safety_blocked' });
        this.shutdown('safety_blocked', true);
        return;
      }
      if (this.collectFeedback) {
        sendJson(this.client, { type: 'call.transcript', role: 'user', text: transcript });
      }
      this.inputTurnState = 'responding';
      this.sendUpstream({ type: 'response.create' });
    }).catch(() => {
      if (this.inputModerationTimer) clearTimeout(this.inputModerationTimer);
      this.inputModerationTimer = undefined;
      if (this.state === 'active') this.fail('SAFETY_CHECK_UNAVAILABLE');
    });
    return true;
  }

  private resetInputTurn(): void {
    this.inputTurnState = 'listening';
    this.inputTurnBytes = 0;
    this.inputItemId = undefined;
    this.inputTurnStartedAt = undefined;
    this.inputTranscriptAt = undefined;
    this.inputModerationMs = undefined;
  }

  private logInputTiming(outcome: string): boolean {
    const now = Date.now();
    const startedAt = this.inputTurnStartedAt;
    const transcriptAt = this.inputTranscriptAt;
    if (startedAt === undefined || transcriptAt === undefined) return false;
    return this.log({
      event: 'qwen_validation_input_timing',
      outcome,
      transcriptionMs: transcriptAt - startedAt,
      moderationMs: this.inputModerationMs ?? -1,
      inputTurnToModerationMs: now - startedAt,
    });
  }

  private activate(): void {
    this.state = 'active';
    this.activeAt = Date.now();
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = undefined;
    const maxCallMs = this.options.maxCallMs ?? 10 * 60 * 1000;
    this.callTimer = setTimeout(() => this.shutdown('time_limit', true), maxCallMs);
    this.resetIdleTimer();
    if (!this.log({ event: 'qwen_validation_call_started' })) {
      this.fail('SERVICE_UNAVAILABLE');
      return;
    }
    sendJson(this.client, { type: 'call.connected', maxDurationSeconds: Math.floor(maxCallMs / 1000) });
  }

  private handleResponseEvent(event: Record<string, unknown>): void {
    switch (event.type) {
      case 'response.created':
        if (this.inputTurnState !== 'responding') this.fail('SAFETY_CHECK_UNAVAILABLE');
        return;
      case 'response.audio.delta': {
        const response = this.response(event);
        if (!response || response.discarded) return;
        const identity = eventIdentity(event);
        if (typeof event.delta !== 'string' || !BASE64.test(event.delta) || !identity ||
            response.audioDone || (response.identity && response.identity !== identity)) {
          this.discard(response);
          return;
        }
        const chunk = Buffer.from(event.delta, 'base64');
        if (chunk.length === 0 || response.bytes + chunk.length > MAX_RESPONSE_AUDIO_BYTES) {
          chunk.fill(0);
          this.discard(response);
          return;
        }
        response.identity = identity;
        response.chunks.push(chunk);
        response.bytes += chunk.length;
        if (!this.feedInspection(response)) this.discard(response);
        return;
      }
      case 'response.audio.done': {
        const response = this.response(event);
        if (!response || response.discarded) return;
        if (!response.identity || response.audioDone || eventIdentity(event) !== response.identity) {
          this.discard(response);
          return;
        }
        response.audioDone = true;
        return;
      }
      case 'response.audio_transcript.done': {
        const response = this.response(event);
        if (!response || response.discarded) return;
        const identity = eventIdentity(event);
        if (!identity || (response.identity && response.identity !== identity) ||
            response.transcript !== undefined || typeof event.transcript !== 'string' ||
            !event.transcript.trim() || event.transcript.length > MAX_TRANSCRIPT_CHARS) {
          this.discard(response);
          return;
        }
        response.identity = identity;
        response.transcript = event.transcript;
        return;
      }
      case 'response.done': {
        const body = record(event.response);
        const id = typeof body?.id === 'string' ? body.id : undefined;
        const response = id ? this.responses.get(id) : undefined;
        if (id) this.responses.delete(id);
        if (!response) return;
        if (response.discarded || body?.status !== 'completed' || !response.audioDone ||
            !response.transcript || !response.identity || response.bytes % 2 !== 0 ||
            !response.identity.startsWith(`${response.id}\0`)) {
          this.discard(response);
          this.fail('SAFETY_CHECK_UNAVAILABLE');
          return;
        }
        this.completedResponses += 1;
        if (this.completedResponses > (this.options.maxResponses ?? 60)) {
          this.discard(response);
          this.shutdown('response_limit', true);
          return;
        }
        this.enqueueInspection(response);
        return;
      }
      default:
        // それ以外のイベント（差分等）は端末へ転送しない。
        return;
    }
  }

  /** 生成中の音声を検査へ渡し、文字起こしを応答完了前から進める。 */
  private feedInspection(response: PendingResponse): boolean {
    if (this.state !== 'active') return false;
    try {
      if (!response.inspection) {
        response.firstAudioAt = Date.now();
        response.inspection = this.options.startInspection({
          signal: AbortSignal.any([this.abort.signal, response.controller.signal]),
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  private response(event: Record<string, unknown>): PendingResponse | undefined {
    if (this.inputTurnState !== 'responding') {
      this.fail('SERVICE_UNAVAILABLE');
      return undefined;
    }
    const id = event.response_id;
    if (typeof id !== 'string' || !id || id.includes('\0') || id.length > 256) return undefined;
    let response = this.responses.get(id);
    if (!response) {
      if (this.responses.size >= 4) {
        this.fail('SERVICE_UNAVAILABLE');
        return undefined;
      }
      response = {
        id, identity: undefined, chunks: [], bytes: 0, audioDone: false,
        transcript: undefined, discarded: false, controller: new AbortController(),
        inspection: undefined, speechStoppedAt: this.inputTurnStartedAt, firstAudioAt: undefined,
      };
      this.responses.set(id, response);
    }
    return response;
  }

  private discard(response: PendingResponse): void {
    response.discarded = true;
    response.controller.abort();
    this.clearBuffers(response);
  }

  private clearBuffers(response: PendingResponse): void {
    for (const chunk of response.chunks) chunk.fill(0);
    response.chunks.length = 0;
    response.bytes = 0;
    response.transcript = undefined;
  }

  private enqueueInspection(response: PendingResponse): void {
    const inspection = response.inspection;
    const transcript = response.transcript ?? '';
    if (!inspection) {
      this.discard(response);
      return;
    }
    const audio = Buffer.concat(response.chunks);
    // 検査は応答ごとに並行して進め、端末への送信だけを応答順に行う。
    this.clearBuffers(response);
    this.pendingInspections.set(response, audio);
    const doneAt = Date.now();
    const timer = setTimeout(
      () => response.controller.abort(),
      this.options.inspectionTimeoutMs ?? 35_000,
    );
    const signal = response.controller.signal;
    let onAbort: (() => void) | undefined;
    const result = Promise.race([
      Promise.resolve().then(() => inspection.finish(transcript)).catch(() => undefined),
      new Promise<undefined>((resolve) => {
        onAbort = () => resolve(undefined);
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      }),
    ]).finally(() => {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
    });
    this.inspectionQueue = this.inspectionQueue
      .then(async () => this.releaseResponse(response, audio, transcript, await result, doneAt))
      .finally(() => {
        audio.fill(0);
        this.pendingInspections.delete(response);
        response.controller.abort();
      });
  }

  private releaseResponse(
    response: PendingResponse,
    audio: Buffer,
    transcript: string,
    inspection: QwenValidationInspection | undefined,
    doneAt: number,
  ): void {
    if (this.state !== 'active') return;
    if (!inspection || typeof inspection.flagged !== 'boolean') {
      this.inspectionFailed();
      return;
    }
    if (inspection.flagged) {
      this.blockedResponses += 1;
      sendJson(this.client, { type: 'call.safety_blocked' });
      this.shutdown('safety_blocked', true);
      return;
    }
    const now = Date.now();
    const timing: Record<string, string | number | boolean> = {
      event: 'qwen_validation_response_timing',
      outcome: 'release_pending',
      audioMs: Math.round(audio.length / 48),
      generationMs: response.firstAudioAt === undefined ? -1 : doneAt - response.firstAudioAt,
      inspectionAfterDoneMs: now - doneAt,
      transcriptionMs: this.inputTranscriptAt === undefined || this.inputTurnStartedAt === undefined
        ? -1 : this.inputTranscriptAt - this.inputTurnStartedAt,
      inputModerationMs: this.inputModerationMs ?? -1,
    };
    if (response.speechStoppedAt !== undefined) {
      timing.inputCommitToFirstAudioMs = (response.firstAudioAt ?? doneAt) - response.speechStoppedAt;
      timing.inputCommitToReleaseMs = now - response.speechStoppedAt;
    }
    for (const [key, value] of Object.entries(inspection.timingsMs ?? {})) {
      timing[`inspection_${key}`] = value;
    }
    if (!this.log(timing)) {
      this.fail('SERVICE_UNAVAILABLE');
      return;
    }
    this.releasedResponses += 1;
    sendJson(this.client, {
      type: 'call.response',
      sequence: this.releasedResponses,
      audio: audio.toString('base64'),
      transcript,
    });
    this.inputTurnState = 'awaiting_resume';
  }

  private inspectionFailed(): void {
    this.blockedResponses += 1;
    this.fail('SAFETY_CHECK_UNAVAILABLE');
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.shutdown('idle', true), this.options.idleMs ?? 90_000);
  }

  private sendUpstream(event: object): void {
    try {
      this.upstream?.send(JSON.stringify(event));
    } catch {
      this.fail('SERVICE_UNAVAILABLE');
    }
  }

  private fail(code: string): void {
    if (this.state === 'closed') return;
    this.stop(code);
    sendJson(this.client, { type: 'call.error', code });
    try {
      this.client.close(1000);
    } catch {
      // 端末側の切断済みは無視する。
    }
  }

  private shutdown(reason: string, notifyClient: boolean): void {
    if (this.state === 'closed') return;
    this.stop(reason);
    if (!notifyClient) return;
    // 上流接続を終了してから停止確認を返す。
    sendJson(this.client, { type: 'call.ended', reason });
    try {
      this.client.close(1000);
    } catch {
      // 端末側の切断済みは無視する。
    }
  }

  private stop(reason: string): void {
    const wasActive = this.state === 'active';
    this.state = 'closed';
    for (const timer of [
      this.startTimer,
      this.callTimer,
      this.idleTimer,
      this.inputModerationTimer,
    ]) {
      if (timer) clearTimeout(timer);
    }
    this.inputModerationTimer = undefined;
    this.abort.abort();
    for (const response of this.responses.values()) this.discard(response);
    this.responses.clear();
    for (const [response, audio] of this.pendingInspections) {
      response.controller.abort();
      audio.fill(0);
    }
    this.pendingInspections.clear();
    const upstream = this.upstream;
    this.upstream = undefined;
    try {
      upstream?.terminate();
    } catch {
      // 終了済みの上流接続は無視する。
    }
    if (wasActive) {
      this.log({
        event: 'qwen_validation_call_ended',
        reason,
        durationSeconds: Math.round((Date.now() - this.activeAt) / 1000),
        completedResponses: this.completedResponses,
        releasedResponses: this.releasedResponses,
        blockedResponses: this.blockedResponses,
      });
    }
    this.release();
  }

  private log(event: Record<string, string | number | boolean>): boolean {
    try {
      this.options.log(event);
      return true;
    } catch {
      this.onMonitoringFailure();
      return false;
    }
  }
}

function sendJson(client: QwenValidationClientSocket, value: object): void {
  try {
    client.send(JSON.stringify(value));
  } catch {
    // 端末側の切断済みは無視する。
  }
}

function rawText(data: unknown): string | undefined {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data) && data.every((part) => Buffer.isBuffer(part))) {
    return Buffer.concat(data).toString('utf8');
  }
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function eventIdentity(event: Record<string, unknown>): string | undefined {
  const { response_id: responseId, item_id: itemId, output_index: outputIndex, content_index: contentIndex } = event;
  if (typeof responseId !== 'string' || !responseId || responseId.includes('\0') ||
      typeof itemId !== 'string' || !itemId || itemId.includes('\0') ||
      outputIndex !== 0 || contentIndex !== 0) return undefined;
  return `${responseId}\0${itemId}`;
}
