import { performance } from 'node:perf_hooks';
import { open } from 'node:fs/promises';
import { TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import {
  amazonTranscriptionStream,
  QwenTranscriptionPocError,
  transcribeQwenPocAudio,
} from '../src/integrations/qwen-transcription-poc.js';

async function main(): Promise<void> {
  const { QWEN_TRANSCRIPTION_POC_CONFIRM_SYNTHETIC: confirmed,
    QWEN_TRANSCRIPTION_POC_PCM_PATH: path,
    QWEN_TRANSCRIPTION_POC_LANGUAGE: language } = process.env;
  if (confirmed !== 'yes' || !path ||
      (language !== 'ja-JP' && language !== 'en-US' &&
       language !== 'zh-CN' && language !== 'ko-KR')) {
    throw new QwenTranscriptionPocError('合成音声の確認、入力ファイル、言語を指定してください。');
  }
  const file = await open(path, 'r');
  const audio = Buffer.alloc(1_440_001);
  let bytesRead = 0;
  try {
    while (bytesRead < audio.length) {
      const read = await file.read(audio, bytesRead, audio.length - bytesRead, bytesRead);
      if (read.bytesRead === 0) break;
      bytesRead += read.bytesRead;
    }
  } finally {
    await file.close();
  }
  if (bytesRead === 0 || bytesRead > 1_440_000 || bytesRead % 2 !== 0 ||
      audio.subarray(0, 4).toString('ascii') === 'RIFF') {
    audio.fill(0);
    throw new QwenTranscriptionPocError('24kHz・16bit・mono の raw PCM を30秒以内で指定してください。');
  }

  const client = new TranscribeStreamingClient({ region: 'ap-northeast-1', maxAttempts: 1 });
  try {
    const started = performance.now();
    const transcript = await transcribeQwenPocAudio(
      audio.subarray(0, bytesRead), language, amazonTranscriptionStream(client),
    );
    console.log(JSON.stringify({
      inputDurationMs: bytesRead / 48,
      transcriptionDurationMs: performance.now() - started,
      transcriptCharacters: [...transcript].length,
    }));
    console.log('文字起こし本文・音声は表示・保存・再生していません。');
  } finally {
    client.destroy();
    audio.fill(0);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof QwenTranscriptionPocError
    ? error.message
    : '文字起こし PoC に失敗しました。入力と検証環境を確認してください。');
  process.exitCode = 1;
});
