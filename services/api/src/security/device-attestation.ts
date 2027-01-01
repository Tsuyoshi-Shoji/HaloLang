import { createHash, createPublicKey, createSign, createVerify, X509Certificate } from 'node:crypto';
import { cborField, decodeCbor } from './cbor.js';
import type { DevicePlatform } from './device-token.js';

/** Apple App Attestation Root CA（公開証明書。https://www.apple.com/certificateauthority/private/） */
const APPLE_APP_ATTEST_ROOT_CA = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;

// 1.2.840.113635.100.8.2（App Attest の nonce 拡張）
const APP_ATTEST_NONCE_OID = Buffer.from('06092a864886f763640802', 'hex');

const sha256 = (...parts: Buffer[]): Buffer => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/** アプリと共通の clientData。`<challenge>.<deviceId>` の SHA-256。 */
export function clientDataHash(challenge: string, deviceId: string): Buffer {
  return sha256(Buffer.from(`${challenge}.${deviceId}`, 'utf8'));
}

export class AttestationError extends Error {
  constructor(readonly reason: 'invalid' | 'keyRequired') {
    super(reason === 'invalid' ? 'Attestation is invalid.' : 'Attestation key is required.');
    this.name = 'AttestationError';
  }
}

const invalid = (): never => {
  throw new AttestationError('invalid');
};

export interface AppAttestKey {
  readonly keyId: string;
  readonly publicKeyPem: string;
  readonly counter: number;
}

export interface AppAttestKeyStore {
  loadKey(deviceId: string): Promise<AppAttestKey | undefined>;
  saveKey(deviceId: string, key: AppAttestKey): Promise<void>;
  /** 直前の値と一致する場合だけカウンタを進める（リプレイ対策）。 */
  advanceCounter(deviceId: string, keyId: string, previous: number, next: number): Promise<boolean>;
}

export interface AttestationInput {
  readonly deviceId: string;
  readonly challenge: string;
  readonly platform: DevicePlatform;
  readonly keyId?: string;
  readonly attestation?: string;
  readonly assertion?: string;
  readonly integrityToken?: string;
}

export interface DeviceAttestationVerifier {
  readonly platform: DevicePlatform;
  verify(input: AttestationInput): Promise<void>;
}

function base64(value: string | undefined, maxBytes: number): Buffer {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxBytes * 2) invalid();
  const decoded = Buffer.from(value as string, 'base64');
  if (decoded.length === 0 || decoded.length > maxBytes) invalid();
  return decoded;
}

/** DER の TLV を1つ読む。 */
function readTlv(input: Buffer, offset: number): { tag: number; start: number; end: number } {
  if (offset + 2 > input.length) invalid();
  const tag = input.readUInt8(offset);
  let length = input.readUInt8(offset + 1);
  let start = offset + 2;
  if (length & 0x80) {
    const bytes = length & 0x7f;
    if (bytes < 1 || bytes > 3 || start + bytes > input.length) invalid();
    length = 0;
    for (let index = 0; index < bytes; index++) length = (length << 8) | input.readUInt8(start + index);
    start += bytes;
  }
  if (start + length > input.length) invalid();
  return { tag, start, end: start + length };
}

/** 証明書 DER から App Attest の nonce 拡張値（32 byte）を取り出す。 */
function extractNonce(certificateDer: Buffer): Buffer {
  const oidAt = certificateDer.indexOf(APP_ATTEST_NONCE_OID);
  if (oidAt < 0) invalid();
  let cursor = oidAt + APP_ATTEST_NONCE_OID.length;
  let next = readTlv(certificateDer, cursor);
  if (next.tag === 0x01) { cursor = next.end; next = readTlv(certificateDer, cursor); }
  if (next.tag !== 0x04) invalid();
  const sequence = readTlv(certificateDer, next.start);
  if (sequence.tag !== 0x30) invalid();
  const tagged = readTlv(certificateDer, sequence.start);
  if (tagged.tag !== 0xa1) invalid();
  const octets = readTlv(certificateDer, tagged.start);
  if (octets.tag !== 0x04 || octets.end - octets.start !== 32) invalid();
  return certificateDer.subarray(octets.start, octets.end);
}

function uncompressedPoint(certificate: X509Certificate): Buffer {
  const jwk = certificate.publicKey.export({ format: 'jwk' });
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) invalid();
  return Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x as string, 'base64url'), Buffer.from(jwk.y as string, 'base64url')]);
}

export interface AppleAppAttestOptions {
  /** `<TeamID>.<BundleID>` */
  readonly appId: string;
  /** production は本番用 AAGUID、development は開発用 AAGUID だけを受け付ける。 */
  readonly environment: 'production' | 'development';
  readonly keys: AppAttestKeyStore;
  readonly now?: () => Date;
}

export class AppleAppAttestVerifier implements DeviceAttestationVerifier {
  readonly platform = 'ios' as const;
  private readonly root = new X509Certificate(APPLE_APP_ATTEST_ROOT_CA);
  private readonly rpIdHash: Buffer;
  private readonly aaguid: Buffer;

