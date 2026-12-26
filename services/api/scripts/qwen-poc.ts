import { open } from 'node:fs/promises';
import { connectQwenProbe, QwenPocError, runQwenProbe } from '../src/integrations/qwen-poc.js';
import { OpenAiClient } from '../src/integrations/openai-client.js';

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
  const language = process.env.QWEN_POC_LANGUAGE;
  const openAiKey = process.env.OPENAI_API_KEY;
  if (!openAiKey?.trim() ||
      (language !== 'ja' && language !== 'en' && language !== 'zh-Hans' && language !== 'ko')) {
    throw new QwenPocError('安全性検査には対象言語と OpenAI の検証用キーが必要です。');
  }
  const socket = connectQwenProbe(workspace, region, key);
  try {
    const moderation = new OpenAiClient(openAiKey);
    const result = await runQwenProbe(
      socket,
      audio,
      voice,
      (transcript) => moderation.isFlagged([transcript]),
      90_000,
    );
    console.log(JSON.stringify({ language, ...result }, null, 2));
    console.log('検査済みの数値だけを表示しました。応答音声・文字起こしは破棄しています。');
  } finally {
    audio.fill(0);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof QwenPocError
    ? error.message
    : 'Qwen PoC に失敗しました。検証用ファイルと接続環境を確認してください。');
  process.exitCode = 1;
});
