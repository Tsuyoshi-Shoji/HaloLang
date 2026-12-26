import { randomUUID } from 'node:crypto';

export type CallIdentity = Readonly<{
  deviceId: string;
  platform: 'ios' | 'android';
  expiresAtMs: number;
}>;

export type CallConfiguration = Readonly<{
  callId: string;
  idempotencyKey: string;
  learningLanguage: 'ja' | 'en' | 'zh-Hans' | 'ko';
  conversationMode: 'daily' | 'business';
  voiceType: 'male' | 'female';
  scenario?: Readonly<{ occupation: string; sceneId: string }>;
}>;

export type CallReservation = Readonly<{
  reservationId: string;
  revision: string;
  fence: number;
  permitUntilMs: number;
  leaseUntilMs: number;
}>;

export type CallConnectionEvidence = Readonly<{
  connectedAtMs: number;
  connectedAtMonotonicMs: number;
}>;

export type CallUpstreamStop = { readonly kind: 'unknown' } |
  { readonly kind: 'neverConnected'; readonly checkedAtMs: number } |
  {
    readonly kind: 'disconnected';
    readonly connection: CallConnectionEvidence;
    readonly disconnectedAtMs: number;
    readonly disconnectedAtMonotonicMs: number;
  };

export type CallClosureProof =
  { readonly kind: 'neverConnected'; readonly checkedAtMs: number } |
  { readonly kind: 'disconnected'; readonly connectedAtMs: number; readonly disconnectedAtMs: number;
    readonly measuredElapsedMs: number };

export type ReservationOperation = Readonly<{
  reservation: CallReservation;
  ownerId: string;
  operationId: string;
}>;

export interface CallControlDependencies {
  readonly authenticate: (token: string, signal: AbortSignal) => Promise<CallIdentity>;
  readonly entitlement: (identity: CallIdentity, signal: AbortSignal) => Promise<{
    readonly plan: 'free' | 'standard' | 'premium';
    readonly entitled: boolean;
    readonly expiresAtMs: number | null;
  }>;
  readonly callEnabled: (signal: AbortSignal) => Promise<boolean>;
  readonly occupationEnabled: (signal: AbortSignal) => Promise<boolean>;
  readonly validateScenario: (scenario: NonNullable<CallConfiguration['scenario']>, signal: AbortSignal) => Promise<boolean>;
  readonly reservations: {
    // ownerId を含め永続的に排他し、既存予約の再送は acquired=false で返す。
    reserve(input: {
      readonly identity: CallIdentity;
      readonly configuration: CallConfiguration;
      readonly ownerId: string;
    }, signal: AbortSignal): Promise<{ readonly acquired: boolean; readonly reservation: CallReservation }>;
    markConnecting(input: ReservationOperation, signal: AbortSignal): Promise<CallReservation>;
    confirmStarted(input: ReservationOperation & { readonly connectedAtMs: number }, signal: AbortSignal): Promise<CallReservation>;
    extend(input: ReservationOperation & { readonly additionalMs: number }, signal: AbortSignal): Promise<CallReservation>;
    requestStop(input: ReservationOperation, signal: AbortSignal): Promise<CallReservation>;
    settle(input: ReservationOperation & { readonly proof: CallClosureProof }, signal: AbortSignal):
      Promise<'settled' | 'pending' | 'unknown'>;
  };
  readonly upstream: {
    // stop は進行中 connect を含む全ての上流開始の停止を証明できなければ unknown を返す。
    connect(configuration: CallConfiguration, signal: AbortSignal): Promise<CallConnectionEvidence>;
    transcribe(audio: Buffer, signal: AbortSignal): Promise<string>;
    generate(text: string, signal: AbortSignal): Promise<{
      readonly audio: Buffer;
      readonly transcript: string;
      readonly matchesAudio: boolean;
    }>;
    stop(signal: AbortSignal): Promise<CallUpstreamStop>;
  };
  readonly safety: {
    check(text: string, direction: 'input' | 'output', signal: AbortSignal): Promise<'allow' | 'block'>;
  };
  // 同期的にシリアライズする。戻った後、音声バッファは消去される。
  readonly onApprovedTurn: (result: CallTurnResult) => undefined;
  readonly operationTimeoutMs?: number;
  readonly onStopped?: (result: CallStopResult) => void;
}

