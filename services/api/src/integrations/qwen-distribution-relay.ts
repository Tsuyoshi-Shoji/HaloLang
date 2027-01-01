import { randomUUID } from 'node:crypto';
import type { Server } from 'node:https';
import { WebSocketServer, type WebSocket } from 'ws';
import { verifyDeviceToken } from '../security/device-token.js';
import { ApiError } from '../domain/api-error.js';
import type { GuardCallPermitVerifier } from './cost-guard-call-permit.js';
import type { CostGuardCalls } from './cost-guard-calls.js';
import { CallControlError, type CallConfiguration, type CallControlDependencies, type QwenCallControl } from './qwen-call-control.js';
import { createGuardedQwenCall } from './qwen-cost-guard.js';

export const qwenDistributionPath = '/v1/calls/qwen';

/** 16kHz モノラル PCM16LE。20ms ごとの実効値を使い、分割境界をまたいで判定する。
 * 合成波形に対する暫定値。実機の雑音・短い発話への適合は配布前に別途評価する。
 */
export class PcmTurnDetector {
  private samples = 0;
  private energy = 0;
  private loudFrames = 0;
  private quietFrames = 0;

  get idle() { return this.loudFrames === 0; }

  ended(chunk: Buffer): boolean {
    for (let i = 0; i < chunk.length; i += 2) {
      const value = chunk.readInt16LE(i);
      this.energy += value * value;
      if (++this.samples < 320) continue;
      const loud = this.energy >= 320 * 500 ** 2;
      this.samples = this.energy = 0;
      if (loud) {
        this.loudFrames = Math.min(this.loudFrames + 1, 5);
        this.quietFrames = 0;
      } else if (this.loudFrames < 5) {
        this.loudFrames = 0;
      } else if (++this.quietFrames >= 20) {
        this.reset();
        return true;
      }
    }
    return false;
  }

  reset(): void {
    this.samples = this.energy = this.loudFrames = this.quietFrames = 0;
  }
}

/** 他の upgrade ハンドラーがない専用HTTPSサーバーに限る。待受開始は構成側で行う。 */
export function attachDistributionListener(
  server: Server,
  maxConnections: number,
  createDependencies: () => Omit<DistributionRelayDependencies, 'send'>,
): WebSocketServer {
  if (!Number.isSafeInteger(maxConnections) || maxConnections < 1 || server.listenerCount('upgrade')) {
    throw new Error('通話専用の接続上限と待受を確認してください。');
  }
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 65_536, perMessageDeflate: false });
  server.on('upgrade', (request, socket, head) => {
    // モバイル専用。URL・サブプロトコルには認証情報を許可しない。
    if (!('encrypted' in socket) || socket.encrypted !== true || request.url !== qwenDistributionPath ||
        request.headers.origin !== undefined || request.headers['sec-websocket-protocol'] !== undefined ||
        sockets.clients.size >= maxConnections) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      try { bindDistributionSocket(client, createDependencies()); }
      catch { client.terminate(); }
    });
  });
  server.once('close', () => sockets.close());
  return sockets;
}

export type DistributionRelayDependencies = Omit<CallControlDependencies, 'reservations' | 'onApprovedTurn' | 'authenticate'> & {
  readonly calls: CostGuardCalls;
  readonly tokenSecret: string;
  readonly isBlocked: (deviceId: string) => Promise<boolean>;
  readonly verifier: GuardCallPermitVerifier;
  readonly requestedMs: number;
  // 検出器は接続ごとに独立させ、音声を外部に送らず発話終端を判定する。
  readonly detector?: { ended(chunk: Buffer): boolean; reset(): void };
  readonly send: (message: string) => void;
};

const errors = new Set([
  'CALL_NOT_AUTHORIZED', 'UNAUTHENTICATED', 'CALL_BUSY', 'CALL_CAPACITY', 'FEATURE_PAUSED',
  'USAGE_LIMITED', 'SAFETY_CHECK_UNAVAILABLE', 'SAFETY_BLOCKED', 'PROTOCOL_ERROR',
]);

/** TLS終端後の1接続専用。検証用中継・模擬トークン・固定の利用権を使用しない。 */
export class QwenDistributionRelay {
  private state: 'initial' | 'starting' | 'listening' | 'processing' | 'playback' | 'closed' = 'initial';
  private call?: QwenCallControl;
  private chunks: Buffer[] = [];
  private bytes = 0;
  private sequence = 0;

  private readonly detector;

  constructor(private readonly deps: DistributionRelayDependencies) {
    this.detector = deps.detector ?? new PcmTurnDetector();
  }

