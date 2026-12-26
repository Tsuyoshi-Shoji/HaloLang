import { createHmac, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDeviceApi } from '../src/handlers/device-api.js';
import {
  DEVICE_TOKEN_TTL_SECONDS,
  issueDeviceToken,
  verifyDeviceToken,
} from '../src/security/device-token.js';
import { TEST_DEVICE_TOKEN_SECRET as secret, testDeviceAuth } from './support/device-auth.js';

const now = 1_900_000_000;
const deviceId = randomUUID();

function forge(claims: Record<string, unknown>): string {
  const input = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({
      iss: 'halolang-api', aud: 'halolang-app', sub: deviceId, plt: 'ios',
      iat: now, exp: now + 60, ...claims,
    })).toString('base64url'),
  ].join('.');
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

describe('端末アクセストークン', () => {
  it('発行したトークンを検証すると端末 ID・端末種別・期限を返す', () => {
    const issued = issueDeviceToken(secret, deviceId, 'android', now);
    expect(issued.expiresAt).toBe(now + DEVICE_TOKEN_TTL_SECONDS);
    expect(verifyDeviceToken(issued.accessToken, secret, now + 1)).toEqual({
      deviceId, platform: 'android', expiresAt: now + DEVICE_TOKEN_TTL_SECONDS,
    });
  });

  it('改ざん・別の鍵・期限切れ・形式不正のトークンを 401 で拒否する', () => {
    const { accessToken } = issueDeviceToken(secret, deviceId, 'ios', now);
    const [header, payload, signature] = accessToken.split('.') as [string, string, string];
    const tampered = `${header}.${Buffer.from(JSON.stringify({
      ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')), sub: randomUUID(),
    })).toString('base64url')}.${signature}`;
    const flipped = `${header}.${payload}.${signature.slice(0, 10)}${signature[10] === 'A' ? 'B' : 'A'}${signature.slice(11)}`;
    for (const [token, otherSecret, at] of [
      [tampered, secret, now],
      [flipped, secret, now],
      [accessToken, `${secret}-other`, now],
      [accessToken, secret, now + DEVICE_TOKEN_TTL_SECONDS],
      [`${accessToken}.extra`, secret, now],
      ['not-a-token', secret, now],
      [forge({ sub: 'not-a-uuid' }), secret, now],
      [forge({ sub: deviceId.toUpperCase() }), secret, now],
      [forge({ aud: 'other-app' }), secret, now],
      [forge({ plt: 'web' }), secret, now],
      [forge({ iat: now - 10, exp: now + DEVICE_TOKEN_TTL_SECONDS }), secret, now],
    ] as const) {
      expect(() => verifyDeviceToken(token, otherSecret, at)).toThrow(expect.objectContaining({ statusCode: 401 }));
    }
    expect(verifyDeviceToken(forge({}), secret, now).deviceId).toBe(deviceId);
  });

  it('短すぎる署名鍵と UUID v4 以外の端末 ID では発行しない', () => {
    expect(() => issueDeviceToken('short', deviceId, 'ios', now)).toThrow(expect.objectContaining({ statusCode: 503 }));
    expect(() => issueDeviceToken(secret, 'device-1', 'ios', now)).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  it('認証境界は署名済み端末種別を返し、不正トークンを拒否する', () => {
    const api = createDeviceApi(testDeviceAuth(), async () => {});
    const { accessToken, expiresAt } = issueDeviceToken(secret, deviceId, 'android');
    expect(api.authenticateDevice(`Bearer ${accessToken}`)).toEqual({
      deviceId, platform: 'android', expiresAt,
    });
    expect(api.authenticateDevice(undefined)).toBeUndefined();
    expect(() => api.authenticateDevice('Bearer invalid'))
      .toThrow(expect.objectContaining({ statusCode: 401 }));
  });
});