export type CallStopResult = Readonly<{
  reason: string;
  // 模擬アダプターの接続・停止証跡に基づく結果であり、実上流の保証ではない。
  stopConfirmed: boolean;
  settlement: 'settled' | 'pending' | 'unknown' | 'not_reserved';
}>;

export type CallTurnResult = Readonly<{
  inputTranscript: string;
  transcript: string;
  audio: Buffer;
}>;

export class CallControlError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type State = 'new' | 'starting' | 'active' | 'stopping' | 'stopped';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const code = /^[a-z][a-z0-9_]{1,47}$/;
const stopMarginMs = 5_000;

/**
 * 非公開の結合前コア。排他・冪等性と停止証明は各アダプターの永続的な保証が必要。
 * 本クラス自体はルート・実事業者・購入権・利用枠を提供しない。
 */
export class QwenCallControl {
  private state: State = 'new';
  private readonly controller = new AbortController();
  private readonly ownerId = randomUUID();
  private readonly wallAtCreationMs = Date.now();
  private readonly monotonicAtCreationMs = performance.now();
  private identity: CallIdentity | undefined;
  private token: string | undefined;
  private configuration: CallConfiguration | undefined;
  private reservation: CallReservation | undefined;
  private reservationUncertain = false;
  private upstreamAttempted = false;
  private connection: CallConnectionEvidence | undefined;
  private startPromise: Promise<void> | undefined;
  private startKey: string | undefined;
  private stopPromise: Promise<CallStopResult> | undefined;
  private guardTimer: ReturnType<typeof setTimeout> | undefined;
  private deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private activeUntilMs = 0;
  private hardUntilMs = 0;
  private guardUntilMs = 0;
  private upstreamStartedAtMs = 0;
  private upstreamAttemptWallMs = 0;
  private upstreamAttemptMonotonicMs = 0;
  private turnBusy = false;
  private readonly turnIds = new Set<string>();
  private activeInput: Buffer | undefined;
  private activeOutput: Buffer | undefined;

  constructor(private readonly deps?: CallControlDependencies) {}

  start(token: string, configuration: CallConfiguration): Promise<void> {
    if (!this.configured()) return Promise.reject(new CallControlError('SERVICE_UNAVAILABLE'));
    if (!this.validStart(token, configuration)) return Promise.reject(new CallControlError('PROTOCOL_ERROR'));
    const snapshot: CallConfiguration = Object.freeze({
      callId: configuration.callId,
      idempotencyKey: configuration.idempotencyKey,
      learningLanguage: configuration.learningLanguage,
      conversationMode: configuration.conversationMode,
      voiceType: configuration.voiceType,
      ...(configuration.scenario ? { scenario: Object.freeze({ ...configuration.scenario }) } : {}),
    });
    const key = JSON.stringify([token, snapshot]);
    if (this.startPromise) {
      return (this.state === 'starting' || this.state === 'active') && this.startKey === key
        ? this.startPromise : Promise.reject(new CallControlError('CONFLICT'));
    }
    if (this.state !== 'new') return Promise.reject(new CallControlError('CONFLICT'));
    this.state = 'starting';
    this.token = token;
    this.configuration = snapshot;
    this.startKey = key;
    this.startPromise = this.startOnce();
    return this.startPromise;
  }

  stop(reason = 'user'): Promise<CallStopResult> {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = Promise.resolve().then(() => this.stopOnce(reason));
    this.state = 'stopping';
    this.activeInput?.fill(0);
    this.activeOutput?.fill(0);
    this.controller.abort();
    this.clearTimers();
    return this.stopPromise;
  }