  async receive(raw: string): Promise<void> {
    if (this.state === 'closed') return;
    try {
      if (typeof raw !== 'string' || Buffer.byteLength(raw) > 65_536) throw new CallControlError('PROTOCOL_ERROR');
      let event: Record<string, unknown>;
      try { event = JSON.parse(raw); } catch { throw new CallControlError('PROTOCOL_ERROR'); }
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new CallControlError('PROTOCOL_ERROR');
      if (event.type === 'call.end') return await this.close('user');
      if (event.type === 'call.start' && this.state === 'initial') return await this.start(event);
      if (event.type === 'call.input.resume' && this.state === 'playback') {
        this.state = 'listening';
        return;
      }
      if (event.type === 'input_audio.clear' && this.state !== 'initial') {
        this.clear();
        return;
      }
      if (event.type !== 'input_audio.append' || typeof event.audio !== 'string' ||
          !event.audio.length || event.audio.length > 42_668) throw new CallControlError('PROTOCOL_ERROR');
      // 発話確定通知とすれ違った音声を次のターンに混ぜない。
      if (this.state === 'processing' || this.state === 'playback') return;
      if (this.state !== 'listening') throw new CallControlError('PROTOCOL_ERROR');
      const chunk = Buffer.from(event.audio, 'base64');
      if (!chunk.length || chunk.length % 2 || chunk.length > 32_000 || chunk.toString('base64') !== event.audio ||
          this.bytes + chunk.length > 960_000) {
        chunk.fill(0);
        throw new CallControlError('PROTOCOL_ERROR');
      }
      this.chunks.push(chunk);
      this.bytes += chunk.length;
      if (!this.detector.ended(chunk)) {
        // 長い無音で発話用バッファを使い切らない。2秒ごとに直近1秒を残す。
        if (this.detector instanceof PcmTurnDetector && this.detector.idle && this.bytes >= 64_000) {
          const tail = Buffer.concat(this.chunks, this.bytes);
          for (const previous of this.chunks) previous.fill(0);
          this.chunks = [Buffer.from(tail.subarray(-32_000))];
          tail.fill(0);
          this.bytes = 32_000;
        }
        return;
      }
      this.state = 'processing';
      this.send({ type: 'call.input_stopped' });
      const pcm = Buffer.concat(this.chunks, this.bytes);
      try {
        this.clear();
        const turn = this.call!.commitTurn(randomUUID(), pcm);
        pcm.fill(0);
        await turn;
      } finally { pcm.fill(0); }
    } catch (error) {
      await this.close(error instanceof CallControlError ? error.code : 'SERVICE_UNAVAILABLE');
    }
  }

  async disconnect(): Promise<void> {
    await this.close('disconnected');
  }

  private async start(event: Record<string, unknown>): Promise<void> {
    this.state = 'starting';
    const { accessToken, startPermit, collectFeedback, ...configuration } = event;
    delete configuration.type;
    const { callId } = configuration;
    if (typeof accessToken !== 'string' || typeof startPermit !== 'string' ||
        typeof collectFeedback !== 'boolean' || typeof callId !== 'string') throw new CallControlError('PROTOCOL_ERROR');
    const { calls, verifier, requestedMs } = this.deps;
    let initial = true;
    this.call = createGuardedQwenCall({
      ...this.deps,
      authenticate: async (token, signal) => {
        let claims;
        try { claims = verifyDeviceToken(token, this.deps.tokenSecret); }
        catch (error) {
          if (error instanceof ApiError && error.statusCode === 401) throw new CallControlError('UNAUTHENTICATED');
          throw error;
        }
        if (claims.platform !== 'android' || await this.deps.isBlocked(claims.deviceId) !== false) {
          throw new CallControlError('CALL_NOT_AUTHORIZED');
        }
        signal.throwIfAborted();
        const identity = { deviceId: claims.deviceId, platform: claims.platform, expiresAtMs: claims.expiresAt * 1000 } as const;
        if (initial) {
          try { verifier.verify({ device: identity, callId, permit: startPermit }); }
          catch { throw new CallControlError('CALL_NOT_AUTHORIZED'); }
        }
        if (!await calls.relayAllowed(identity, callId, initial)) throw new CallControlError('CALL_NOT_AUTHORIZED');
        initial = false;
        return identity;
      },
      onApprovedTurn: ({ audio, transcript, inputTranscript }) => {
        if (this.state !== 'processing') throw new CallControlError('CALL_STOPPED');
        if (collectFeedback) this.send({ type: 'call.transcript', role: 'user', text: inputTranscript });
        this.state = 'playback';
        this.send({ type: 'call.response', sequence: ++this.sequence, audio: audio.toString('base64'), transcript });
      },
      onStopped: (result) => {
        try { this.deps.onStopped?.(result); } finally { this.finish(result.reason); }
      },
    }, calls, startPermit, requestedMs);
    await this.call.start(accessToken, configuration as CallConfiguration);
    if (this.state !== 'starting') return;
    this.state = 'listening';
    this.send({ type: 'call.connected' });
  }

  private send(event: object): void {
    this.deps.send(JSON.stringify(event));
  }

  private clear(): void {
    for (const chunk of this.chunks) chunk.fill(0);
    this.chunks = [];
    this.bytes = 0;
    this.detector.reset();
  }

  private async close(reason: string): Promise<void> {
    const stopping = this.call?.stop(reason);
    if (reason === 'disconnected' || !stopping) this.finish(reason);
    await stopping;
    this.finish(reason);
  }

  private finish(reason: string): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.clear();
    if (reason === 'disconnected') return;
    if (['user', 'idle', 'time_limit'].includes(reason)) this.send({ type: 'call.ended' });
    else this.send({ type: 'call.error', code: errors.has(reason) ? reason : 'SERVICE_UNAVAILABLE' });
  }
}

// 専用TLSリスナーで経路・接続数を確認し、maxPayload=65536・圧縮なしでupgradeした接続に限る。
export function bindDistributionSocket(socket: WebSocket, deps: Omit<DistributionRelayDependencies, 'send'>): void {
  const timer = setTimeout(() => socket.terminate(), 30_000);
  const relay = new QwenDistributionRelay({
    ...deps,
    send(message) {
      if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 2 * 1024 * 1024) {
        socket.terminate();
        throw new Error('通話接続を利用できません。');
      }
      const { type } = JSON.parse(message) as { type: string };
      clearTimeout(timer);
      socket.send(message);
      if (type === 'call.ended' || type === 'call.error') socket.close(1000);
    },
  });
  const disconnect = () => {
    clearTimeout(timer);
    void relay.disconnect().catch(() => socket.terminate());
  };
  socket.once('close', disconnect);
  socket.once('error', () => { disconnect(); socket.terminate(); });
  socket.on('message', (data, binary) => {
    if (binary) {
      disconnect();
      socket.close(1008);
      return;
    }
    void relay.receive(data.toString()).catch(() => { disconnect(); socket.terminate(); });
  });
}
