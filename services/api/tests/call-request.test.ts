import { expect, it } from 'vitest';
import { parseCallIdempotencyKey, parseCallRequest } from '../src/domain/call-request.js';

const request = {
  learningLanguage: 'zh-Hans',
  conversationMode: 'business',
  voiceType: 'female',
  offerSdp: 'v=0\r\n',
};

it('許可された通話設定とSDPを受け付ける', () => {
  expect(parseCallRequest(request)).toEqual(request);
  expect(parseCallIdempotencyKey('ab'.repeat(24))).toBe('ab'.repeat(24));
});

it.each([
  { ...request, learningLanguage: 'zh' },
  { ...request, conversationMode: 'other' },
  { ...request, voiceType: 'other' },
  { ...request, instructions: 'untrusted' },
  { ...request, model: 'untrusted' },
  { ...request, offerSdp: 'invalid' },
  { ...request, offerSdp: `v=0${'あ'.repeat(90_000)}` },
])('不正な通話設定を拒否する', (input) => {
  expect(() => parseCallRequest(input)).toThrow();
});

it.each(['a'.repeat(47), 'G'.repeat(48), '', undefined])(
  '不正な冪等キーを拒否する',
  (key) => { expect(() => parseCallIdempotencyKey(key)).toThrow(); },
);
