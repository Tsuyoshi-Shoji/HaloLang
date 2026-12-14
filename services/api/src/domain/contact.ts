import { errors } from './api-error.js';

const categories = ['bug', 'subscription', 'account_deletion', 'ai_response', 'other'] as const;
export interface Contact {
  readonly category: typeof categories[number];
  readonly message: string;
  readonly replyTo: string | null;
}

export function parseContact(payload: Record<string, unknown>): Contact {
  const category = categories.find((value) => value === payload.category);
  if (!category || typeof payload.message !== 'string' ||
      Object.keys(payload).some((key) => !['category', 'message', 'replyTo'].includes(key))) {
    throw errors.validation();
  }
  const message = payload.message.trim();
  if (!message || Array.from(message).length > 2_000) throw errors.validation();
  if (payload.replyTo == null) return { category, message, replyTo: null };
  if (typeof payload.replyTo !== 'string' || /\p{Cc}/u.test(payload.replyTo)) {
    throw errors.validation();
  }
  const replyTo = payload.replyTo.trim();
  if (!replyTo || Buffer.byteLength(replyTo) > 254 ||
      !/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u.test(replyTo)) {
    throw errors.validation();
  }
  return { category, message, replyTo };
}