  async commitTurn(turnId: string, pcm: Buffer): Promise<void> {
    if (this.state !== 'active') throw new CallControlError('CALL_NOT_ACTIVE');
    if (!uuid.test(turnId) || !Buffer.isBuffer(pcm) || pcm.length === 0 ||
        pcm.length > 960_000 || pcm.length % 2 !== 0) {
      await this.stop('protocol');
      throw new CallControlError('PROTOCOL_ERROR');
    }
    if (this.turnBusy || this.turnIds.has(turnId) || this.turnIds.size >= 4096) {
      throw new CallControlError('CONFLICT');
    }
    this.turnBusy = true;
    this.turnIds.add(turnId);
    this.resetIdle();
    const input = Buffer.from(pcm);
    this.activeInput = input;
    let output: Buffer | undefined;
    try {
      await this.checkGuards();
      const transcript = await this.deadline((signal) => this.deps!.upstream.transcribe(input, signal));
      input.fill(0);
      this.activeInput = undefined;
      this.requireText(transcript);
      if (await this.deadline((signal) => this.deps!.safety.check(transcript, 'input', signal)) !== 'allow') {
        throw new CallControlError('SAFETY_BLOCKED');
      }
      await this.checkGuards();
      let accepting = true;
      const generated = await this.deadline((signal) => {
        const generation = this.deps!.upstream.generate(transcript, signal);
        void generation.then((result) => {
          if ((!accepting || signal.aborted) && Buffer.isBuffer(result.audio)) result.audio.fill(0);
        }, () => {});
        return generation;
      }).finally(() => { accepting = false; });
      if (!Buffer.isBuffer(generated.audio)) throw new CallControlError('SAFETY_CHECK_UNAVAILABLE');
      output = generated.audio;
      this.activeOutput = output;
      if (!output.length || output.length % 2 !== 0 || output.length > 1_440_000 ||
          generated.matchesAudio !== true) throw new CallControlError('SAFETY_CHECK_UNAVAILABLE');
      const outputTranscript = generated.transcript;
      this.requireText(outputTranscript);
      const ownedOutput = Buffer.from(output);
      output.fill(0);
      output = ownedOutput;
      this.activeOutput = output;
      if (await this.deadline((signal) => this.deps!.safety.check(outputTranscript, 'output', signal)) !== 'allow') {
        throw new CallControlError('SAFETY_BLOCKED');
      }
      await this.checkGuards();
      this.requireActive();
      const response = { inputTranscript: transcript, transcript: outputTranscript, audio: output };
      if (Buffer.byteLength(JSON.stringify({
        type: 'call.response', audio: response.audio.toString('base64'), transcript: response.transcript,
      }), 'utf8') > 2 * 1024 * 1024) {
        throw new CallControlError('PROTOCOL_ERROR');
      }
      this.requireActive();
      if (this.deps!.onApprovedTurn(response) !== undefined) throw new CallControlError('SERVICE_UNAVAILABLE');
    } catch (error) {
      const failure = error instanceof CallControlError ? error.code : 'SAFETY_CHECK_UNAVAILABLE';
      await this.stop(failure);
      throw new CallControlError(failure);
    } finally {
      input.fill(0);
      output?.fill(0);
      this.activeInput = undefined;
      this.activeOutput = undefined;
      this.turnBusy = false;
    }
  }

  private async startOnce(): Promise<void> {
    try {
      await this.checkGuards();
      const identity = this.identity!;
      const configuration = this.configuration!;
      if (configuration.scenario) {
        const valid = await this.deadline((signal) => this.deps!.validateScenario(configuration.scenario!, signal));
        if (valid !== true) {
          throw new CallControlError(valid === false ? 'PROTOCOL_ERROR' : 'SERVICE_UNAVAILABLE');
        }
      }
      this.reservationUncertain = true;
      const reserved = await this.deadline((signal) => this.deps!.reservations.reserve({
        identity, configuration, ownerId: this.ownerId,
      }, signal));
      this.requireStarting();
      if (reserved.acquired !== true) {
        throw new CallControlError(reserved.acquired === false ? 'CONFLICT' : 'SERVICE_UNAVAILABLE');
      }
      this.reservation = this.validReservation(reserved.reservation);
      this.reservationUncertain = false;
      await this.mutateReservation('markConnecting');
      await this.checkGuards();
      this.requireStarting();
      this.upstreamAttempted = true;
      this.upstreamStartedAtMs = this.now();
      this.upstreamAttemptWallMs = Date.now();
      this.upstreamAttemptMonotonicMs = performance.now();
      this.connection = this.validConnection(await this.deadline((signal) => this.deps!.upstream.connect(configuration, signal)));
      await this.checkGuards();
      await this.mutateReservation('confirmStarted');
      await this.checkGuards();
      this.requireStarting();
      const now = this.now();
      const monthEnd = Date.UTC(
        new Date(now + 9 * 3_600_000).getUTCFullYear(),
        new Date(now + 9 * 3_600_000).getUTCMonth() + 1,
        1,
      ) - 9 * 3_600_000;
      this.hardUntilMs = Math.min(this.upstreamStartedAtMs + 30 * 60_000, monthEnd);
      this.updateActiveDeadline();
      if (this.activeUntilMs <= now) throw new CallControlError('USAGE_LIMITED');
      this.state = 'active';
      this.scheduleDeadline();
      this.resetIdle();
      this.scheduleGuard();
    } catch (error) {
      const failure = error instanceof CallControlError ? error : new CallControlError('SERVICE_UNAVAILABLE');
      await this.stop(failure.code);
      throw failure;
    }
  }

