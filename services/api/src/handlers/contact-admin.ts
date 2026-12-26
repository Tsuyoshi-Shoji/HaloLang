import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { isContactUuid } from '../domain/contact.js';

export interface ContactAdminStore {
  list(actor: string, cursor?: string): Promise<unknown>;
  detail(caseNumber: string, actor: string): Promise<unknown>;
  update(caseNumber: string, actor: string, state: 'reviewed' | 'in_progress' | 'completed', expectedRevision: string): Promise<void>;
  remove(caseNumber: string, actor: string): Promise<void>;
  complete(caseNumber: string, actor: string, result: 'completed' | 'unable_to_verify'): Promise<void>;
  discloseDevice?(caseNumber: string, actor: string): Promise<unknown>;
  holdPurchaseDeletion?(caseNumber: string, actor: string, expectedRevision: string): Promise<void>;
  purchaseDeletionGuidance?(caseNumber: string, actor: string): Promise<unknown>;
}

export class ContactAdminConflict extends Error {}

export function contactAdminVerifier(
  issuer: string,
  clientId: string,
  keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)),
) {
  return async (token: string): Promise<string | undefined> => {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience: clientId, algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp'], maxTokenAge: '15m',
    });
    if (payload.token_use !== 'id' || !Array.isArray(payload['cognito:groups']) ||
        !payload['cognito:groups'].includes('contact-admin') ||
        payload['cognito:groups'].includes('sales-admin') ||
        payload['cognito:groups'].includes('cost-guard-admin') ||
        typeof payload.sub !== 'string' || !isContactUuid(payload.sub)) return undefined;
    return payload.sub;
  };
}

export function createContactAdmin(
  store: ContactAdminStore,
  verify: (token: string) => Promise<string | undefined>,
) {
  return async (request: {
    method: string; path: string; body: string; authorization?: string; cursor?: string;
  }): Promise<{ statusCode: number; body: string; headers: Record<string, string> }> => {
    const response = (statusCode: number, body: unknown) => ({
      statusCode, body: JSON.stringify(body), headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
    });
    const bearer = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.authorization ?? '');
    if (!bearer?.[1]) return response(401, { error: 'UNAUTHENTICATED' });
    let actor: string | undefined;
    try { actor = await verify(bearer[1]); } catch { return response(401, { error: 'UNAUTHENTICATED' }); }
    if (!actor) return response(401, { error: 'UNAUTHENTICATED' });
    if (request.method === 'GET' && request.path === '/v1/admin/contacts') {
      try {
        if (request.cursor && (request.cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(request.cursor))) {
          return response(400, { error: 'INVALID_REQUEST' });
        }
        return response(200, await store.list(actor, request.cursor));
      } catch {
        return response(503, { error: 'UNAVAILABLE' });
      }
    }
    const match = /^\/v1\/admin\/contacts\/([0-9a-f-]+)(\/complete|\/status|\/device|\/purchase-deletion-hold|\/purchase-deletion-guidance)?$/i.exec(request.path);
    if (!match?.[1] || !isContactUuid(match[1])) return response(404, { error: 'NOT_FOUND' });
    const caseNumber = match[1].toLowerCase();
    try {
      if (request.method === 'GET' && !match[2]) return response(200, await store.detail(caseNumber, actor));
      if (request.method === 'GET' && match[2] === '/device') {
        if (!store.discloseDevice) return response(503, { error: 'UNAVAILABLE' });
        return response(200, await store.discloseDevice(caseNumber, actor));
      }
      if (request.method === 'GET' && match[2] === '/purchase-deletion-guidance') {
        if (!store.purchaseDeletionGuidance) return response(503, { error: 'UNAVAILABLE' });
        return response(200, await store.purchaseDeletionGuidance(caseNumber, actor));
      }
      if (request.method === 'POST' && match[2] === '/purchase-deletion-hold') {
        if (!store.holdPurchaseDeletion) return response(503, { error: 'UNAVAILABLE' });
        if (Buffer.byteLength(request.body, 'utf8') > 1024) return response(413, { error: 'PAYLOAD_TOO_LARGE' });
        let payload: unknown;
        try { payload = JSON.parse(request.body); } catch { return response(400, { error: 'INVALID_REQUEST' }); }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
            Object.keys(payload).length !== 2 || !('expectedRevision' in payload) ||
            !('deletionRequested' in payload) || payload.deletionRequested !== true ||
            typeof payload.expectedRevision !== 'string' || !isContactUuid(payload.expectedRevision)) {
          return response(400, { error: 'INVALID_REQUEST' });
        }
        await store.holdPurchaseDeletion(caseNumber, actor, payload.expectedRevision);
        return response(200, { status: 'pending_review' });
      }
      if (request.method === 'DELETE' && !match[2]) {
        await store.remove(caseNumber, actor);
        return response(200, { status: 'deleted' });
      }
      if (request.method === 'POST' && match[2] === '/status') {
        if (Buffer.byteLength(request.body, 'utf8') > 1024) return response(413, { error: 'PAYLOAD_TOO_LARGE' });
        let payload: unknown;
        try { payload = JSON.parse(request.body); } catch { return response(400, { error: 'INVALID_REQUEST' }); }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
            Object.keys(payload).length !== 2 || !('state' in payload) || !('expectedRevision' in payload) ||
            (payload.state !== 'reviewed' && payload.state !== 'in_progress' && payload.state !== 'completed') ||
            typeof payload.expectedRevision !== 'string' || !isContactUuid(payload.expectedRevision)) {
          return response(400, { error: 'INVALID_REQUEST' });
        }
        await store.update(caseNumber, actor, payload.state, payload.expectedRevision);
        return response(200, { status: payload.state });
      }
      if (request.method === 'POST' && match[2] === '/complete') {
        if (Buffer.byteLength(request.body, 'utf8') > 1024) return response(413, { error: 'PAYLOAD_TOO_LARGE' });
        let payload: unknown;
        try { payload = JSON.parse(request.body); } catch { return response(400, { error: 'INVALID_REQUEST' }); }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
            Object.keys(payload).length !== 1 || !('result' in payload) ||
            (payload.result !== 'completed' && payload.result !== 'unable_to_verify')) {
          return response(400, { error: 'INVALID_REQUEST' });
        }
        await store.complete(caseNumber, actor, payload.result);
        return response(200, { status: 'completed' });
      }
      return response(404, { error: 'NOT_FOUND' });
    } catch (error) {
      if (error instanceof ContactAdminConflict) return response(409, { error: 'STATE_CHANGED' });
      return response(503, { error: 'UNAVAILABLE' });
    }
  };
}
