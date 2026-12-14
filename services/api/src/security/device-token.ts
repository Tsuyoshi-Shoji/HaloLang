import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { errors } from '../domain/api-error.js';

const ISSUER = 'halolang-api';
const AUDIENCE = 'halolang-app';
export const DEVICE_TOKEN_TTL_SECONDS = 15 * 60;

export type DevicePlatform = 'ios' | 'android' | 'local';

export interface DeviceTokenClaims {
  readonly deviceId: string;
  readonly platform: DevicePlatform;
  readonly expiresAt: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function sign(input: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(input).digest();
}

function assertSecret(secret: string): void {
  if (Buffer.byteLength(secret, 'utf8') < 32) throw errors.unavailable();
}

/** 匿名端末 ID に対する短期アクセストークン（HS256 JWT）を発行する。 */
export function issueDeviceToken(
  secret: string,
  deviceId: string,
  platform: DevicePlatform,
  nowSeconds = Math.floor(Date.now() / 1_000),
): { readonly accessToken: string; readonly expiresAt: number } {
  assertSecret(secret);
  if (!isDeviceId(deviceId)) throw errors.validation();
  const claims = {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: deviceId,
    plt: platform,
    iat: nowSeconds,
    exp: nowSeconds + DEVICE_TOKEN_TTL_SECONDS,
    jti: randomBytes(16).toString('base64url'),
  };
  const input = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return {
    accessToken: `${input}.${sign(input, secret).toString('base64url')}`,
    expiresAt: claims.exp,
  };
}

/** 署名・発行者・対象・期限・形式を検証する。失敗はすべて 401 にそろえる。 */
export function verifyDeviceToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1_000),
): DeviceTokenClaims {
  assertSecret(secret);
  const [header, payload, signature, ...rest] = token.split('.');
  if (!header || !payload || !signature || rest.length > 0) throw errors.unauthenticated();
  const expected = sign(`${header}.${payload}`, secret);
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw errors.unauthenticated();
  }
  let parsedHeader: unknown;
  let claims: unknown;
  try {
    parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw errors.unauthenticated();
  }
  if (
    typeof parsedHeader !== 'object' || parsedHeader === null ||
    !('alg' in parsedHeader) || parsedHeader.alg !== 'HS256' ||
    typeof claims !== 'object' || claims === null ||
    !('iss' in claims) || claims.iss !== ISSUER ||
    !('aud' in claims) || claims.aud !== AUDIENCE ||
    !('sub' in claims) || !isDeviceId(claims.sub) ||
    !('plt' in claims) || (claims.plt !== 'ios' && claims.plt !== 'android' && claims.plt !== 'local') ||
    !('iat' in claims) || typeof claims.iat !== 'number' ||
    !('exp' in claims) || typeof claims.exp !== 'number' ||
    claims.exp <= nowSeconds ||
    claims.iat > nowSeconds + 60 ||
    claims.exp - claims.iat > DEVICE_TOKEN_TTL_SECONDS
  ) {
    throw errors.unauthenticated();
  }
  return { deviceId: claims.sub, platform: claims.plt, expiresAt: claims.exp };
}