  private async checkGuards(): Promise<void> {
    if (this.controller.signal.aborted) throw new CallControlError('CALL_STOPPED');
    const token = this.token!;
    const identity = await this.deadline((signal) => this.deps!.authenticate(token, signal));
    if (!identity || typeof identity.deviceId !== 'string' || !identity.deviceId ||
        !['ios', 'android'].includes(identity.platform) || !Number.isSafeInteger(identity.expiresAtMs) ||
        identity.expiresAtMs <= this.now() + stopMarginMs ||
        (this.identity && (this.identity.deviceId !== identity.deviceId || this.identity.platform !== identity.platform))) {
      throw new CallControlError('CALL_NOT_AUTHORIZED');
    }
    this.identity = Object.freeze({ ...identity });
    const entitlement = await this.deadline((signal) => this.deps!.entitlement(this.identity!, signal));
    if (!entitlement || entitlement.plan !== 'premium' || entitlement.entitled !== true ||
        (entitlement.expiresAtMs !== null && (!Number.isSafeInteger(entitlement.expiresAtMs) ||
          entitlement.expiresAtMs <= this.now() + stopMarginMs))) throw new CallControlError('CALL_NOT_AUTHORIZED');
    if (await this.deadline((signal) => this.deps!.callEnabled(signal)) !== true) {
      throw new CallControlError('FEATURE_PAUSED');
    }
    if (this.configuration?.scenario &&
        await this.deadline((signal) => this.deps!.occupationEnabled(signal)) !== true) {
      throw new CallControlError('FEATURE_PAUSED');
    }
    this.guardUntilMs = Math.min(identity.expiresAtMs, entitlement.expiresAtMs ?? Number.MAX_SAFE_INTEGER);
    if (this.state === 'active') this.requireActive();
  }

  private async mutateReservation(method: 'markConnecting' | 'confirmStarted'): Promise<void> {
    this.requireStarting();
    this.reservationUncertain = true;
    const operation = { reservation: this.reservation!, ownerId: this.ownerId, operationId: randomUUID() };
    const reservation = await this.deadline((signal) => method === 'confirmStarted'
      ? this.deps!.reservations.confirmStarted({ ...operation, connectedAtMs: this.connection!.connectedAtMs }, signal)
      : this.deps!.reservations.markConnecting(operation, signal));
    this.requireStarting();
    this.reservation = this.validTransition(this.reservation!, reservation);
    this.reservationUncertain = false;
  }

  private async renewReservation(): Promise<void> {
    this.requireActive();
    if (this.reservationUncertain || !this.reservation) throw new CallControlError('SERVICE_UNAVAILABLE');
    const previous = this.reservation;
    this.reservationUncertain = true;
    const updated = await this.deadline((signal) => this.deps!.reservations.extend({
      reservation: previous, ownerId: this.ownerId, operationId: randomUUID(), additionalMs: 0,
    }, signal));
    this.requireActive();
    this.reservation = this.validTransition(previous, updated);
    this.reservationUncertain = false;
    this.updateActiveDeadline();
    this.requireActive();
  }

