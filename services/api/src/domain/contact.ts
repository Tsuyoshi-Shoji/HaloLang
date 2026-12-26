import { errors } from './api-error.js';

export const contactCategories = [
  'bug', 'subscription', 'ai_response', 'content_error',
  'privacy_request', 'seller_disclosure', 'other',
] as const;
export type ContactCategory = typeof contactCategories[number];
export interface Contact {
  readonly category: ContactCategory;
  readonly message: string;
  readonly replyTo: string | null;
  readonly requestCode: string | null;
  readonly locale: 'ja';
}

export function parseContact(payload: Record<string, unknown>): Contact {
  const category = contactCategories.find((value) => value === payload.category);
  if (!category || typeof payload.message !== 'string' ||
      Object.keys(payload).some((key) => !['category', 'message', 'replyTo', 'requestCode', 'locale'].includes(key)) ||
      payload.locale !== 'ja' || /\p{Cc}/u.test(payload.message)) throw errors.validation();
  const message = payload.message.trim();
  if (!message || Array.from(message).length > 2_000) throw errors.validation();
  let replyTo: string | null = null;
  if (payload.replyTo != null) {
    if (typeof payload.replyTo !== 'string' || /\p{Cc}/u.test(payload.replyTo)) throw errors.validation();
    replyTo = payload.replyTo.trim();
    if (!replyTo || Buffer.byteLength(replyTo, 'utf8') > 254 ||
        !/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u.test(replyTo)) throw errors.validation();
  }
  if ((category === 'privacy_request' || category === 'seller_disclosure') && !replyTo) {
    throw errors.validation();
  }
  const requestCode = payload.requestCode ?? null;
  if (requestCode !== null &&
      (category !== 'privacy_request' || typeof requestCode !== 'string' || !isRequestCode(requestCode))) {
    throw errors.validation();
  }
  return { category, message, replyTo, requestCode: requestCode as string | null, locale: 'ja' };
}

export function isRequestCode(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function isContactUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
