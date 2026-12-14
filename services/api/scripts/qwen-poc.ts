import { open } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import { connectQwenProbe, QwenPocError, runQwenProbe } from '../src/integrations/qwen-poc.js';
import { OpenAiClient } from '../src/integrations/openai-client.js';
import { amazonTranscriptionStream, transcribeQwenPocAudio } from '../src/integrations/qwen-transcription-poc.js';

async function main(): Promise<void> {
  if (process.env.QWEN_POC_CONFIRM_SYNTHETIC !== 'yes') {
    throw new QwenPocError('合成された検証音声のみを使う確認が必要です。README を参照してください。');
  }
  const { QWEN_POC_PCM_PATH: path, QWEN_POC_WORKSPACE: workspace,
    QWEN_POC_REGION: region, QWEN_POC_API_KEY: key, QWEN_POC_VOICE: voice } = process.env;
  if (!path || !workspace || !region || !key || !voice) {
    throw new QwenPocError('Qwen PoC の設定が不足しています。README を参照してください。');
  }
  const file = await open(path, 'r');
  let audio: Buffer;
  try {
    const data = Buffer.alloc(320_001);
    let bytesRead = 0;
    while (bytesRead < data.length) {
      const read = await file.read(data, bytesRead, data.length - bytesRead, bytesRead);
      if (read.bytesRead === 0) break;
      bytesRead += read.bytesRead;
    }
    if (bytesRead === 0 || bytesRead > 320_000 || bytesRead % 2 !== 0 ||
        data.subarray(0, 4).toString('ascii') === 'RIFF') {
      throw new QwenPocError('検証用音声は WAV ではなく16kHz・16bit・mono の raw PCM で最大10秒にしてください。');
    }
    audio = data.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
  const inspect = process.env.QWEN_POC_CONFIRM_TRANSCRIPTION === 'yes';
  if (process.env.QWEN_POC_CONFIRM_TRANSCRIPTION && !inspect) {
    throw new QwenPocError('文字起こし検証の確認値は yes を指定してください。');
  }
  const language = process.env.QWEN_POC_LANGUAGE;
  const openAiKey = process.env.OPENAI_API_KEY;
  if (inspect && ((!openAiKey || !openAiKey.trim()) ||
      (language !== 'ja-JP' && language !== 'en-US' && language !== 'zh-CN' && language !== 'ko-KR'))) {
    throw new QwenPocError('文字起こし検証には言語と OpenAI の検証用キーが必要です。');
  }
  const socket = connectQwenProbe(workspace, region, key);
  const transcribe = inspect ? new TranscribeStreamingClient({ region: 'ap-northeast-1', maxAttempts: 1 }) : undefined;
  try {
    const result = await runQwenProbe(socket, audio, voice, inspect ? 90_000 : 45_000,
      transcribe && openAiKey && language &&
      (language === 'ja-JP' || language === 'en-US' || language === 'zh-CN' || language === 'ko-KR')
        ? async (outputAudio, providerTranscript, signal) => {
          const started = performance.now();
          const spokenTranscript = await transcribeQwenPocAudio(
            outputAudio, language, amazonTranscriptionStream(transcribe), 30_000, signal,
          );
          if (signal.aborted) throw new QwenPocError('Qwen 音声の検証が中断されました。');
          const moderationBlocked = await new OpenAiClient(openAiKey).isFlagged([
            providerTranscript, spokenTranscript,
          ]);
          return {
            transcriptMatch: providerTranscript.normalize('NFC') === spokenTranscript.normalize('NFC'),
            moderationBlocked,
            inspectionDurationMs: performance.now() - started,
          };
        } : undefined,
    );
    console.log(JSON.stringify(result, null, 2));
    console.log('未承認音声は破棄しました。初回音声の到着時間は安全性検査後の再生遅延ではありません。');
  } finally {
    transcribe?.destroy();
    audio.fill(0);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof QwenPocError
    ? error.message
    : 'Qwen PoC に失敗しました。検証用ファイルと接続環境を確認してください。');
  process.exitCode = 1;
});
