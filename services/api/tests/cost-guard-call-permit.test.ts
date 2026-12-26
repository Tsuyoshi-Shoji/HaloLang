import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GuardCallPermitIssuer, GuardCallPermitVerifier } from '../src/integrations/cost-guard-call-permit.js';

const now = 1_800_000_000_000;
const device = { deviceId: 'authenticated-device', platform: 'ios' as const };
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signed(
  key: KeyObject,
  payload: object,
  header: object = { typ: 'halolang-call-start', alg: 'EdDSA', kid: 'current' },
) {
  const content = `${encode(header)}.${encode(payload)}`;
  return `${content}.${sign(null, Buffer.from(content, 'ascii'), key).toString('base64url')}`;
}

function fixture() {
  let time = now;
  const current = generateKeyPairSync('ed25519');
  const old = generateKeyPairSync('ed25519');
  const clock = () => time;
  const issuer = new GuardCallPermitIssuer('current', current.privateKey, clock);
  const verifier = new GuardCallPermitVerifier([{ keyId: 'current', publicKey: current.publicKey }], clock);
  return { current, old, issuer, verifier, clock, get time() { return time; }, set time(value: number) { time = value; } };
}

describe('通話開始許可', () => {
  it('サーバーが新規 UUID と5分間の許可を発行し、端末・IDを検証する', () => {
    const f = fixture();
    const first = f.issuer.issue(device);
    const second = f.issuer.issue(device);
    expect(Object.keys(first).sort()).toEqual(['callId', 'expiresAtMs', 'permit']);
    expect(first.callId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second.callId).not.toBe(first.callId);
    expect(first.expiresAtMs).toBe(now + 300_000);
    expect(() => f.verifier.verify({ device, callId: first.callId, permit: first.permit })).not.toThrow();
    f.time = first.expiresAtMs - 1;
    expect(() => f.verifier.verify({ device, callId: first.callId, permit: first.permit })).not.toThrow();
    f.time = first.expiresAtMs;
    expect(() => f.verifier.verify({ device, callId: first.callId, permit: first.permit }))
      .toThrow('原価・利用枠の保護判定により処理できません。');
  });

  it('異端末・異 OS・異なる通話 ID・改竄・未知の署名鍵を拒否する', () => {
    const f = fixture();
    const issued = f.issuer.issue(device);
    const check = (changed: { device: typeof device | { deviceId: string; platform: 'android' }; callId: string; permit: string }) =>
      expect(() => f.verifier.verify(changed)).toThrow();
    check({ ...issued, device: { ...device, deviceId: 'other' } });
    check({ ...issued, device: { ...device, platform: 'android' } });
    check({ ...issued, device, callId: f.issuer.issue(device).callId });
    const [header, payload, signature] = issued.permit.split('.');
    check({ ...issued, device, permit: `${header}.${payload}.${randomBytes(64).toString('base64url')}` });
    check({ ...issued, device, permit: `${header}.${payload}A.${signature}` });
    const foreign = new GuardCallPermitIssuer('current', f.old.privateKey, f.clock).issue(device);
    check({ ...foreign, device });
    check({ ...issued, device, permit: `${issued.permit}.extra` });
  });

  it('検証失敗のエラーに許可や端末 ID を含めない', () => {
    const f = fixture();
    const issued = f.issuer.issue(device);
    try {
      f.verifier.verify({ device: { ...device, deviceId: 'private-device' }, ...issued });
      throw new Error('検証が失敗しませんでした。');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'TEMPORARILY_UNAVAILABLE',
        message: '原価・利用枠の保護判定により処理できません。',
      });
      expect(String(error)).not.toContain('private-device');
      expect(String(error)).not.toContain(issued.permit);
    }
  });

  it('署名された不正な用途・アルゴリズム・未知鍵・形式を拒否する', () => {
    const f = fixture();
    const issued = f.issuer.issue(device);
    const payload = {
      ...device, callId: issued.callId, issuedAtMs: now, expiresAtMs: now + 300_000,
    };
    for (const header of [
      { typ: 'other', alg: 'EdDSA', kid: 'current' },
      { typ: 'halolang-call-start', alg: 'none', kid: 'current' },
      { typ: 'halolang-call-start', alg: 'EdDSA', kid: 'unknown' },
      { typ: 'halolang-call-start', alg: 'EdDSA', kid: 'current', extra: true },
    ]) {
      expect(() => f.verifier.verify({
        device, callId: issued.callId, permit: signed(f.current.privateKey, payload, header),
      })).toThrow();
    }
    expect(() => f.verifier.verify({
      device, callId: issued.callId, permit: signed(f.current.privateKey, { ...payload, extra: true }),
    })).toThrow();
    expect(() => f.verifier.verify({ device, callId: issued.callId, permit: 'x'.repeat(4097) })).toThrow();
  });

  it('未来発行・不正な有効期間・整数オーバーフロー・時計障害を拒否する', () => {
    const f = fixture();
    const issued = f.issuer.issue(device);
    const base = { ...device, callId: issued.callId, issuedAtMs: now, expiresAtMs: now + 300_000 };
    for (const payload of [
      { ...base, issuedAtMs: now + 1, expiresAtMs: now + 300_001 },
      { ...base, expiresAtMs: now + 300_001 },
      { ...base, issuedAtMs: -1 },
      { ...base, issuedAtMs: 1.5 },
      { ...base, issuedAtMs: Number.MAX_SAFE_INTEGER, expiresAtMs: Number.MAX_SAFE_INTEGER },
      { ...base, expiresAtMs: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      expect(() => f.verifier.verify({
        device, callId: issued.callId, permit: signed(f.current.privateKey, payload),
      })).toThrow();
    }
    f.time = Number.MAX_SAFE_INTEGER;
    expect(() => f.issuer.issue(device)).toThrow();
    f.time = Number.NaN;
    expect(() => f.verifier.verify({ device, callId: issued.callId, permit: issued.permit })).toThrow();
  });

  it('旧鍵は切替前に発行した未失効の許可だけを最大5分間検証する', () => {
    const f = fixture();
    const oldIssuer = new GuardCallPermitIssuer('old', f.old.privateKey, f.clock);
    const issued = oldIssuer.issue(device);
    const retiredAtMs = now + 1000;
    const verifier = new GuardCallPermitVerifier([
      { keyId: 'current', publicKey: f.current.publicKey },
      { keyId: 'old', publicKey: f.old.publicKey, retiredAtMs },
    ], f.clock);
    f.time = retiredAtMs;
    expect(() => verifier.verify({ device, callId: issued.callId, permit: issued.permit })).not.toThrow();
    const forgedAfterRetirement = oldIssuer.issue(device);
    expect(() => verifier.verify({ device, callId: forgedAfterRetirement.callId, permit: forgedAfterRetirement.permit }))
      .toThrow();
    f.time = now + 300_000;
    expect(() => verifier.verify({ device, callId: issued.callId, permit: issued.permit })).toThrow();
    f.time = retiredAtMs + 300_000;
    expect(() => verifier.verify({ device, callId: issued.callId, permit: issued.permit })).toThrow();
    const revoked = new GuardCallPermitVerifier([{ keyId: 'current', publicKey: f.current.publicKey }], f.clock);
    f.time = retiredAtMs;
    expect(() => revoked.verify({ device, callId: issued.callId, permit: issued.permit })).toThrow();
  });

  it('未設定・不正な鍵種別・重複鍵・異常な鍵期間を拒否する', () => {
    const f = fixture();
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(() => new GuardCallPermitIssuer('', f.current.privateKey)).toThrow();
    expect(() => new GuardCallPermitIssuer('current', rsa.privateKey)).toThrow();
    expect(() => new GuardCallPermitIssuer('current', f.current.publicKey)).toThrow();
    expect(() => new GuardCallPermitIssuer('current', undefined as unknown as KeyObject)).toThrow();
    expect(() => new GuardCallPermitVerifier([])).toThrow();
    expect(() => new GuardCallPermitVerifier([{ keyId: 'current', publicKey: rsa.publicKey }])).toThrow();
    expect(() => new GuardCallPermitVerifier([
      { keyId: 'current', publicKey: f.current.publicKey },
      { keyId: 'current', publicKey: f.old.publicKey },
    ])).toThrow();
    expect(() => new GuardCallPermitVerifier([
      { keyId: 'current', publicKey: f.current.publicKey },
      { keyId: 'old', publicKey: f.old.publicKey, retiredAtMs: Number.MAX_SAFE_INTEGER },
    ])).toThrow();
    expect(() => f.issuer.issue({ deviceId: '', platform: 'ios' })).toThrow();
  });
});