  constructor(private readonly options: AppleAppAttestOptions) {
    if (!/^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(options.appId)) {
      throw new Error('App Attest の App ID が不正です。');
    }
    this.rpIdHash = sha256(Buffer.from(options.appId, 'utf8'));
    this.aaguid = options.environment === 'production'
      ? Buffer.concat([Buffer.from('appattest', 'utf8'), Buffer.alloc(7)])
      : Buffer.from('appattestdevelop', 'utf8');
  }

  async verify(input: AttestationInput): Promise<void> {
    const keyId = base64(input.keyId, 64);
    if (keyId.length !== 32) invalid();
    const hash = clientDataHash(input.challenge, input.deviceId);
    if (input.attestation !== undefined) {
      const key = this.verifyAttestation(base64(input.attestation, 16_384), keyId, hash);
      await this.options.keys.saveKey(input.deviceId, key);
      return;
    }
    if (input.assertion === undefined) invalid();
    const stored = await this.options.keys.loadKey(input.deviceId);
    if (!stored || stored.keyId !== keyId.toString('base64')) throw new AttestationError('keyRequired');
    const counter = this.verifyAssertion(base64(input.assertion, 4_096), stored, hash);
    if (!await this.options.keys.advanceCounter(input.deviceId, stored.keyId, stored.counter, counter)) invalid();
  }

  private verifyAttestation(attestation: Buffer, keyId: Buffer, hash: Buffer): AppAttestKey {
    let decoded;
    try { decoded = decodeCbor(attestation); } catch { return invalid(); }
    const statement = cborField(decoded, 'attStmt');
    const x5c = statement === undefined ? undefined : cborField(statement, 'x5c');
    const authData = cborField(decoded, 'authData');
    if (cborField(decoded, 'fmt') !== 'apple-appattest' || !Array.isArray(x5c) || x5c.length < 2 ||
        !Buffer.isBuffer(x5c[0]) || !Buffer.isBuffer(x5c[1]) || !Buffer.isBuffer(authData)) invalid();
    const [leafDer, intermediateDer] = x5c as Buffer[];
    let leaf: X509Certificate;
    let intermediate: X509Certificate;
    try {
      leaf = new X509Certificate(leafDer as Buffer);
      intermediate = new X509Certificate(intermediateDer as Buffer);
    } catch { return invalid(); }
    const now = (this.options.now?.() ?? new Date()).getTime();
    for (const certificate of [leaf, intermediate]) {
      if (Date.parse(certificate.validFrom) > now || Date.parse(certificate.validTo) < now) invalid();
    }
    if (!leaf.checkIssued(intermediate) || !leaf.verify(intermediate.publicKey) ||
        !intermediate.checkIssued(this.root) || !intermediate.verify(this.root.publicKey)) invalid();

    const data = authData as Buffer;
    if (!extractNonce(leaf.raw).equals(sha256(data, hash))) invalid();
    const point = uncompressedPoint(leaf);
    if (!sha256(point).equals(keyId)) invalid();
    if (data.length < 55 || !data.subarray(0, 32).equals(this.rpIdHash) ||
        data.readUInt32BE(33) !== 0 || !data.subarray(37, 53).equals(this.aaguid)) invalid();
    const credentialIdLength = data.readUInt16BE(53);
    if (!data.subarray(55, 55 + credentialIdLength).equals(keyId)) invalid();
    return {
      keyId: keyId.toString('base64'),
      publicKeyPem: leaf.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      counter: 0,
    };
  }

  private verifyAssertion(assertion: Buffer, key: AppAttestKey, hash: Buffer): number {
    let decoded;
    try { decoded = decodeCbor(assertion); } catch { return invalid(); }
    const signature = cborField(decoded, 'signature');
    const authenticatorData = cborField(decoded, 'authenticatorData');
    if (!Buffer.isBuffer(signature) || !Buffer.isBuffer(authenticatorData) || authenticatorData.length < 37) invalid();
    const data = authenticatorData as Buffer;
    const verifier = createVerify('sha256');
    verifier.update(sha256(data, hash));
    if (!verifier.verify(createPublicKey(key.publicKeyPem), signature as Buffer)) invalid();
    if (!data.subarray(0, 32).equals(this.rpIdHash)) invalid();
    const counter = data.readUInt32BE(33);
    if (counter <= key.counter) invalid();
    return counter;
  }
}

