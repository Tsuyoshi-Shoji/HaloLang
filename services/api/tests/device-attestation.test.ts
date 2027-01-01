import {
  createHash,
  createSign,
  createVerify,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  type KeyObject,
} from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppleAppAttestVerifier,
  AttestationError,
  LocalDevelopmentAttestationVerifier,
  PlayIntegrityVerifier,
  clientDataHash,
  type AppAttestKey,
  type AttestationInput,
} from '../src/security/device-attestation.js';
import { MemoryDeviceRepository } from '../src/repositories/device-repository.js';

afterEach(() => vi.unstubAllEnvs());

const deviceId = randomUUID();
const challenge = randomBytes(32).toString('base64url');
const sha256 = (...parts: Buffer[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => { throw new Error('検証が成功してしまいました。'); }, (error: unknown) => error);
}

async function expectAttestationError(promise: Promise<unknown>, reason: 'invalid' | 'keyRequired') {
  const error = await rejection(promise);
  expect(error).toBeInstanceOf(AttestationError);
  expect((error as AttestationError).reason).toBe(reason);
}

/** テスト用の最小 CBOR エンコーダー（文字列キーとバイト列値のマップのみ）。 */
function cborBytesMap(entries: Record<string, Buffer>): Buffer {
  const head = (major: number, length: number) => length < 24
    ? Buffer.from([(major << 5) | length])
    : length < 256
      ? Buffer.from([(major << 5) | 24, length])
      : Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
  const parts: Buffer[] = [head(5, Object.keys(entries).length)];
  for (const [key, value] of Object.entries(entries)) {
    parts.push(head(3, Buffer.byteLength(key)), Buffer.from(key), head(2, value.length), value);
  }
  return Buffer.concat(parts);
}

describe('ローカル開発用の真正性確認', () => {
  const input: AttestationInput = { deviceId, challenge, platform: 'local' };

  it('local-development だけを受け付ける', async () => {
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
    const verifier = new LocalDevelopmentAttestationVerifier();
    await expect(verifier.verify({ ...input, attestation: 'local-development' })).resolves.toBeUndefined();
    await expectAttestationError(verifier.verify({ ...input, attestation: 'other' }), 'invalid');
    await expectAttestationError(verifier.verify(input), 'invalid');
  });

  it('Lambda 上では生成できない', () => {
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'production-chat-api');
    expect(() => new LocalDevelopmentAttestationVerifier()).toThrow();
  });
});

describe('Apple App Attest', () => {
  const appId = 'ABCDE12345.com.example.halolang';

  function setup() {
    const keys = new MemoryDeviceRepository();
    return { keys, verifier: new AppleAppAttestVerifier({ appId, environment: 'production', keys }) };
  }

  /** 登録済みの鍵と、その鍵で署名したアサーションを作る。 */
  function assertionFor(privateKey: KeyObject, counter: number) {
    const authenticatorData = Buffer.alloc(37);
    sha256(Buffer.from(appId)).copy(authenticatorData, 0);
    authenticatorData.writeUInt32BE(counter, 33);
    const nonce = sha256(authenticatorData, clientDataHash(challenge, deviceId));
    const signature = createSign('sha256').update(nonce).sign(privateKey);
    return cborBytesMap({ signature, authenticatorData }).toString('base64');
  }

  it('App ID の形式が不正なら生成しない', () => {
    expect(() => new AppleAppAttestVerifier({
      appId: 'com.example.halolang', environment: 'production', keys: new MemoryDeviceRepository(),
    })).toThrow();
  });

  it('壊れた attestation と不正な keyId を拒否する', async () => {
    const { verifier, keys } = setup();
    const keyId = randomBytes(32).toString('base64');
    const base = { deviceId, challenge, platform: 'ios' as const };
    await expectAttestationError(verifier.verify({
      ...base, keyId, attestation: Buffer.from('garbage').toString('base64'),
    }), 'invalid');
    await expectAttestationError(verifier.verify({
      ...base, keyId, attestation: cborBytesMap({ fmt: Buffer.from('none') }).toString('base64'),
    }), 'invalid');
    await expectAttestationError(verifier.verify({
      ...base, keyId: randomBytes(16).toString('base64'), attestation: 'AAAA',
    }), 'invalid');
    await expectAttestationError(verifier.verify({ ...base, keyId }), 'invalid');
    expect(await keys.loadKey(deviceId)).toBeUndefined();
  });

  it('未登録または別の keyId でのアサーションは鍵の再登録を求める', async () => {
    const { verifier, keys } = setup();
    const keyId = randomBytes(32).toString('base64');
    const base = { deviceId, challenge, platform: 'ios' as const, assertion: 'AAAA' };
    await expectAttestationError(verifier.verify({ ...base, keyId }), 'keyRequired');
    await keys.saveKey(deviceId, { keyId: randomBytes(32).toString('base64'), publicKeyPem: 'unused', counter: 0 });
    await expectAttestationError(verifier.verify({ ...base, keyId }), 'keyRequired');
  });

  it('登録済み鍵の正しい署名を受け付け、カウンタが進まない再送と別アプリの署名を拒否する', async () => {
    const { verifier, keys } = setup();
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const stored: AppAttestKey = {
      keyId: randomBytes(32).toString('base64'),
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      counter: 0,
    };
    await keys.saveKey(deviceId, stored);
    const base = { deviceId, challenge, platform: 'ios' as const, keyId: stored.keyId };

    await expect(verifier.verify({ ...base, assertion: assertionFor(privateKey, 1) })).resolves.toBeUndefined();
    expect((await keys.loadKey(deviceId))?.counter).toBe(1);
    await expectAttestationError(verifier.verify({ ...base, assertion: assertionFor(privateKey, 1) }), 'invalid');
    await expectAttestationError(verifier.verify({
      ...base, challenge: randomBytes(32).toString('base64url'), assertion: assertionFor(privateKey, 2),
    }), 'invalid');
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    await expectAttestationError(verifier.verify({ ...base, assertion: assertionFor(other, 3) }), 'invalid');
    expect((await keys.loadKey(deviceId))?.counter).toBe(1);
  });
});

