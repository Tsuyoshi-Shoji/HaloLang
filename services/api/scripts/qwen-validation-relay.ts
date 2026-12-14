import { createServer } from 'node:https';
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import { connectQwenProbe } from '../src/integrations/qwen-poc.js';
import { OpenAiClient } from '../src/integrations/openai-client.js';
import { loadPersonaConfig, resolveCallInstructions } from '../src/integrations/persona-config.js';
import { amazonTranscriptionStream, startQwenAudioTranscription } from '../src/integrations/qwen-transcription-poc.js';
import {
  attachQwenValidationRelay,
  QWEN_VALIDATION_CALL_PATH,
  QwenValidationRelay,
  subtitleMatchesSpeech,
  type QwenValidationLanguage,
} from '../src/integrations/qwen-validation-relay.js';
import { verifyDeviceToken } from '../src/security/device-token.js';

const transcribeLanguages: Readonly<Record<QwenValidationLanguage, 'ja-JP' | 'en-US' | 'zh-CN' | 'ko-KR'>> = {
  ja: 'ja-JP',
  en: 'en-US',
  'zh-Hans': 'zh-CN',
  ko: 'ko-KR',
};

/** 環境変数から読み取り、プロセス環境からは直ちに消去する。 */
function takeSecret(name: string): string {
  const value = process.env[name];
  delete process.env[name];
  if (!value || !value.trim() || /[\r\n]/.test(value)) {
    throw new Error(`${name} が設定されていません。README を参照してください。`);
  }
  return value.trim();
}

async function main(): Promise<void> {
  if (process.env.QWEN_VALIDATION_CONFIRM_REAL_AUDIO !== 'yes') {
    throw new Error('検証ユーザー本人の音声を Qwen・Amazon Transcribe・OpenAI へ送る確認が必要です。README を参照してください。');
  }
  const port = Number(process.env.QWEN_VALIDATION_PORT ?? '8444');
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) throw new Error('ポート番号が不正です。');
  // 件数・理由・所要時間だけを記録する（会話本文・音声・トークンは含めない）。
  const logPath = process.env.QWEN_VALIDATION_LOG_PATH;
  const pfxPath = takeSecret('TLS_PFX_PATH');
  const pfxPassword = takeSecret('TLS_PFX_PASSWORD');
  const workspace = takeSecret('QWEN_WORKSPACE');
  const qwenKey = takeSecret('QWEN_API_KEY');
  const openAiKey = takeSecret('OPENAI_API_KEY');
  const allowedSubject = takeSecret('VALIDATION_SUBJECT');
  const deviceTokenSecret = takeSecret('DEVICE_TOKEN_SECRET');
  const personas = await loadPersonaConfig();
  const moderation = new OpenAiClient(openAiKey, 15_000);
  const transcribe = new TranscribeStreamingClient({ region: 'ap-northeast-1', maxAttempts: 1 });
  const startTranscription = amazonTranscriptionStream(transcribe);
  const expectedSubject = Buffer.from(allowedSubject, 'utf8');

  const relay = new QwenValidationRelay({
    async authorize(accessToken) {
      let subject: string;
      try {
        subject = verifyDeviceToken(accessToken, deviceTokenSecret).deviceId;
      } catch {
        return false;
      }
      const actual = Buffer.from(subject, 'utf8');
      return actual.length === expectedSubject.length && timingSafeEqual(actual, expectedSubject);
    },
    connectUpstream: () => connectQwenProbe(workspace, 'ap-southeast-1', qwenKey),
    instructions: (request) => resolveCallInstructions(personas, request),
    startInspection({ language, signal }) {
      const transcription = startQwenAudioTranscription(
        transcribeLanguages[language], startTranscription, signal,
      );
      return {
        pushAudio: (audio) => transcription.push(audio),
        async finish(transcript) {
          const startedAt = Date.now();
          transcription.end();
          // 字幕の検査を文字起こしの完了待ちと並行して行う。
          const subtitleCheck = moderation.isFlagged([transcript]);
          subtitleCheck.catch(() => undefined);
          const spoken = await transcription.result;
          const transcribedAt = Date.now();
          if (signal.aborted) throw new Error('検査が中断されました。');
          const transcriptMatches = subtitleMatchesSpeech(transcript, spoken);
          // 文字起こしが字幕と一致する場合は同じ内容の再検査を省く。
          const [subtitleFlagged, spokenFlagged] = await Promise.all([
            subtitleCheck,
            transcriptMatches ? Promise.resolve(false) : moderation.isFlagged([spoken]),
          ]);
          return {
            flagged: subtitleFlagged || spokenFlagged,
            transcriptMatches,
            timingsMs: {
              transcriptionTailMs: transcribedAt - startedAt,
              moderationAfterTranscriptionMs: Date.now() - transcribedAt,
            },
          };
        },
      };
    },
    log: (event) => {
      const line = JSON.stringify({ at: new Date().toISOString(), ...event });
      console.log(line);
      if (!logPath) return;
      try {
        appendFileSync(logPath, `${line}\n`, 'utf8');
      } catch {
        // ログ書き込みの失敗で通話制御を止めない。
      }
    },
  });

  const server = createServer(
    { pfx: await readFile(pfxPath), passphrase: pfxPassword },
    (_request, response) => {
      response.writeHead(404, { 'Cache-Control': 'no-store' });
      response.end();
    },
  );
  attachQwenValidationRelay(server, relay);
  server.listen(port, '127.0.0.1', () => {
    console.log(JSON.stringify({ event: 'qwen_validation_relay_ready', host: '127.0.0.1', port, path: QWEN_VALIDATION_CALL_PATH }));
  });
  const close = () => {
    server.close();
    transcribe.destroy();
    process.exit(0);
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Qwen 検証中継を開始できませんでした。');
  process.exitCode = 1;
});
