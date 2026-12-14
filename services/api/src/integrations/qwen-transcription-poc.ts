import {
  StartStreamTranscriptionCommand,
  type StartStreamTranscriptionCommandInput,
  type TranscriptResultStream,
  type TranscribeStreamingClient,
} from '@aws-sdk/client-transcribe-streaming';

type Language = 'ja-JP' | 'en-US' | 'zh-CN' | 'ko-KR';
type StartStream = (
  input: StartStreamTranscriptionCommandInput,
  signal: AbortSignal,
) => Promise<AsyncIterable<TranscriptResultStream>>;

const sampleRate = 24_000;
const chunkBytes = 4_800;
const maxAudioBytes = sampleRate * 2 * 30;
const maxTranscriptLength = 4_000;

export class QwenTranscriptionPocError extends Error {}

export function amazonTranscriptionStream(client: TranscribeStreamingClient): StartStream {
  return async (input, signal) => {
    const response = await client.send(
      new StartStreamTranscriptionCommand(input),
      { abortSignal: signal },
    );
    if (!response.TranscriptResultStream) {
      throw new QwenTranscriptionPocError('文字起こしの応答が不完全です。');
    }
    return response.TranscriptResultStream;
  };
}

export async function transcribeQwenPocAudio(
  audio: Uint8Array,
  language: Language,
  startStream: StartStream,
  timeoutMs = 30_000,
  signal?: AbortSignal,
): Promise<string> {
  if (audio.length === 0 || audio.length > maxAudioBytes || audio.length % 2 !== 0 ||
      !['ja-JP', 'en-US', 'zh-CN', 'ko-KR'].includes(language) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new QwenTranscriptionPocError('文字起こし用の音声または設定が不正です。');
  }
  if (signal?.aborted) {
    throw new QwenTranscriptionPocError('文字起こしが中断されました。');
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const transcription = startQwenAudioTranscription(language, startStream, controller.signal);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  transcription.push(audio);
  transcription.end();
  try {
    return await transcription.result;
  } catch (error) {
    if (timedOut) throw new QwenTranscriptionPocError('文字起こしがタイムアウトしました。');
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.abort();
  }
}

export interface QwenAudioTranscription {
  /** 24kHz・16bit・mono の PCM を到着順に渡す。 */
  push(audio: Uint8Array): void;
  /** 音声の終わりを通知する。確定結果は result で受け取る。 */
  end(): void;
  readonly result: Promise<string>;
}

/**
 * 音声の到着と並行して文字起こしを進める。
 * 応答の生成中から送り始め、生成完了から確定結果までの待ち時間を短くする。
 */
export function startQwenAudioTranscription(
  language: Language,
  startStream: StartStream,
  signal: AbortSignal,
): QwenAudioTranscription {
  const controller = new AbortController();
  const queue: Uint8Array[] = [];
  let ended = false;
  let total = 0;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  controller.signal.addEventListener('abort', notify, { once: true });

  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(new QwenTranscriptionPocError('文字起こしが中断されました。'));
    if (controller.signal.aborted) fail();
    else controller.signal.addEventListener('abort', fail, { once: true });
  });

  async function* audioEvents() {
    while (!controller.signal.aborted) {
      const next = queue.shift();
      if (next) {
        yield { AudioEvent: { AudioChunk: next } };
        continue;
      }
      if (ended) return;
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  }

  async function run(): Promise<string> {
    if (!['ja-JP', 'en-US', 'zh-CN', 'ko-KR'].includes(language) || signal.aborted) {
      throw new QwenTranscriptionPocError('文字起こし用の音声または設定が不正です。');
    }
    try {
      const transcript = await Promise.race([
        readTranscript(startStream, {
          LanguageCode: language,
          MediaEncoding: 'pcm',
          MediaSampleRateHertz: sampleRate,
          AudioStream: audioEvents(),
        }, controller.signal),
        aborted,
      ]);
      if (total === 0) throw new QwenTranscriptionPocError('文字起こし用の音声または設定が不正です。');
      return transcript;
    } catch (error) {
      if (error instanceof QwenTranscriptionPocError) throw error;
      throw new QwenTranscriptionPocError('文字起こしサービスを利用できません。');
    } finally {
      signal.removeEventListener('abort', abort);
      controller.abort();
      queue.length = 0;
    }
  }

  const result = run();
  // 呼び出し側が result を待つ前に失敗しても、未処理の拒否として扱わない。
  result.catch(() => undefined);
  aborted.catch(() => undefined);

  return {
    push(audio) {
      if (ended || controller.signal.aborted || audio.length === 0) return;
      if (audio.length % 2 !== 0 || total + audio.length > maxAudioBytes) {
        controller.abort();
        return;
      }
      total += audio.length;
      for (let offset = 0; offset < audio.length; offset += chunkBytes) {
        queue.push(audio.subarray(offset, offset + chunkBytes));
      }
      notify();
    },
    end() {
      ended = true;
      notify();
    },
    result,
  };
}

async function readTranscript(
  startStream: StartStream,
  input: StartStreamTranscriptionCommandInput,
  signal: AbortSignal,
): Promise<string> {
  const stream = await startStream(input, signal);
  const parts: string[] = [];
  const ids = new Set<string>();
  let length = 0;
  let previousStart = -1;
  for await (const event of stream) {
    if (!event.TranscriptEvent?.Transcript?.Results) {
      throw new QwenTranscriptionPocError('文字起こしの応答が不正です。');
    }
    for (const result of event.TranscriptEvent.Transcript.Results) {
      if (result.IsPartial === true) continue;
      const text = result.Alternatives?.[0]?.Transcript;
      if (result.IsPartial !== false || !result.ResultId || ids.has(result.ResultId) ||
          typeof result.StartTime !== 'number' || !Number.isFinite(result.StartTime) ||
          result.StartTime < previousStart || typeof text !== 'string' || !text.trim()) {
        throw new QwenTranscriptionPocError('文字起こしの確定結果が不正です。');
      }
      ids.add(result.ResultId);
      previousStart = result.StartTime;
      length += text.length;
      if (length > maxTranscriptLength) {
        throw new QwenTranscriptionPocError('文字起こしが上限を超えました。');
      }
      parts.push(text);
    }
  }
  if (parts.length === 0) {
    throw new QwenTranscriptionPocError('文字起こし結果がありません。');
  }
  return parts.join(' ');
}
