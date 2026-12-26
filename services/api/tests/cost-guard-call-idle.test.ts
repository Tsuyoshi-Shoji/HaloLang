import { afterEach, describe, expect, it, vi } from 'vitest';
import { QwenMockCallSession } from '../src/integrations/qwen-mock-call.js';

afterEach(() => vi.useRealTimers());

describe('模擬通話の無音制限', () => {
  it('無操作が3分に達すると終了し、直前には終了しない', async () => {
    vi.useFakeTimers();
    const events: Readonly<Record<string, unknown>>[] = [];
    const session = new QwenMockCallSession({
      authorize: async () => true,
      transcribe: async () => '入力',
      moderate: async () => false,
      generate: async () => ({ audio: Buffer.from([1]), transcript: '応答', matchesAudio: true }),
      send: (event) => events.push(event),
    });
    await session.receive(JSON.stringify({
      type: 'call.start', accessToken: 'mock-token',
      callId: '01234567-89ab-4cde-8123-456789abcdef',
      idempotencyKey: '11234567-89ab-4cde-8123-456789abcdef',
      learningLanguage: 'ja', conversationMode: 'daily', voiceType: 'female',
    }));
    expect(events.at(-1)).toMatchObject({ type: 'call.connected' });
    await vi.advanceTimersByTimeAsync(179_999);
    expect(events.some((event) => event.type === 'call.ended')).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(events.at(-1)).toMatchObject({ type: 'call.ended', reason: 'idle' });
  });
});