export interface PlayIntegrityOptions {
  readonly packageName: string;
  /** Google Cloud サービスアカウント JSON（Secrets Manager から実行時に渡す）。 */
  readonly serviceAccountJson: string;
  /** 署名証明書 SHA-256（base64url、base64、16進数）。指定時は一致を必須にする。 */
  readonly certificateDigests?: readonly string[];
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

function certificateDigest(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (/^(?:[\da-f]{64}|(?:[\da-f]{2}:){31}[\da-f]{2})$/i.test(value)) {
    return Buffer.from(value.replaceAll(':', ''), 'hex').toString('base64url');
  }
  if (!/^(?:[\w-]{43}|[a-zA-Z0-9+/]{43})=?$/.test(value)) return undefined;
  const digest = value.replace(/=$/, '').replaceAll('+', '-').replaceAll('/', '_');
  return Buffer.from(digest, 'base64url').toString('base64url') === digest ? digest : undefined;
}

export class PlayIntegrityVerifier implements DeviceAttestationVerifier {
  readonly platform = 'android' as const;
  private readonly certificates = new Set<string>();
  private readonly clientEmail: string;
  private readonly privateKey: string;
  private accessToken?: { readonly value: string; readonly expiresAt: number };

  constructor(private readonly options: PlayIntegrityOptions) {
    const account: unknown = JSON.parse(options.serviceAccountJson);
    if (typeof account !== 'object' || account === null ||
        !('client_email' in account) || typeof account.client_email !== 'string' ||
        !('private_key' in account) || typeof account.private_key !== 'string' ||
        !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(options.packageName)) {
      throw new Error('Play Integrity の設定が不正です。');
    }
    for (const value of options.certificateDigests ?? []) {
      const digest = certificateDigest(value);
      if (!digest) throw new Error('Play Integrity の署名証明書 SHA-256 が不正です。');
      this.certificates.add(digest);
    }
    this.clientEmail = account.client_email;
    this.privateKey = account.private_key;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private async googleAccessToken(): Promise<string> {
    const nowSeconds = Math.floor(this.now() / 1000);
    if (this.accessToken && this.accessToken.expiresAt - 60 > nowSeconds) return this.accessToken.value;
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const input = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: this.clientEmail,
      scope: 'https://www.googleapis.com/auth/playintegrity',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    })}`;
    const signature = createSign('RSA-SHA256').update(input).sign(this.privateKey).toString('base64url');
    const response = await (this.options.fetch ?? fetch)('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${input}.${signature}`,
      }).toString(),
      signal: AbortSignal.timeout(5_000),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok || typeof body !== 'object' || body === null ||
        !('access_token' in body) || typeof body.access_token !== 'string' ||
        !('expires_in' in body) || typeof body.expires_in !== 'number') {
      throw new Error('Google のアクセストークンを取得できませんでした。');
    }
    this.accessToken = { value: body.access_token, expiresAt: nowSeconds + body.expires_in };
    return body.access_token;
  }

  async verify(input: AttestationInput): Promise<void> {
    const token = input.integrityToken;
    if (typeof token !== 'string' || token.length === 0 || token.length > 16_384) invalid();
    const response = await (this.options.fetch ?? fetch)(
      `https://playintegrity.googleapis.com/v1/${this.options.packageName}:decodeIntegrityToken`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.googleAccessToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ integrity_token: token }),
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (response.status === 400) invalid();
    if (!response.ok) throw new Error('Play Integrity API を利用できません。');
    const body: unknown = await response.json();
    const payload = typeof body === 'object' && body !== null && 'tokenPayloadExternal' in body
      ? body.tokenPayloadExternal as Record<string, unknown>
      : undefined;
    const request = payload?.requestDetails as Record<string, unknown> | undefined;
    const app = payload?.appIntegrity as Record<string, unknown> | undefined;
    const device = payload?.deviceIntegrity as Record<string, unknown> | undefined;
    const expectedNonce = clientDataHash(input.challenge, input.deviceId).toString('base64url');
    const nonce = typeof request?.nonce === 'string' ? request.nonce.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_') : undefined;
    const timestamp = Number(request?.timestampMillis);
    const digests = Array.isArray(app?.certificateSha256Digest) ? app.certificateSha256Digest : [];
    const verdicts = Array.isArray(device?.deviceRecognitionVerdict) ? device.deviceRecognitionVerdict : [];
    if (
      request?.requestPackageName !== this.options.packageName ||
      nonce !== expectedNonce ||
      !Number.isFinite(timestamp) || Math.abs(this.now() - timestamp) > 5 * 60_000 ||
      app?.appRecognitionVerdict !== 'PLAY_RECOGNIZED' ||
      app?.packageName !== this.options.packageName ||
      (this.certificates.size > 0 &&
        !digests.some((digest) => this.certificates.has(certificateDigest(digest) ?? ''))) ||
      !verdicts.includes('MEETS_DEVICE_INTEGRITY')
    ) invalid();
  }
}

/** CHAT_ENV=local のときだけ使う開発用検証器。Lambda では生成しない。 */
export class LocalDevelopmentAttestationVerifier implements DeviceAttestationVerifier {
  readonly platform = 'local' as const;

  constructor() {
    if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
      throw new Error('ローカル開発用の真正性確認は Lambda では使えません。');
    }
  }

  async verify(input: AttestationInput): Promise<void> {
    if (input.attestation !== 'local-development') invalid();
  }
}
