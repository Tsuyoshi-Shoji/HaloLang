import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { RealtimeCallControl } from '../src/integrations/realtime-call-control.js';

const key = process.env.HALOLANG_WEBRTC_PROBE_API_KEY;
if (!key) throw new Error('検証専用の HALOLANG_WEBRTC_PROBE_API_KEY が必要です。');
const control = new RealtimeCallControl(key);
const page = readFileSync(join(__dirname, 'webrtc-probe.html'));
const ticket = randomBytes(32).toString('hex');
let origin: string;
let used = false;
let callId: string | undefined;
let stopping: Promise<void> | undefined;

function stopCall(): Promise<void> {
  if (!callId) return Promise.resolve();
  const id = callId;
  return stopping ??= control.hangup(id).then(() => {
    callId = undefined;
    console.log('プロバイダーが停止を受け付けました。端末側の切断と利用量は別に確認してください。');
  }).catch(() => {
    stopping = undefined;
    process.exitCode = 1;
    console.error('停止受付を確認できません。検証プロジェクトで通話と請求を確認してください。');
  });
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'microphone=(), camera=()');
  if (`http://${req.headers.host}` !== origin) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
    return;
  }
  if (req.method !== 'POST' || req.url !== '/offer' || req.headers.origin !== origin ||
      req.headers.authorization !== `Bearer ${ticket}` || used) {
    res.writeHead(403).end();
    return;
  }
  used = true;
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) { res.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const offer = Buffer.concat(chunks).toString('utf8');
    if (!offer.startsWith('v=0')) { res.writeHead(400).end(); return; }
    const call = await control.createProbeCall(offer);
    callId = call.callId;
    // ブラウザーの終了通知やマイク権限に依存せず、サーバーから停止する。
    setTimeout(() => { void stopCall(); }, 20_000);
    res.writeHead(200, { 'Content-Type': 'application/sdp' }).end(call.answer);
  } catch {
    process.exitCode = 1;
    console.error('通話開始を確認できません。自動再送せず、検証環境で孤立セッションを確認してください。');
    res.writeHead(502).end();
  }
});
server.requestTimeout = 12_000;
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('検証サーバーを開始できません。');
  origin = `http://127.0.0.1:${address.port}`;
  console.log(`検証端末で開いてください（1回限り・共有禁止）: ${origin}/#${ticket}`);
  setTimeout(() => { server.close(); void stopCall(); }, 90_000).unref();
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { server.close(); void stopCall(); });
}
