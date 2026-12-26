import { createServer, request, type Server } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { SignInOutput } from 'amazon-cognito-identity-js';
import { afterEach, expect, it, vi } from 'vitest';
import { SalesAdminAuth } from '../src/sales-admin-auth.js';
import { createLocalSalesAdmin, validSalesAdminSettings } from '../src/sales-admin-local.js';

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
  server = undefined;
});

it('管理 API と Cognito の接続先を固定した形式に制限する', () => {
  const api = 'https://abc123.execute-api.ap-northeast-1.amazonaws.com/api';
  const pool = 'ap-northeast-1_Example123';
  expect(validSalesAdminSettings(api, pool, 'abc123')).toBe(true);
  expect(validSalesAdminSettings(`${api}/other`, pool, 'abc123')).toBe(false);
  expect(validSalesAdminSettings('https://abc123.execute-api.ap-northeast-1.amazonaws.com.evil.example/api', pool, 'abc123')).toBe(false);
  expect(validSalesAdminSettings(api, 'us-east-1_Example', 'abc123')).toBe(false);
});

it('同一オリジンと認証ヘッダーを要求し、許可された管理 API のみに転送する', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"state":"off"}', { status: 200 }));
  const context: { handler?: ReturnType<typeof createLocalSalesAdmin> } = {};
  server = createServer((request, response) => {
    if (!context.handler) throw new Error('Handler is not initialized');
    void context.handler(request, response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  context.handler = createLocalSalesAdmin({
    origin, apiUrl: 'https://abc123.execute-api.ap-northeast-1.amazonaws.com/api',
    userPoolId: 'ap-northeast-1_Example', clientId: 'client',
  }, 'page', 'script', send);
  const url = `${origin}/proxy/v1/admin/sales`;
  const headers = { origin, authorization: 'Bearer a.b.c', 'x-halo-admin': '1' };
  expect((await fetch(url, { headers })).status).toBe(200);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toBe('https://abc123.execute-api.ap-northeast-1.amazonaws.com/api/v1/admin/sales');
  expect((await fetch(url, { headers: { ...headers, origin: 'https://evil.example' } })).status).toBe(403);
  expect((await fetch(url, { headers: { origin, 'x-halo-admin': '1' } })).status).toBe(403);
  expect((await fetch(`${origin}/proxy/v1/admin/other`, { headers })).status).toBe(403);
  const invalidHost = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(url, { headers: { ...headers, host: 'evil.example' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
  expect(invalidHost).toBe(403);
  expect(send).toHaveBeenCalledOnce();
});

it('TOTP を通過しないログインは管理 API に使えず、登録直後も再ログインを要求する', async () => {
  const done: SignInOutput = { isSignedIn: true, nextStep: { signInStep: 'DONE' } };
  const client = {
    signIn: vi.fn().mockResolvedValueOnce(done).mockResolvedValueOnce({
      isSignedIn: false, nextStep: { signInStep: 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP',
        totpSetupDetails: { sharedSecret: 'example', getSetupUri: () => new URL('otpauth://totp/test') } },
    }).mockResolvedValueOnce({
      isSignedIn: false, nextStep: { signInStep: 'CONFIRM_SIGN_IN_WITH_TOTP_CODE' },
    }),
    confirmSignIn: vi.fn().mockResolvedValue(done),
    signOut: vi.fn().mockResolvedValue(undefined),
    fetchAuthSession: vi.fn().mockResolvedValue({ tokens: { idToken: { toString: () => 'a.b.c' } } }),
  };
  const auth = new SalesAdminAuth(client);
  expect(await auth.signIn('admin', 'password')).toEqual({ kind: 'restart' });
  await expect(auth.token()).rejects.toThrow();
  expect(await auth.signIn('admin', 'password')).toEqual({ kind: 'setup', secret: 'example' });
  expect(await auth.confirm('123456')).toEqual({ kind: 'restart' });
  await expect(auth.token()).rejects.toThrow();
  expect(await auth.signIn('admin', 'password')).toEqual({ kind: 'totp' });
  expect(await auth.confirm('123456')).toEqual({ kind: 'ready' });
  expect(await auth.token()).toBe('a.b.c');
  await auth.signOut();
  await expect(auth.token()).rejects.toThrow();
});
