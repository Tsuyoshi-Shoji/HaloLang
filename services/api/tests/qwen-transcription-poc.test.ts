import { describe, expect, it, vi } from 'vitest';
import type { StartStreamTranscriptionCommandInput, TranscriptResultStream } from '@aws-sdk/client-transcribe-streaming';
import { startQwenAudioTranscription, transcribeQwenPocAudio } from '../src/integrations/qwen-transcription-poc.js';

function events(...values: TranscriptResultStream[]): AsyncIterable<TranscriptResultStream> {
  return (async function* () {
    yield* values;
  })();
}

describe('Qwen 音声の文字起こし PoC', () => {
  it('24kHz PCM を分割し、確定した結果のみを返す', async () => {
    const chunks: Uint8Array[] = [];
    const start = async (input: StartStreamTranscriptionCommandInput) => {
      expect(input.LanguageCode).toBe('ja-JP');
      expect(input.MediaEncoding).toBe('pcm');
      expect(input.MediaSampleRateHertz).toBe(24_000);
      if (!input.AudioStream) throw new Error('音声がありません。');
      for await (const event of input.AudioStream) {
        if (event.AudioEvent?.AudioChunk) chunks.push(event.AudioEvent.AudioChunk);
      }
      return events({ TranscriptEvent: { Transcript: { Results: [
        { IsPartial: true },
        { IsPartial: false, ResultId: '1', StartTime: 0, Alternatives: [{ Transcript: 'こんにちは。' }] },
      ] } } });
    };
    const audio = new Uint8Array(4_802);
    expect(await transcribeQwenPocAudio(audio, 'ja-JP', start)).toBe('こんにちは。');
    expect(chunks.map((chunk) => chunk.length)).toEqual([4_800, 2]);
  });

  it('不完全・重複した確定結果や空の音声を拒否する', async () => {
    const final = { IsPartial: false, ResultId: '1', StartTime: 0, Alternatives: [{ Transcript: 'hello' }] };
    for (const results of [[], [final, final], [{ IsPartial: false }]]) {
      const start = async () => events({ TranscriptEvent: { Transcript: { Results: results } } });
      await expect(transcribeQwenPocAudio(new Uint8Array(2), 'en-US', start)).rejects.toThrow();
    }
    await expect(transcribeQwenPocAudio(new Uint8Array(0), 'en-US', async () => events())).rejects.toThrow();
  });

  it('応答が止まった場合はタイムアウトして中断する', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const start = async (_input: StartStreamTranscriptionCommandInput, requestSignal: AbortSignal) => {
        signal = requestSignal;
        return new Promise<AsyncIterable<TranscriptResultStream>>(() => {});
      };
      const result = transcribeQwenPocAudio(new Uint8Array(2), 'ko-KR', start, 100);
      const rejection = expect(result).rejects.toThrow('タイムアウト');
      await vi.advanceTimersByTimeAsync(100);
      await rejection;
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('音声の到着中から送信を始め、終了通知後に確定結果を返す', async () => {
    const chunks: number[] = [];
    let firstChunk: () => void = () => {};
    const received = new Promise<void>((resolve) => { firstChunk = resolve; });
    const start = async (input: StartStreamTranscriptionCommandInput) => {
      if (!input.AudioStream) throw new Error('音声がありません。');
      for await (const event of input.AudioStream) {
        if (event.AudioEvent?.AudioChunk) {
          chunks.push(event.AudioEvent.AudioChunk.length);
          firstChunk();
        }
      }
      return events({ TranscriptEvent: { Transcript: { Results: [
        { IsPartial: false, ResultId: '1', StartTime: 0, Alternatives: [{ Transcript: 'hello' }] },
      ] } } });
    };
    const transcription = startQwenAudioTranscription('en-US', start, new AbortController().signal);
    transcription.push(new Uint8Array(6_000));
    await received;
    expect(chunks).toEqual([4_800]);
    transcription.push(new Uint8Array(2));
    transcription.end();
    expect(await transcription.result).toBe('hello');
    expect(chunks).toEqual([4_800, 1_200, 2]);
  });

  it('外部中断時は文字起こし要求も中断する', async () => {
    const controller = new AbortController();
    let requestSignal: AbortSignal | undefined;
    const start = async (_input: StartStreamTranscriptionCommandInput, signal: AbortSignal) => {
      requestSignal = signal;
      return new Promise<AsyncIterable<TranscriptResultStream>>(() => {});
    };
    const result = transcribeQwenPocAudio(new Uint8Array(2), 'zh-CN', start, 30_000, controller.signal);
    controller.abort();
    await expect(result).rejects.toThrow('中断');
    expect(requestSignal?.aborted).toBe(true);
  });
});