  private async stopOnce(reason: string): Promise<CallStopResult> {
    const stoppingUpstream = this.upstreamAttempted
      ? this.cleanupDeadline((signal) => this.deps!.upstream.stop(signal))
        .then((result) => this.closureProof(result), () => undefined)
      : Promise.resolve(undefined);
    let settlement: CallStopResult['settlement'] = this.reservationUncertain ? 'unknown' : 'not_reserved';
    const reservation = this.reservation;
    try {
      if (reservation && !this.reservationUncertain) {
        this.reservationUncertain = true;
        this.reservation = this.validTransition(reservation, await this.cleanupDeadline((signal) =>
          this.deps!.reservations.requestStop({ reservation, ownerId: this.ownerId, operationId: randomUUID() }, signal)), false);
        this.reservationUncertain = false;
        settlement = 'unknown';
      }
    } catch {
      settlement = 'unknown';
    }
    const proof = await stoppingUpstream;
    const stopConfirmed = reservation !== undefined && !this.reservationUncertain &&
      this.connection !== undefined && proof?.kind === 'disconnected';
    if (this.reservation && stopConfirmed && proof) {
      try {
        this.reservationUncertain = true;
        const result = await this.cleanupDeadline((signal) => this.deps!.reservations.settle({
          reservation: this.reservation!, ownerId: this.ownerId, operationId: randomUUID(), proof,
        }, signal));
        settlement = result === 'settled' || result === 'pending' ? result : 'unknown';
      } catch {
        settlement = 'unknown';
      }
    }
    this.state = 'stopped';
    this.token = undefined;
    this.startKey = undefined;
    const result = { reason, stopConfirmed, settlement } as const;
    try { this.deps?.onStopped?.(result); } catch { /* 通知失敗は停止結果を変更しない。 */ }
    return result;
  }

  private configured(): boolean {
    const d = this.deps;
    const timeout = d?.operationTimeoutMs ?? 5_000;
    return !!d && Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 5_000 &&
      typeof d.authenticate === 'function' && typeof d.entitlement === 'function' &&
      typeof d.callEnabled === 'function' && typeof d.occupationEnabled === 'function' &&
      typeof d.validateScenario === 'function' &&
      typeof d.reservations?.reserve === 'function' && typeof d.reservations.markConnecting === 'function' &&
      typeof d.reservations.confirmStarted === 'function' && typeof d.reservations.requestStop === 'function' &&
      typeof d.reservations.extend === 'function' && typeof d.reservations.settle === 'function' &&
      typeof d.upstream?.connect === 'function' &&
      typeof d.upstream.transcribe === 'function' && typeof d.upstream.generate === 'function' &&
      typeof d.upstream.stop === 'function' && typeof d.safety?.check === 'function' &&
      typeof d.onApprovedTurn === 'function';
  }

  private validStart(token: string, c: CallConfiguration): boolean {
    return typeof token === 'string' && token.length > 0 && token.length <= 8192 &&
      !!c && typeof c === 'object' && !Array.isArray(c) &&
      Object.keys(c).every((key) => ['callId', 'idempotencyKey', 'learningLanguage',
        'conversationMode', 'voiceType', 'scenario'].includes(key)) &&
      typeof c.callId === 'string' && uuid.test(c.callId) &&
      typeof c.idempotencyKey === 'string' && uuid.test(c.idempotencyKey) &&
      ['ja', 'en', 'zh-Hans', 'ko'].includes(c.learningLanguage) &&
      ['daily', 'business'].includes(c.conversationMode) && ['male', 'female'].includes(c.voiceType) &&
      (!c.scenario || (typeof c.scenario === 'object' && !Array.isArray(c.scenario) &&
        Object.keys(c.scenario).length === 2 && c.conversationMode === 'business' &&
        typeof c.scenario.occupation === 'string' && code.test(c.scenario.occupation) &&
        typeof c.scenario.sceneId === 'string' && code.test(c.scenario.sceneId)));
  }

  private validReservation(r: CallReservation, requireTime = true): CallReservation {
    if (!r || typeof r.reservationId !== 'string' || !r.reservationId ||
        typeof r.revision !== 'string' || !r.revision || !Number.isSafeInteger(r.fence) || r.fence < 1 ||
        !Number.isSafeInteger(r.permitUntilMs) || !Number.isSafeInteger(r.leaseUntilMs) ||
        (requireTime && Math.min(r.permitUntilMs, r.leaseUntilMs) <= this.now() + stopMarginMs)) {
      throw new CallControlError('SERVICE_UNAVAILABLE');
    }
    return Object.freeze({ ...r });
  }

  private validTransition(previous: CallReservation, next: CallReservation, requireTime = true): CallReservation {
    const valid = this.validReservation(next, requireTime);
    if (valid.reservationId !== previous.reservationId || valid.fence !== previous.fence ||
        valid.revision === previous.revision) throw new CallControlError('SERVICE_UNAVAILABLE');
    return valid;
  }

