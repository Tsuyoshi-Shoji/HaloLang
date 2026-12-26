import { randomBytes } from 'node:crypto';
import { ApiError, errors } from '../domain/api-error.js';
import {
  AttestationError,
  type DeviceAttestationVerifier,
} from '../security/device-attestation.js';
import {
  isDeviceId,
  issueDeviceToken,
  verifyDeviceToken,
  type DevicePlatform,
  type DeviceTokenClaims,
} from '../security/device-token.js';
import { CHALLENGE_TTL_SECONDS, type DeviceRepository } from '../repositories/device-repository.js';

export interface DeviceAuthDependencies {
  readonly repository: DeviceRepository;
  readonly verifiers: readonly DeviceAttestationVerifier[];
  readonly tokenSecret: string;
}

export interface DeviceApiRequest {
  readonly method: string;
  readonly path: string;
  readonly body: string;
  readonly authorization?: string;
  /** レート制限キーに使う、送信元 IP の HMAC。 */
  readonly networkKey: string;
}

type Limit = (key: string, max: number, seconds: number) => Promise<void>;

function payload(body: string): Record<string, unknown> {
  if (Buffer.byteLength(body, 'utf8') > 32_768) throw errors.tooLarge();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw errors.validation();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw errors.validation();
  return parsed as Record<string, unknown>;
}

const optionalString = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw errors.validation();
  return value;
};

export function createDeviceApi(dependencies: DeviceAuthDependencies, consumeLimit: Limit) {
  if (Buffer.byteLength(dependencies.tokenSecret, 'utf8') < 32) {
    throw new Error('DEVICE_TOKEN_SECRET is too short.');
  }
  const verifiers = new Map(dependencies.verifiers.map((verifier) => [verifier.platform, verifier]));

  async function issueChallenge(request: DeviceApiRequest) {
    await consumeLimit(`device-challenge:${request.networkKey}`, 30, 60);
    const challenge = randomBytes(32).toString('base64url');
    const expiresAt = Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SECONDS;
    await dependencies.repository.saveChallenge(challenge, expiresAt);
    return { statusCode: 200, body: { challenge, expiresAt } };
  }

  async function issueToken(request: DeviceApiRequest) {
    await consumeLimit(`device-token:${request.networkKey}`, 30, 60);
    const body = payload(request.body);
    const allowed = new Set(['deviceId', 'challenge', 'platform', 'keyId', 'attestation', 'assertion', 'integrityToken']);
    if (Object.keys(body).some((key) => !allowed.has(key))) throw errors.validation();
    const { deviceId, challenge, platform } = body;
    if (!isDeviceId(deviceId) || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
        (platform !== 'ios' && platform !== 'android' && platform !== 'local')) {
      throw errors.validation();
    }
    const verifier = verifiers.get(platform as DevicePlatform);
    if (!verifier) throw errors.attestationFailed();
    await consumeLimit(`device-token-device:${deviceId}`, 10, 60);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!await dependencies.repository.consumeChallenge(challenge, nowSeconds)) throw errors.attestationFailed();
    try {
      const keyId = optionalString(body.keyId);
      const attestation = optionalString(body.attestation);
      const assertion = optionalString(body.assertion);
      const integrityToken = optionalString(body.integrityToken);
      await verifier.verify({
        deviceId,
        challenge,
        platform: verifier.platform,
        ...(keyId === undefined ? {} : { keyId }),
        ...(attestation === undefined ? {} : { attestation }),
        ...(assertion === undefined ? {} : { assertion }),
        ...(integrityToken === undefined ? {} : { integrityToken }),
      });
    } catch (error) {
      if (error instanceof AttestationError) {
        throw error.reason === 'keyRequired' ? errors.attestationRequired() : errors.attestationFailed();
      }
      if (error instanceof ApiError) throw error;
      throw errors.unavailable();
    }
    await dependencies.repository.touchDevice(deviceId, verifier.platform, nowSeconds);
    const issued = issueDeviceToken(dependencies.tokenSecret, deviceId, verifier.platform, nowSeconds);
    return { statusCode: 200, body: issued };
  }

  function authenticateDevice(authorization: string | undefined): DeviceTokenClaims | undefined {
    if (authorization === undefined) return undefined;
    const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(authorization);
    if (!match?.[1]) throw errors.unauthenticated();
    return verifyDeviceToken(match[1], dependencies.tokenSecret);
  }

  return {
    /** 端末認証用ルートなら処理結果を返し、それ以外は undefined。 */
    async handle(request: DeviceApiRequest): Promise<{ statusCode: number; body: unknown } | undefined> {
      if (request.method !== 'POST') return undefined;
      if (request.path === '/v1/device/challenges') return issueChallenge(request);
      if (request.path === '/v1/device/tokens') return issueToken(request);
      return undefined;
    },
    /** 検証済み端末 ID・プラットフォーム・有効期限を返す。無効なら 401。 */
    authenticateDevice,
    /** Authorization ヘッダーがあれば検証し、匿名端末 ID を返す。無効なら 401。 */
    authenticate(authorization: string | undefined): string | undefined {
      return authenticateDevice(authorization)?.deviceId;
    },
  };
}
