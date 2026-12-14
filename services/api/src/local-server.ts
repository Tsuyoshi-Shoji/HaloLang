import { createServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { createApiRuntime } from './integrations/api-runtime.js';
import { attachRealtimeCallRelay } from './integrations/realtime-call-relay.js';
import type { ApiRequest } from './handlers/chat-api.js';

const port = Number(process.env.PORT ?? '8443');
const host = '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('Local API port is invalid.');
}

function requiredPath(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('Local HTTPS certificate paths are required.');
  return value;
}
const certificatePath = requiredPath('TLS_PFX_PATH');
const certificatePassword = process.env.TLS_PFX_PASSWORD;
if (!certificatePassword) {
  throw new Error('Local HTTPS certificate password is required.');
}

async function main(): Promise<void> {
  const runtime = await createApiRuntime();
  const pfx = await readFile(certificatePath);
  const server = createServer(
    { pfx, passphrase: certificatePassword },
    (incoming, outgoing) => {
      void (async () => {
        const chunks: Buffer[] = [];
        let bodySize = 0;
        for await (const chunk of incoming) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bodySize += buffer.length;
          if (bodySize > 65_536) {
            outgoing.writeHead(413, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            });
            outgoing.end(
              '{"error":{"code":"PAYLOAD_TOO_LARGE","message":"リクエストが大きすぎます。"}}',
            );
            return;
          }
          chunks.push(buffer);
        }

        const url = new URL(incoming.url ?? '/', `https://${host}:${port}`);
        const request: ApiRequest = {
          method: incoming.method ?? 'GET',
          path: url.pathname,
          headers: incoming.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          sourceIp: incoming.socket.remoteAddress ?? '',
        };
        const result = await runtime.api.handle(request);
        outgoing.writeHead(result.statusCode, result.headers);
        if (typeof result.body === 'string') {
          outgoing.end(result.body);
          return;
        }
        for await (const chunk of result.body) {
          if (!outgoing.write(chunk)) {
            await new Promise<void>((resolve, reject) => {
              outgoing.once('drain', resolve);
              outgoing.once('error', reject);
            });
          }
        }
        outgoing.end();
      })().catch(() => {
        if (outgoing.headersSent) {
          outgoing.destroy();
          return;
        }
        outgoing.writeHead(503, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        outgoing.end(
          '{"error":{"code":"SERVICE_UNAVAILABLE","message":"サービスを利用できません。"}}',
        );
      });
    },
  );
  if (runtime.realtimeCall) {
    attachRealtimeCallRelay(server, runtime.realtimeCall);
  } else {
    server.on('upgrade', (_request, socket) => socket.destroy());
  }

  server.listen(port, host, () => {
    console.log(JSON.stringify({ event: 'local_api_ready', host, port }));
  });
}

void main();