describe('Play Integrity', () => {
  const certificate = Buffer.alloc(32, 0xfb);
  const digest = certificate.toString('base64url');
  const packageName = 'com.example.halolang';
  const now = Date.UTC(2026, 11, 1);
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const serviceAccountJson = JSON.stringify({
    client_email: 'verifier@example.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  });
  const input: AttestationInput = { deviceId, challenge, platform: 'android', integrityToken: 'integrity-token' };

  function payload(overrides: {
    request?: Record<string, unknown>;
    app?: Record<string, unknown>;
    device?: Record<string, unknown>;
  } = {}) {
    return {
      tokenPayloadExternal: {
        requestDetails: {
          requestPackageName: packageName,
          // アプリ側は標準 base64（パディング付き）で送る場合もあるため、正規化を確認する。
          nonce: clientDataHash(challenge, deviceId).toString('base64'),
          timestampMillis: String(now - 1_000),
          ...overrides.request,
        },
        appIntegrity: {
          appRecognitionVerdict: 'PLAY_RECOGNIZED',
          packageName,
          certificateSha256Digest: [digest],
          ...overrides.app,
        },
        deviceIntegrity: {
          deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY', 'MEETS_DEVICE_INTEGRITY'],
          ...overrides.device,
        },
      },
    };
  }

  function setup(decoded: unknown, status = 200, certificateDigests?: readonly string[]) {
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === 'https://oauth2.googleapis.com/token') {
        const assertion = new URLSearchParams(String(init?.body)).get('assertion') ?? '';
        const [header, claims, signature] = assertion.split('.') as [string, string, string];
        const valid = createVerify('RSA-SHA256').update(`${header}.${claims}`)
          .verify(publicKey, Buffer.from(signature, 'base64url'));
        return valid
          ? new Response(JSON.stringify({ access_token: 'google-access-token', expires_in: 3600 }))
          : new Response('{}', { status: 401 });
      }
      expect(String(url)).toBe(`https://playintegrity.googleapis.com/v1/${packageName}:decodeIntegrityToken`);
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer google-access-token');
      expect(JSON.parse(String(init?.body))).toEqual({ integrity_token: 'integrity-token' });
      return new Response(JSON.stringify(decoded), { status });
    });
    const verifier = new PlayIntegrityVerifier({
      packageName,
      serviceAccountJson,
      fetch: fetch as unknown as typeof globalThis.fetch,
      now: () => now,
      ...(certificateDigests ? { certificateDigests } : {}),
    });
    return { verifier, fetch };
  }

  it('Google の判定が条件を満たす場合だけ受け付け、アクセストークンは再利用する', async () => {
    const { verifier, fetch } = setup(payload(), 200, [digest]);
    await expect(verifier.verify(input)).resolves.toBeUndefined();
    await expect(verifier.verify(input)).resolves.toBeUndefined();
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('oauth2'))).toHaveLength(1);
  });

  it.each([certificate.toString('base64'), certificate.toString('hex'), Array(32).fill('FB').join(':')])(
    '同じ配布署名の表記差を許容する（%s）', async (value) => {
      await expect(setup(payload(), 200, [value]).verifier.verify(input)).resolves.toBeUndefined();
    },
  );

  it('署名証明書の不正な設定を無視して認証を続行しない', () => {
    expect(() => setup(payload(), 200, [digest, 'FB:FB'])).toThrow('SHA-256');
  });

  it.each([
    ['証明書が文字列ではない', payload({ app: { certificateSha256Digest: [[digest]] } })],
    ['nonce が異なる', payload({ request: { nonce: clientDataHash(challenge, randomUUID()).toString('base64url') } })],
    ['要求元パッケージが異なる', payload({ request: { requestPackageName: 'com.example.other' } })],
    ['アプリのパッケージが異なる', payload({ app: { packageName: 'com.example.other' } })],
    ['判定時刻が5分より古い', payload({ request: { timestampMillis: String(now - 5 * 60_000 - 1) } })],
    ['判定時刻がない', payload({ request: { timestampMillis: undefined } })],
    ['Play で認識されていないアプリ', payload({ app: { appRecognitionVerdict: 'UNRECOGNIZED_VERSION' } })],
    ['MEETS_DEVICE_INTEGRITY がない', payload({ device: { deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY'] } })],
    ['署名証明書が一致しない', payload({ app: { certificateSha256Digest: [Buffer.alloc(32).toString('base64url')] } })],
    ['判定結果がない', {}],
  ])('%s場合は拒否する', async (_name, decoded) => {
    const { verifier } = setup(decoded, 200, [digest]);
    await expectAttestationError(verifier.verify(input), 'invalid');
  });

  it('トークン欠落と Google が不正と判断したトークンは invalid、API 障害は一時障害として扱う', async () => {
    await expectAttestationError(setup(payload()).verifier.verify({ ...input, integrityToken: undefined }), 'invalid');
    await expectAttestationError(setup({}, 400).verifier.verify(input), 'invalid');
    const error = await rejection(setup({}, 500).verifier.verify(input));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(AttestationError);
  });

  it('サービスアカウントやパッケージ名の設定が不正なら生成しない', () => {
    expect(() => new PlayIntegrityVerifier({ packageName, serviceAccountJson: '{}' })).toThrow();
    expect(() => new PlayIntegrityVerifier({ packageName: 'Invalid', serviceAccountJson })).toThrow();
  });
});
