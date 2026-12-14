import { errors } from './api-error.js';
import type { ConversationMode, LearningLanguage, VoiceType } from './chat-request.js';

export interface CallRequest {
  readonly learningLanguage: LearningLanguage;
  readonly conversationMode: ConversationMode;
  readonly voiceType: VoiceType;
  readonly offerSdp: string;
}

export function parseCallRequest(value: unknown): CallRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw errors.validation();
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(
      (key) => !['learningLanguage', 'conversationMode', 'voiceType', 'offerSdp'].includes(key),
    ) ||
    (record.learningLanguage !== 'ja' && record.learningLanguage !== 'en' &&
      record.learningLanguage !== 'zh-Hans' && record.learningLanguage !== 'ko') ||
    (record.conversationMode !== 'daily' && record.conversationMode !== 'business') ||
    (record.voiceType !== 'male' && record.voiceType !== 'female') ||
    typeof record.offerSdp !== 'string' ||
    !record.offerSdp.startsWith('v=0') ||
    Buffer.byteLength(record.offerSdp, 'utf8') > 256 * 1024
  ) {
    throw errors.validation();
  }
  return {
    learningLanguage: record.learningLanguage,
    conversationMode: record.conversationMode,
    voiceType: record.voiceType,
    offerSdp: record.offerSdp,
  };
}

export function parseCallIdempotencyKey(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{48}$/.test(value)) {
    throw errors.validation();
  }
  return value;
}
