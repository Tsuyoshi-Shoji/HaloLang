import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachQwenMockCallRelay } from '../src/integrations/qwen-mock-call-relay.js';

afterEach(() => vi.unstubAllEnvs());

describe('模擬中継の分離', () => {
  it('商用設定では中継の接続自体を拒否する', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => attachQwenMockCallRelay(createServer())).toThrow();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production');
    expect(() => attachQwenMockCallRelay(createServer())).toThrow();
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', '');
    expect(() => attachQwenMockCallRelay(createHttpServer() as never)).toThrow();
  });

  it.each([
    ['/v1/mock/qwen-call', '192.0.2.1', '127.0.0.1', undefined],
    ['/v1/mock/qwen-call', '127.0.0.1', '192.0.2.1', undefined],
    ['/v1/validation/qwen-call', '127.0.0.1', '127.0.0.1', undefined],
    ['/v1/mock/qwen-call?token=secret', '127.0.0.1', '127.0.0.1', undefined],
    ['/v1/mock/qwen-call', '127.0.0.1', '127.0.0.1', 'https://example.test'],
  ])('経路・送信元・Origin が不正ならアップグレードしない', (url, remoteAddress, localAddress, origin) => {
    vi.stubEnv('NODE_ENV', 'test');
    const server = createServer();
    attachQwenMockCallRelay(server);
    const socket = { destroy: vi.fn() };
    server.emit('upgrade', { url, headers: { origin }, socket: { remoteAddress, localAddress } } as never, socket as never, Buffer.alloc(0));
    expect(socket.destroy).toHaveBeenCalledOnce();
  });
});
