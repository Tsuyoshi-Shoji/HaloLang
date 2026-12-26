import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { QwenValidationRelay } from '../src/integrations/qwen-validation-relay.js';

class FakeSocket extends EventEmitter {
  readonly sent: Record<string, unknown>[] = [];

  send(value: string): void {
    this.sent.push(JSON.parse(value) as Record<string, unknown>);
  }

  close(): void {}

  terminate(): void {
    this.emit('close');
  }

  receive(value: object): void {
    this.emit('message', Buffer.from(JSON.stringify(value)), false);
  }
}

describe('Qwen検証中継の入力発話イベント境界', () => {
  it.each([undefined, false, true])(
    '送信元の collectFeedback=%s で検査後に実際に提供される発話を確認する', async (collectFeedback) => {
      const client = new FakeSocket();
      const upstream = new FakeSocket();
      const log = vi.fn();
      const relay = new QwenValidationRelay({
        authorize: async () => true,
        connectUpstream: () => upstream,
        instructions: () => 'test',
        moderateInput: async () => false,
        startInspection: () => ({ finish: async () => ({ flagged: false }) }),
        log,
      });
      relay.handle(client);
      client.receive({
        type: 'call.start', accessToken: 'test-token', learningLanguage: 'en',
        conversationMode: 'daily', voiceType: 'female',
        ...(collectFeedback === undefined ? {} : { collectFeedback }),
      });
      await vi.waitFor(() => expect(upstream.listenerCount('message')).toBe(1));
      upstream.receive({ type: 'session.created' });
      upstream.receive({
        type: 'session.updated',
        session: { turn_detection: { type: 'server_vad', create_response: false } },
      });
      client.receive({ type: 'input_audio.append', audio: Buffer.alloc(640, 1).toString('base64') });
      upstream.receive({ type: 'input_audio_buffer.speech_stopped' });
      upstream.receive({ type: 'input_audio_buffer.committed', item_id: 'input' });
      upstream.receive({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'input', transcript: 'test input',
      });
      await vi.waitFor(() => expect(upstream.sent).toContainEqual({ type: 'response.create' }));
      const transcripts = client.sent.filter((event) => event.type === 'call.transcript');
      expect(transcripts).toEqual(collectFeedback
        ? [{ type: 'call.transcript', role: 'user', text: 'test input' }]
        : []);
      expect(JSON.stringify(log.mock.calls)).not.toContain('test input');
      client.receive({ type: 'call.end' });
    },
  );
});