  private validConnection(value: CallConnectionEvidence): CallConnectionEvidence {
    if (!value || !Number.isSafeInteger(value.connectedAtMs) || value.connectedAtMs < this.upstreamAttemptWallMs ||
        value.connectedAtMs > Date.now() || !Number.isFinite(value.connectedAtMonotonicMs) ||
        value.connectedAtMonotonicMs < this.upstreamAttemptMonotonicMs ||
        value.connectedAtMonotonicMs > performance.now()) {
      throw new CallControlError('SERVICE_UNAVAILABLE');
    }
    return Object.freeze({ ...value });
  }

  private closureProof(value: CallUpstreamStop): CallClosureProof | undefined {
    if (!value || value.kind === 'unknown') return undefined;
    if (value.kind === 'neverConnected') return undefined;
    if (value.kind !== 'disconnected') return undefined;
    try {
      const connection = this.validConnection(value.connection);
      if (this.connection && (this.connection.connectedAtMs !== connection.connectedAtMs ||
          this.connection.connectedAtMonotonicMs !== connection.connectedAtMonotonicMs)) return undefined;
      if (!Number.isSafeInteger(value.disconnectedAtMs) || value.disconnectedAtMs < connection.connectedAtMs ||
          value.disconnectedAtMs > Date.now() || !Number.isFinite(value.disconnectedAtMonotonicMs) ||
          value.disconnectedAtMonotonicMs < connection.connectedAtMonotonicMs ||
          value.disconnectedAtMonotonicMs > performance.now()) return undefined;
      const elapsed = Math.ceil(value.disconnectedAtMonotonicMs - connection.connectedAtMonotonicMs);
      if (!Number.isSafeInteger(elapsed)) return undefined;
      return { kind: 'disconnected', connectedAtMs: connection.connectedAtMs,
        disconnectedAtMs: value.disconnectedAtMs, measuredElapsedMs: elapsed };
    } catch {
      return undefined;
    }
  }

  private requireText(text: string): void {
    if (typeof text !== 'string' || !text.trim() || text.length > 4_000) {
      throw new CallControlError('SAFETY_CHECK_UNAVAILABLE');
    }
  }

  private requireStarting(): void {
    if (this.state !== 'starting' || this.controller.signal.aborted) throw new CallControlError('CALL_STOPPED');
  }

  private requireActive(): void {
    if (this.state !== 'active' || this.controller.signal.aborted ||
        this.now() >= this.activeUntilMs || this.now() >= this.guardUntilMs) {
      throw new CallControlError('CALL_STOPPED');
    }
  }

  private scheduleGuard(): void {
    this.guardTimer = setTimeout(() => {
      void this.checkGuards().then(() => this.renewReservation()).then(() => {
        if (this.state === 'active') {
          this.scheduleDeadline();
          this.scheduleGuard();
        }
      }, () => { void this.stop('guard'); });
    }, 3_000);
  }

  private updateActiveDeadline(): void {
    const reservation = this.reservation!;
    this.activeUntilMs = Math.min(this.hardUntilMs, reservation.permitUntilMs, reservation.leaseUntilMs) - stopMarginMs;
  }

  private scheduleDeadline(): void {
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    const until = Math.min(this.activeUntilMs, this.guardUntilMs - stopMarginMs);
    this.deadlineTimer = setTimeout(() => { void this.stop('time_limit'); }, Math.max(0, until - this.now()));
  }

  private resetIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { void this.stop('idle'); }, 180_000);
  }

  private clearTimers(): void {
    if (this.guardTimer) clearTimeout(this.guardTimer);
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
  }

  private now(): number {
    return Math.max(Date.now(), this.wallAtCreationMs + Math.max(0, performance.now() - this.monotonicAtCreationMs));
  }

  private deadline<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return this.race(operation, this.controller.signal);
  }

  private cleanupDeadline<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return this.race(operation);
  }

  private async race<T>(operation: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
    const child = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(() => {
          if (child.signal.aborted) throw new CallControlError('CALL_STOPPED');
          return operation(child.signal);
        }),
        new Promise<never>((_, reject) => {
          onAbort = () => { child.abort(); reject(new CallControlError('SERVICE_UNAVAILABLE')); };
          timer = setTimeout(onAbort, this.deps?.operationTimeoutMs ?? 5_000);
          parent?.addEventListener('abort', onAbort, { once: true });
          if (parent?.aborted) onAbort();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) parent?.removeEventListener('abort', onAbort);
    }
  }
}
