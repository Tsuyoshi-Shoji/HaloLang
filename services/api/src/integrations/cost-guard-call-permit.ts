import { KeyObject, randomUUID, sign, verify } from 'node:crypto';
import { guardInteger, guardUnavailable, type GuardDevice } from '../domain/cost-guard.js';

const permitType = 'halolang-call-start';
const permitLifetimeMs = 300_000;
const keyIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
const callIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const encodingPattern = /^[A-Za-z0-9_-]+$/;

export type GuardCallPermitVerificationKey = {
  readonly keyId: string;
  readonly publicKey: KeyObject;
  readonly retiredAtMs?: number;
};

function validKey(key: unknown, type: 'private' | 'public'): key is KeyObject {
  return key instanceof KeyObject && key.type === type && key.asymmetricKeyType === 'ed25519';
}

function validDevice(device: GuardDevice): void {
  if (!device || typeof device.deviceId !== 'string' || !device.deviceId || device.deviceId.length > 200 ||
      !['ios', 'android'].includes(device.platform)) throw guardUnavailable();
}

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decode(segment: string): unknown {
  if (!encodingPattern.test(segment)) throw guardUnavailable();
  const bytes = Buffer.from(segment, 'base64url');
  if (bytes.toString('base64url') !== segment) throw guardUnavailable();
  return JSON.parse(bytes.toString('utf8')) as unknown;
}

function exactObject(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

export class GuardCallPermitIssuer {
  constructor(
    private readonly keyId: string,
    private readonly privateKey: KeyObject,
    private readonly clock: () => number = Date.now,
  ) {
    if (typeof keyId !== 'string' || !keyIdPattern.test(keyId) || !validKey(privateKey, 'private') ||
        typeof clock !== 'function') throw guardUnavailable();
  }

  issue(device: GuardDevice): { callId: string; permit: string; expiresAtMs: number } {
    try {
      validDevice(device);
      const issuedAtMs = guardInteger(this.clock());
      const expiresAtMs = guardInteger(issuedAtMs + permitLifetimeMs);
      const callId = randomUUID();
      const header = encode({ typ: permitType, alg: 'EdDSA', kid: this.keyId });
      const payload = encode({
        deviceId: device.deviceId, platform: device.platform, callId, issuedAtMs, expiresAtMs,
      });
      const content = `${header}.${payload}`;
      const signature = sign(null, Buffer.from(content, 'ascii'), this.privateKey).toString('base64url');
      return { callId, permit: `${content}.${signature}`, expiresAtMs };
    } catch {
      throw guardUnavailable();
    }
  }
}

export class GuardCallPermitVerifier {
  private readonly keys: ReadonlyMap<string, GuardCallPermitVerificationKey>;

  constructor(keys: readonly GuardCallPermitVerificationKey[], private readonly clock: () => number = Date.now) {
    if (!Array.isArray(keys) || keys.length === 0 || typeof clock !== 'function') throw guardUnavailable();
    const trusted = new Map<string, GuardCallPermitVerificationKey>();
    for (const key of keys) {
      if (!key || typeof key.keyId !== 'string' || !keyIdPattern.test(key.keyId) ||
          !validKey(key.publicKey, 'public') || trusted.has(key.keyId)) throw guardUnavailable();
      if (key.retiredAtMs !== undefined) {
        guardInteger(key.retiredAtMs);
        guardInteger(key.retiredAtMs + permitLifetimeMs);
      }
      trusted.set(key.keyId, { ...key });
    }
    if ([...trusted.values()].filter((key) => key.retiredAtMs === undefined).length !== 1) {
      throw guardUnavailable();
    }
    this.keys = trusted;
  }

  verify(input: { device: GuardDevice; callId: string; permit: string }): number {
    try {
      validDevice(input.device);
      if (typeof input.callId !== 'string' || !callIdPattern.test(input.callId) ||
          typeof input.permit !== 'string' || input.permit.length > 4096) throw guardUnavailable();
      const parts = input.permit.split('.');
      if (parts.length !== 3 || parts.some((part) => !encodingPattern.test(part))) throw guardUnavailable();
      const [encodedHeader, encodedPayload, encodedSignature] = parts;
      const header = decode(encodedHeader);
      if (!exactObject(header, ['typ', 'alg', 'kid']) || header.typ !== permitType || header.alg !== 'EdDSA' ||
          typeof header.kid !== 'string' || !keyIdPattern.test(header.kid) ||
          encodedHeader !== encode({ typ: header.typ, alg: header.alg, kid: header.kid })) throw guardUnavailable();
      const key = this.keys.get(header.kid);
      if (!key) throw guardUnavailable();
      const signature = Buffer.from(encodedSignature, 'base64url');
      if (signature.length !== 64 || signature.toString('base64url') !== encodedSignature ||
          !verify(null, Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii'), key.publicKey, signature)) {
        throw guardUnavailable();
      }
      const payload = decode(encodedPayload);
      if (!exactObject(payload, ['deviceId', 'platform', 'callId', 'issuedAtMs', 'expiresAtMs']) ||
          payload.deviceId !== input.device.deviceId || payload.platform !== input.device.platform ||
          payload.callId !== input.callId || typeof payload.issuedAtMs !== 'number' ||
          typeof payload.expiresAtMs !== 'number') throw guardUnavailable();
      const issuedAtMs = guardInteger(payload.issuedAtMs);
      const expiresAtMs = guardInteger(payload.expiresAtMs);
      const now = guardInteger(this.clock());
      if (expiresAtMs !== guardInteger(issuedAtMs + permitLifetimeMs) || issuedAtMs > now || now >= expiresAtMs ||
          (key.retiredAtMs !== undefined &&
            (now < key.retiredAtMs || issuedAtMs >= key.retiredAtMs ||
              now >= key.retiredAtMs + permitLifetimeMs)) ||
          encodedPayload !== encode({
            deviceId: payload.deviceId, platform: payload.platform, callId: payload.callId, issuedAtMs, expiresAtMs,
          })) throw guardUnavailable();
      return expiresAtMs;
    } catch {
      throw guardUnavailable();
    }
  }
}
