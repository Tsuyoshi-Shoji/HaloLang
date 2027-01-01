import WebSocket, { type RawData } from 'ws';

export type SidebandEndReason = 'moderation' | 'monitoring' | 'limit' | 'ended';
export interface SidebandResult {
  readonly reason: SidebandEndReason;
  readonly stopAccepted: boolean;
}

export interface SidebandSession {
  readonly finished: Promise<SidebandResult>;
  stop(): void;
}

export class RealtimeSideband {
  constructor(
    private readonly apiKey: string,
    private readonly moderate: (texts: readonly string[]) => Promise<boolean>,
    private readonly hangup: (callId: string) => Promise<void>,
    private readonly connect: (url: string, apiKey: string) => WebSocket =
      () => { throw new Error('ZDR確認が未受入です。'); },
  ) {}

  async open(callId: string, durationMs: number): Promise<SidebandSession> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(callId) ||
        !Number.isInteger(durationMs) || durationMs <= 0 || durationMs > 14 * 60_000) {
      throw new Error('通話監視の設定が不正です。');
    }

    const url = new URL('wss://api.openai.com/v1/realtime');
    url.searchParams.set('call_id', callId);
    let socket: WebSocket;
    try {
      socket = this.connect(url.toString(), this.apiKey);
    } catch {
      try {
        await this.hangup(callId);
      } catch {
        throw new Error('通話監視に接続できず、通話停止の受付も確認できません。');
      }
      throw new Error('通話監視に接続できません。');
    }
    let active = true;
    let settled = false;
    let awaitingPong = false;
    let pending = 0;
    let queue = Promise.resolve();
    let resolveFinished: (result: SidebandResult) => void = () => {};
    const finished = new Promise<SidebandResult>((resolve) => {
      resolveFinished = resolve;
    });
    const timer = setTimeout(() => { void finish('limit'); }, durationMs);
    const heartbeat = setInterval(() => {
      if (!active || socket.readyState !== WebSocket.OPEN) return;
      if (awaitingPong) {
        void finish('monitoring');
      } else {
        awaitingPong = true;
        try {
          socket.ping();
        } catch {
          void finish('monitoring');
        }
      }
    }, 5_000);

    const finish = async (reason: SidebandEndReason): Promise<void> => {
      if (settled) return;
      settled = true;
      active = false;
      clearTimeout(timer);
      clearInterval(heartbeat);
      if (reason === 'moderation' && socket.readyState === WebSocket.OPEN) {
        await new Promise<void>((resolve) => {
          const sendTimeout = setTimeout(resolve, 1_000);
          try {
            socket.send(JSON.stringify({ type: 'response.cancel' }), () => {
              clearTimeout(sendTimeout);
              resolve();
            });
          } catch {
            clearTimeout(sendTimeout);
            resolve();
          }
        });
      }
      socket.terminate();
      try {
        await this.hangup(callId);
        resolveFinished({ reason, stopAccepted: true });
      } catch {
        resolveFinished({ reason, stopAccepted: false });
      }
    };

    socket.on('pong', () => { awaitingPong = false; });
    socket.on('message', (message: RawData, isBinary: boolean) => {
      if (!active) return;
      let event: unknown;
      try {
        if (isBinary) throw new Error('Binary event');
        event = JSON.parse(message.toString());
      } catch {
        void finish('monitoring');
        return;
      }
      if (typeof event !== 'object' || event === null || !('type' in event) ||
          typeof event.type !== 'string') {
        void finish('monitoring');
        return;
      }
      if (event.type === 'error' ||
          event.type === 'conversation.item.input_audio_transcription.failed' ||
          event.type === 'session.updated' ||
          event.type === 'response.output_text.done') {
        void finish('monitoring');
        return;
      }
      if (event.type === 'conversation.item.added') {
        if (!('item' in event) || typeof event.item !== 'object' ||
            event.item === null || !('role' in event.item)) {
          void finish('monitoring');
          return;
        }
        const item = event.item;
        if (item.role === 'system' || (item.role === 'user' &&
            (!('content' in item) || !Array.isArray(item.content) ||
              item.content.some((content: unknown) =>
                typeof content !== 'object' || content === null ||
                !('type' in content) || content.type !== 'input_audio')))) {
          void finish('monitoring');
          return;
        }
      }
      if (event.type !== 'conversation.item.input_audio_transcription.completed' &&
          event.type !== 'response.output_audio_transcript.done') return;
      if (!('transcript' in event) || typeof event.transcript !== 'string' ||
          event.transcript.trim().length === 0 || event.transcript.length > 4_000 ||
          pending >= 20) {
        void finish('monitoring');
        return;
      }
      const transcript = event.transcript;
      pending++;
      queue = queue.then(async () => {
        if (active && await this.moderate([transcript]) && active) {
          await finish('moderation');
        }
      }).catch(() => finish('monitoring')).finally(() => { pending--; });
    });
    socket.on('error', () => { void finish('monitoring'); });
    socket.on('close', () => { if (active) void finish('monitoring'); });

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
        socket.once('close', () => reject(new Error('通話監視に接続できません。')));
      });
      if (!active) throw new Error('通話監視に接続できません。');
      return { finished, stop: () => { void finish('ended'); } };
    } catch {
      await finish('monitoring');
      const result = await finished;
      if (!result.stopAccepted) {
        throw new Error('通話監視に接続できず、通話停止の受付も確認できません。');
      }
      throw new Error('通話監視に接続できません。');
    }
  }
}
