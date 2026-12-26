import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ApiError, errors } from '../domain/api-error.js';
import { isContactUuid, isRequestCode, parseContact, type ContactCategory } from '../domain/contact.js';
import type { ContactCipher, ContactCiphertext } from '../integrations/contact-cipher.js';

export interface ContactStore {
  submit(input: {
    key: string; fingerprint: string; caseNumber: string; category: ContactCategory;
    codeHash: string | null; encrypted: ContactCiphertext; now: number;
  }): Promise<{ kind: 'accepted'; caseNumber: string } | { kind: 'conflict' }>;
  issue(input: { deviceId: string; codeHash: string; day: string; now: number; expiresAt: number }): Promise<boolean>;
  confirm(input: {
    key: string; fingerprint: string; deviceId: string; caseNumber: string; codeHash: string; now: number;
  }): Promise<'confirmed' | 'conflict' | 'invalid'>;
}

export interface ContactRequest {
  readonly method: string;
  readonly path: string;
  readonly body: string;
  readonly idempotencyKey?: string;
  readonly origin?: string;
  readonly preflightMethod?: string;
  readonly preflightHeaders?: string;
  /** 共有認証境界がトークンから導出した値。HTTP 入力を直接渡さない。 */
  readonly authenticatedDeviceId?: string;
}

export interface ContactResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

function payload(body: string): Record<string, unknown> {
  if (Buffer.byteLength(body, 'utf8') > 32_768) throw errors.tooLarge();
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw errors.validation(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw errors.validation();
  return value as Record<string, unknown>;
}

function keyFor(request: ContactRequest): string {
  if (!request.idempotencyKey || !isContactUuid(request.idempotencyKey)) throw errors.validation();
  return request.idempotencyKey.toLowerCase();
}

function response(statusCode: number, value: unknown, retryAfter?: number): ContactResponse {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) }),
    },
    body: JSON.stringify(value),
  };
}

function withContactCors(
  result: ContactResponse,
  origin: string | undefined,
  allowedOrigin: string | undefined,
): ContactResponse {
  if (!origin || !allowedOrigin || origin !== allowedOrigin) return result;
  return {
    ...result,
    headers: {
      ...result.headers,
      'access-control-allow-origin': allowedOrigin,
      vary: 'Origin',
    },
  };
}

function isHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' &&
      url.pathname === '/' && url.search === '' && url.hash === '';
  } catch {
    return false;
  }
}

export function createContactApi(
  store: ContactStore,
  cipher: ContactCipher,
  secret: string,
  clock = Date.now,
  allowedOrigin?: string,
) {
  if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('問い合わせ用の指紋鍵が不正です。');
  if (allowedOrigin !== undefined && !isHttpsOrigin(allowedOrigin)) {
    throw new Error('問い合わせフォームの許可 origin が不正です。');
  }
  const digest = (purpose: string, value: string) =>
    createHmac('sha256', secret).update(purpose).update('\0').update(value).digest('hex');
  const codeHash = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

  return async (request: ContactRequest): Promise<ContactResponse | undefined> => {
    const publicContact = request.method === 'POST' && request.path === '/v1/public/contact';
    const preflight = request.method === 'OPTIONS' && request.path === '/v1/public/contact';
    const issue = request.method === 'POST' && request.path === '/v1/privacy-request-codes';
    const confirm = request.method === 'POST' && request.path === '/v1/privacy-request-confirmations';
    if (!publicContact && !preflight && !issue && !confirm) return undefined;
    if (preflight) {
      const requestedHeaders = (request.preflightHeaders ?? '').split(',')
        .map((header) => header.trim().toLowerCase()).filter(Boolean);
      if (!allowedOrigin || request.origin !== allowedOrigin || request.preflightMethod !== 'POST' ||
          requestedHeaders.some((header) => !['content-type', 'idempotency-key'].includes(header))) {
        return response(403, { error: { code: 'FORBIDDEN', message: 'Forbidden.' } });
      }
      return {
        statusCode: 204,
        headers: {
          'cache-control': 'no-store',
          'access-control-allow-origin': allowedOrigin,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type, idempotency-key',
          'access-control-max-age': '600',
          vary: 'Origin',
        },
        body: '',
      };
    }
    if (publicContact && request.origin !== undefined && request.origin !== allowedOrigin) {
      return response(403, { error: { code: 'FORBIDDEN', message: 'Forbidden.' } });
    }
    try {
      const now = Math.floor(clock() / 1000);
      if (publicContact) {
        const key = digest('public-key', keyFor(request));
        const contact = parseContact(payload(request.body));
        const fingerprint = digest('public-input', JSON.stringify(contact));
        const caseNumber = randomUUID();
        const encrypted = await cipher.encrypt(caseNumber, JSON.stringify({
          message: contact.message, replyTo: contact.replyTo, locale: contact.locale,
        }));
        const result = await store.submit({
          key, fingerprint, caseNumber, category: contact.category,
          codeHash: contact.requestCode ? codeHash(contact.requestCode) : null, encrypted, now,
        });
        if (result.kind === 'conflict') throw errors.conflict('IDEMPOTENCY_CONFLICT');
        return withContactCors(response(202, { caseNumber: result.caseNumber }), request.origin, allowedOrigin);
      }
      const deviceId = request.authenticatedDeviceId;
      if (!deviceId) throw errors.unauthenticated();
      if (issue) {
        const parsed = payload(request.body);
        if (Object.keys(parsed).length !== 0) throw errors.validation();
        const shifted = now + 9 * 3600;
        const day = new Date(shifted * 1000).toISOString().slice(0, 10);
        const retryAfter = 86_400 - shifted % 86_400;
        const code = randomBytes(32).toString('base64url');
        const expiresAt = now + 30 * 86_400;
        if (!await store.issue({ deviceId, codeHash: codeHash(code), day, now, expiresAt })) {
          throw errors.rateLimited(retryAfter);
        }
        return response(201, { requestCode: code, expiresAt });
      }
      const key = digest('confirm-key', `${deviceId}\0${keyFor(request)}`);
      const parsed = payload(request.body);
      if (Object.keys(parsed).length !== 2 || typeof parsed.caseNumber !== 'string' ||
          !isContactUuid(parsed.caseNumber) || typeof parsed.requestCode !== 'string' ||
          !isRequestCode(parsed.requestCode)) throw errors.validation();
      const caseNumber = parsed.caseNumber.toLowerCase();
      const hash = codeHash(parsed.requestCode);
      const result = await store.confirm({
        key, fingerprint: digest('confirm-input', `${caseNumber}\0${hash}`),
        deviceId, caseNumber, codeHash: hash, now,
      });
      if (result === 'conflict') throw errors.conflict('IDEMPOTENCY_CONFLICT');
      if (result === 'invalid') throw errors.validation();
      return response(200, { status: 'confirmed' });
    } catch (error) {
      const safe = error instanceof ApiError
        ? error
        : new ApiError(500, 'INTERNAL_ERROR', '処理を完了できませんでした。');
      return withContactCors(
        response(safe.statusCode, { error: { code: safe.code, message: safe.message } }, safe.retryAfterSeconds),
        publicContact ? request.origin : undefined,
        allowedOrigin,
      );
    }
  };
}
