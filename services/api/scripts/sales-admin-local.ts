import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { build } from 'esbuild';
import { createLocalSalesAdmin, validSalesAdminSettings } from '../src/sales-admin-local.js';

async function main(): Promise<void> {
  const { SALES_ADMIN_API_URL: apiUrl, SALES_ADMIN_USER_POOL_ID: userPoolId,
    SALES_ADMIN_CLIENT_ID: clientId, TLS_PFX_PATH: certificatePath,
    TLS_PFX_PASSWORD: certificatePassword } = process.env;
  if (!apiUrl || !userPoolId || !clientId || !certificatePath || !certificatePassword ||
      !validSalesAdminSettings(apiUrl, userPoolId, clientId)) {
    throw new Error('管理画面の接続先または HTTPS 証明書の設定が不正です。');
  }
  const page = await readFile(join(__dirname, 'sales-admin-local.html'), 'utf8');
  const result = await build({
    entryPoints: [join(__dirname, 'sales-admin-local-browser.ts')],
    bundle: true, platform: 'browser', write: false, format: 'iife',
  });
  const script = result.outputFiles[0]?.text;
  if (!script) throw new Error('管理画面のスクリプトを生成できません。');
  const pfx = await readFile(certificatePath);
  let handler: ReturnType<typeof createLocalSalesAdmin>;
  const server = createServer({ pfx, passphrase: certificatePassword }, (request, response) => {
    void handler(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  server.requestTimeout = 15_000;
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('管理画面を起動できません。');
    const origin = `https://localhost:${address.port}`;
    handler = createLocalSalesAdmin({ origin, apiUrl, userPoolId, clientId }, page, script);
    console.info(`管理画面: ${origin}`);
  });
}

main().catch(() => {
  console.error('管理画面を起動できません。接続設定と HTTPS 証明書を確認してください。');
  process.exitCode = 1;
});
