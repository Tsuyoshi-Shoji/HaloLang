import { createServer } from 'node:https';
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { connectQwenProbe } from '../src/integrations/qwen-poc.js';
import { OpenAiClient } from '../src/integrations/openai-client.js';
import { loadPersonaConfig, resolveCallInstructions } from '../src/integrations/persona-config.js';
import {
  attachQwenValidationRelay,
  QWEN_VALIDATION_CALL_PATH,
  QwenValidationRelay,
} from '../src/integrations/qwen-validation-relay.js';
import { verifyDeviceToken } from '../src/security/device-token.js';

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
    throw new Error('検証ユーザー本人の音声を Qwen へ送信し、文字起こしと応答文を OpenAI Moderation で検査する確認が必要です。README を参照してください。');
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
    moderateInput: (transcript) => moderation.isFlagged([transcript]),
    startInspection({ signal }) {
      return {
        async finish(transcript) {
          if (signal.aborted) throw new Error('検査が中断されました。');
          const startedAt = Date.now();
          const flagged = await moderation.isFlagged([transcript]);
          if (signal.aborted) throw new Error('検査が中断されました。');
          return {
            flagged,
            timingsMs: { outputModerationMs: Date.now() - startedAt },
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
    process.exit(0);
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Qwen 検証中継を開始できませんでした。');
  process.exitCode = 1;
});
