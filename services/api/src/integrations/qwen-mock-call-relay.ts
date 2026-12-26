import type { IncomingMessage } from 'node:http';
import { Server } from 'node:https';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { QwenMockCallSession } from './qwen-mock-call.js';

const mockPath = '/v1/mock/qwen-call';
const localAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** 外部 AI・購入権・利用枠には接続しないローカル検証専用の中継。 */
export function attachQwenMockCallRelay(server: Server): void {
  if (!(server instanceof Server) ||
      (process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'development') ||
      process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.CHAT_ENV === 'production') {
    throw new Error('模擬通話はローカル検証専用です。');
  }
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  let active = false;
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const { remoteAddress: remote, localAddress: local } = request.socket;
    if (request.url !== mockPath || request.headers.origin ||
        !remote || !localAddresses.has(remote) || !local || !localAddresses.has(local)) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      if (active) {
        client.close(1008);
        return;
      }
      active = true;
      const startTimer = setTimeout(() => {
        session.disconnect();
        client.terminate();
      }, 15_000);
      const session = new QwenMockCallSession({
        authorize: async (token) => token === 'mock-token',
        validateScenario: async () => false,
        transcribe: async () => '模擬入力',
        moderate: async () => false,
        generate: async () => ({
          audio: Buffer.alloc(4_800), transcript: '模擬応答', matchesAudio: true,
        }),
        send(event) {
          if (client.readyState !== WebSocket.OPEN) throw new Error('接続が終了しました。');
          if (event.type === 'call.connected') clearTimeout(startTimer);
          client.send(JSON.stringify(event));
          if (event.type === 'call.error' || event.type === 'call.ended') client.close(1000);
        },
      });
      const timer = setTimeout(() => {
        session.disconnect();
        client.terminate();
      }, 31 * 60_000);
      client.on('message', (data, binary) => {
        if (binary) {
          session.disconnect();
          client.close(1008);
          return;
        }
        void session.receive(data.toString()).catch(() => {
          session.disconnect();
          client.close(1011);
        });
      });
      client.once('close', () => {
        clearTimeout(startTimer);
        clearTimeout(timer);
        session.disconnect();
        active = false;
      });
      client.once('error', () => {
        session.disconnect();
        client.terminate();
      });
    });
  });
}
