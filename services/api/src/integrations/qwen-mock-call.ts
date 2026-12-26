import { randomUUID } from 'node:crypto';

const maxInputMessageBytes = 32_000;
const maxInputTurnBytes = 960_000;
const maxOutputBytes = 1_440_000;
const maxClientJsonBytes = 64 * 1024;
const maxServerJsonBytes = 2 * 1024 * 1024;
const maxTranscriptLength = 4_000;
const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface QwenMockCallDependencies {
  readonly authorize: (token: string) => Promise<boolean>;
  readonly validateScenario?: (occupation: string, sceneId: string) => Promise<boolean>;
  readonly transcribe: (audio: Buffer, signal: AbortSignal) => Promise<string>;
  readonly moderate: (text: string, signal: AbortSignal) => Promise<boolean>;
  readonly generate: (transcript: string, signal: AbortSignal) => Promise<{
    readonly audio: Buffer;
    readonly transcript: string;
    readonly matchesAudio: boolean;
  }>;
  readonly send: (event: Readonly<Record<string, unknown>>) => void;
  readonly timeoutMs?: number;
  readonly maxCallMs?: number;
  readonly idleMs?: number;
}

type State = 'start' | 'authorizing' | 'listening' | 'processing' | 'playback' | 'closed';

/**
 * 予約・署名検証・認証・利用枠・事業者の実装ではない模擬専用の状態機械。
 * startPermit は固定の模擬文字列だけを受け付け、予約操作は行わない。
 * ルーティングや商用 DI から接続しない。
 */
export class QwenMockCallSession {
  private state: State = 'start';
  private readonly controller = new AbortController();
  private readonly chunks: Buffer[] = [];
  private inputBytes = 0;
  private output: Buffer | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private sequence = 0;
  private activeInput: Buffer | undefined;

  constructor(private readonly deps: QwenMockCallDependencies) {}

