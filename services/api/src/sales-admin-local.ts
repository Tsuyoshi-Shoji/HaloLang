import type { IncomingMessage, ServerResponse } from 'node:http';

type Settings = {
  readonly origin: string;
  readonly apiUrl: string;
  readonly userPoolId: string;
  readonly clientId: string;
};

export function validSalesAdminSettings(apiUrl: string, userPoolId: string, clientId: string): boolean {
  try {
    const url = new URL(apiUrl);
    return url.protocol === 'https:' &&
      /^[a-z0-9]+\.execute-api\.ap-northeast-1\.amazonaws\.com$/.test(url.hostname) &&
      url.pathname === '/api' && !url.port && !url.username && !url.password &&
      !url.search && !url.hash &&
      /^ap-northeast-1_[A-Za-z0-9]+$/.test(userPoolId) &&
      /^[a-z0-9]{1,128}$/.test(clientId);
  } catch {
    return false;
  }
}

export function createLocalSalesAdmin(
  settings: Settings,
  page: string,
  script: string,
  send: typeof fetch = fetch,
) {
  const allowed = new Set(['/v1/admin/sales', '/v1/admin/sales/audit']);
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://cognito-idp.ap-northeast-1.amazonaws.com; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    const host = new URL(settings.origin).host;
    if (request.headers.host !== host) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === 'GET' && request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
      return;
    }
    if (request.method === 'GET' && request.url === '/app.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(script);
      return;
    }
    if (request.method === 'GET' && request.url === '/config') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        userPoolId: settings.userPoolId, clientId: settings.clientId,
      }));
      return;
    }
    const path = request.url?.startsWith('/proxy/') ? request.url.slice('/proxy'.length) : '';
    const method = request.method;
    const authorized = /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(
      request.headers.authorization ?? '',
    );
    const sameOrigin = request.headers.origin === settings.origin ||
      (request.headers.origin === undefined && request.headers['sec-fetch-site'] === 'same-origin');
    if (!sameOrigin || request.headers['x-halo-admin'] !== '1' || !allowed.has(path) || !authorized ||
        (method !== 'GET' && method !== 'POST') ||
        (method === 'POST' && path !== '/v1/admin/sales')) {
      response.writeHead(403).end();
      return;
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 1024) {
        response.writeHead(413).end();
        return;
      }
      chunks.push(buffer);
    }
    try {
      const upstream = await send(`${settings.apiUrl}${path}`, {
        method,
        redirect: 'error',
        headers: {
          Authorization: request.headers.authorization ?? '',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(method === 'POST' ? { body: Buffer.concat(chunks).toString('utf8') } : {}),
        signal: AbortSignal.timeout(15_000),
      });
      const body: Uint8Array[] = [];
      let received = 0;
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          received += chunk.byteLength;
          if (received > 64 * 1024) {
            response.writeHead(502).end();
            return;
          }
          body.push(chunk);
        }
      }
      response.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(Buffer.concat(body));
    } catch {
      response.writeHead(502, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ error: 'UPSTREAM_UNAVAILABLE' }));
    }
  };
}