  async receive(raw: string): Promise<void> {
    if (this.state === 'closed') return;
    if (Buffer.byteLength(raw, 'utf8') > maxClientJsonBytes) return this.fail('PROTOCOL_ERROR');
    let event: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      event = parsed as Record<string, unknown>;
    } catch {
      return this.fail('PROTOCOL_ERROR');
    }
    if (event.type === 'call.end') return this.stop('user', true);
    if (event.type === 'call.start') return this.start(event);
    if (event.type === 'input_audio.append') return this.append(event.audio);
    if (event.type === 'input_audio.clear') {
      if (this.state !== 'listening') return this.fail('PROTOCOL_ERROR');
      this.clearInput();
      return;
    }
    if (event.type === 'input_audio.commit') return this.commit();
    if (event.type === 'call.input.resume') {
      if (this.state !== 'playback') return this.fail('PROTOCOL_ERROR');
      this.state = 'listening';
      this.resetIdle();
      return;
    }
    this.fail('PROTOCOL_ERROR');
  }

  disconnect(): void {
    this.stop('disconnected', false);
  }

  private async start(event: Record<string, unknown>): Promise<void> {
    const allowedKeys = new Set([
      'type', 'accessToken', 'callId', 'idempotencyKey', 'learningLanguage',
      'conversationMode', 'voiceType', 'scenario', 'startPermit',
    ]);
    const scenario = event.scenario;
    const scenarioRecord = scenario && typeof scenario === 'object' && !Array.isArray(scenario)
      ? scenario as Record<string, unknown> : undefined;
    const scenarioCode = /^[a-z][a-z0-9_]{1,47}$/;
    if (this.state !== 'start' || typeof event.accessToken !== 'string' || !event.accessToken ||
        Object.keys(event).some((key) => !allowedKeys.has(key)) ||
        typeof event.callId !== 'string' || !uuid.test(event.callId) ||
        typeof event.idempotencyKey !== 'string' || !uuid.test(event.idempotencyKey) ||
        (event.startPermit !== undefined && (typeof event.startPermit !== 'string' ||
          !event.startPermit || event.startPermit.length > 4096)) ||
        !['ja', 'en', 'zh-Hans', 'ko'].includes(String(event.learningLanguage)) ||
        !['daily', 'business'].includes(String(event.conversationMode)) ||
        !['male', 'female'].includes(String(event.voiceType)) ||
        (scenario !== undefined && (
          event.conversationMode !== 'business' || !scenarioRecord ||
          Object.keys(scenarioRecord).length !== 2 ||
          typeof scenarioRecord.occupation !== 'string' || !scenarioCode.test(scenarioRecord.occupation) ||
          typeof scenarioRecord.sceneId !== 'string' || !scenarioCode.test(scenarioRecord.sceneId)))) {
      return this.fail('PROTOCOL_ERROR');
    }
    this.state = 'authorizing';
    try {
      const allowed = await this.withDeadline(() => this.deps.authorize(event.accessToken as string));
      if (this.state !== 'authorizing') return;
      if (allowed !== true) return this.fail('CALL_NOT_AUTHORIZED');
      if (scenarioRecord) {
        const validateScenario = this.deps.validateScenario;
        if (!validateScenario) return this.fail('SERVICE_UNAVAILABLE');
        const valid = await this.withDeadline(() => validateScenario(
          scenarioRecord.occupation as string, scenarioRecord.sceneId as string,
        ));
        if (this.state !== 'authorizing') return;
        if (valid !== true) return this.fail('PROTOCOL_ERROR');
      }
      if (event.startPermit !== undefined && event.startPermit !== 'mock-signed-permit') {
        return this.fail('CALL_NOT_AUTHORIZED');
      }
      this.state = 'listening';
      this.timer = setTimeout(() => this.stop('time_limit', true), this.deps.maxCallMs ?? 30 * 60_000);
      this.resetIdle();
      this.send({ type: 'call.connected', callId: event.callId, mockSessionId: randomUUID() });
    } catch {
      this.fail('SERVICE_UNAVAILABLE');
    }
  }

  private append(value: unknown): void {
    if (this.state !== 'listening' || typeof value !== 'string' || !value ||
        value.length > Math.ceil(maxInputMessageBytes / 3) * 4 || !base64.test(value)) {
      return this.fail('PROTOCOL_ERROR');
    }
    const bytes = Buffer.from(value, 'base64');
    if (!bytes.length || bytes.length % 2 !== 0 || bytes.length > maxInputMessageBytes ||
        this.inputBytes + bytes.length > maxInputTurnBytes) {
      bytes.fill(0);
      return this.fail('PROTOCOL_ERROR');
    }
    this.chunks.push(bytes);
    this.inputBytes += bytes.length;
  }

  private async commit(): Promise<void> {
    if (this.state !== 'listening' || this.inputBytes === 0) return this.fail('PROTOCOL_ERROR');
    this.state = 'processing';
    this.resetIdle();
    const audio = Buffer.concat(this.chunks);
    this.activeInput = audio;
    this.clearInput();
    this.send({ type: 'call.input_stopped' });
    if (!this.isProcessing()) return;
    try {
      const input = await this.withDeadline(() => this.deps.transcribe(audio, this.controller.signal));
      audio.fill(0);
      this.activeInput = undefined;
      if (!this.isProcessing()) return;
      if (!this.validTranscript(input)) throw new Error();
      const inputBlocked = await this.withDeadline(() => this.deps.moderate(input, this.controller.signal));
      if (!this.isProcessing()) return;
      if (typeof inputBlocked !== 'boolean') throw new Error();
      if (inputBlocked) return this.block();
      this.send({ type: 'call.transcript', role: 'user', text: input });
      if (!this.isProcessing()) return;
      const generated = this.deps.generate(input, this.controller.signal);
      void generated.then((result) => {
        if (!this.isProcessing() && Buffer.isBuffer(result?.audio)) result.audio.fill(0);
      }, () => {});
      const response = await this.withDeadline(() => generated);
      if (!this.isProcessing()) {
        response.audio.fill(0);
        return;
      }
      if (!Buffer.isBuffer(response.audio)) throw new Error();
      this.output = response.audio;
      if (response.audio.length === 0 ||
          response.audio.length % 2 !== 0 || response.audio.length > maxOutputBytes ||
          response.matchesAudio !== true || !this.validTranscript(response.transcript)) throw new Error();
      const transcript = response.transcript;
      const output = Buffer.from(response.audio);
      response.audio.fill(0);
      this.output = output;
      const blocked = await this.withDeadline(() => this.deps.moderate(transcript, this.controller.signal));
      if (!this.isProcessing()) return;
      if (typeof blocked !== 'boolean') throw new Error();
      if (blocked) return this.block();
      const message = {
        type: 'call.response', sequence: ++this.sequence,
        audio: output.toString('base64'), transcript,
      };
      if (Buffer.byteLength(JSON.stringify(message), 'utf8') > maxServerJsonBytes) throw new Error();
      this.state = 'playback';
      this.send(message);
      this.clearOutput();
    } catch {
      if (this.isProcessing()) this.fail('SAFETY_CHECK_UNAVAILABLE');
    } finally {
      audio.fill(0);
      if (this.activeInput === audio) this.activeInput = undefined;
    }
  }

  private isProcessing(): boolean {
    return this.state === 'processing';
  }

  private validTranscript(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maxTranscriptLength;
  }

  private async withDeadline<T>(operation: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(() => {
          if (this.controller.signal.aborted) throw new Error('aborted');
          return operation();
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), this.deps.timeoutMs ?? 15_000);
          onAbort = () => reject(new Error('aborted'));
          this.controller.signal.addEventListener('abort', onAbort, { once: true });
          if (this.controller.signal.aborted) onAbort();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) this.controller.signal.removeEventListener('abort', onAbort);
    }
  }

  private resetIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop('idle', true), this.deps.idleMs ?? 180_000);
  }

  private block(): void {
    this.send({ type: 'call.safety_blocked' });
    this.stop('safety', true);
  }

  private fail(code: string): void {
    if (this.state === 'closed') return;
    this.send({ type: 'call.error', code });
    this.stop('failure', false);
  }

  private send(event: Readonly<Record<string, unknown>>): void {
    try {
      this.deps.send(event);
    } catch {
      this.stop('disconnected', false);
    }
  }

  private stop(reason: string, notify: boolean): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    if (this.timer) clearTimeout(this.timer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.clearInput();
    this.activeInput?.fill(0);
    this.activeInput = undefined;
    this.clearOutput();
    this.controller.abort();
    if (notify) this.send({ type: 'call.ended', reason, stopConfirmed: false, settlement: 'unknown' });
  }

  private clearInput(): void {
    for (const chunk of this.chunks) chunk.fill(0);
    this.chunks.length = 0;
    this.inputBytes = 0;
  }

  private clearOutput(): void {
    this.output?.fill(0);
    this.output = undefined;
  }
}
