import { ApiError, errors } from '../domain/api-error.js';
import { parseCallIdempotencyKey, parseCallRequest } from '../domain/call-request.js';
import type { PersonaConfig } from '../integrations/persona-config.js';
import type { RealtimeCallControl } from '../integrations/realtime-call-control.js';
import type { ValidationCallRepository } from '../repositories/validation-call-repository.js';

export interface ValidationCallApiRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: string;
  readonly subject?: string;
}

export interface ValidationCallApiResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

interface Dependencies {
  readonly allowedSubject: string;
  readonly repository: Pick<ValidationCallRepository,
    'reserve' | 'get' | 'isBlocked' | 'attachProvider' | 'requestStop' | 'recordStopTarget' | 'markStopAccepted' | 'markUncertain'>;
  readonly provider: Pick<RealtimeCallControl, 'createCall' | 'hangup'>;
  readonly config: PersonaConfig;
  readonly startMonitor: (id: string) => Promise<void>;
  readonly wait: (ms: number) => Promise<void>;
  readonly startEnabled?: boolean;
}

function response(statusCode: number, body: object): ValidationCallApiResponse {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
    body: JSON.stringify(body),
  };
}

function header(headers: ValidationCallApiRequest['headers'], name: string): string | undefined {
  const key = Object.keys(headers).find((key) => key.toLowerCase() === name);
  return key ? headers[key] : undefined;
}

export function createValidationCallApi(deps: Dependencies) {
  async function handle(request: ValidationCallApiRequest): Promise<ValidationCallApiResponse> {
    try {
      if (!request.subject) throw errors.unauthenticated();
      if (request.subject !== deps.allowedSubject) throw errors.notAvailable();
      if (await deps.repository.isBlocked(request.subject)) throw errors.notAvailable();
      if (request.method === 'GET' && request.path === '/v1/validation/call-access') {
        if (deps.startEnabled !== true) throw errors.notAvailable();
        return response(200, { allowed: true });
      }
      if (request.method === 'POST' && request.path === '/v1/calls/sessions') {
        if (deps.startEnabled !== true) throw errors.notAvailable();
        if (header(request.headers, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          throw errors.validation();
        }
        if (Buffer.byteLength(request.body, 'utf8') > 300 * 1024) throw errors.tooLarge();
        let body: unknown;
        try {
          body = JSON.parse(request.body);
        } catch {
          throw errors.validation();
        }
        const call = parseCallRequest(body);
        const idempotencyKey = parseCallIdempotencyKey(header(request.headers, 'idempotency-key'));
        const reservation = await deps.repository.reserve(request.subject, idempotencyKey, call);
        let providerCallId: string | undefined;
        try {
          const created = await deps.provider.createCall(call.offerSdp, call, deps.config);
          providerCallId = created.callId;
          await deps.repository.attachProvider(reservation.id, providerCallId);
          await deps.startMonitor(reservation.id);
          for (let attempt = 0; attempt < 16; attempt++) {
            const current = await deps.repository.get(reservation.id);
            if (!current || current.owner !== request.subject) throw errors.unavailable();
            if (current.phase === 'monitoring' && current.expiresAt > Math.floor(Date.now() / 1000)) {
              return response(201, {
                sessionId: current.id,
                answerSdp: created.answer,
                expiresAt: new Date(current.expiresAt * 1000).toISOString(),
              });
            }
            if (current.phase !== 'creating') throw errors.unavailable();
            await deps.wait(500);
          }
          throw errors.unavailable();
        } catch {
          if (providerCallId) {
            try {
              await deps.repository.recordStopTarget(reservation.id, providerCallId);
            } catch {
              // ロックは維持したまま、続けてプロバイダーへ停止を要求する。
            }
            try {
              await deps.provider.hangup(providerCallId);
              await deps.repository.markStopAccepted(reservation.id);
            } catch {
              // 停止未確認のロックを維持し、回収ワーカーが再試行する。
            }
          } else {
            await deps.repository.markUncertain(reservation.id);
          }
          throw errors.unavailable();
        }
      }

      const match = /^\/v1\/calls\/sessions\/([a-f0-9]{32})(\/end)?$/.exec(request.path);
      if (!match?.[1]) throw errors.notFound();
      const session = await deps.repository.get(match[1]);
      if (!session || session.owner !== request.subject) throw errors.notFound();
      if (request.method === 'GET' && !match[2]) {
        if (session.phase === 'monitoring' && session.expiresAt > Math.floor(Date.now() / 1000)) {
          return response(200, { state: 'active' });
        }
        return response(202, { state: 'stopping' });
      }
      if (request.method === 'POST' && match[2]) {
        if (session.phase !== 'stopping') await deps.repository.requestStop(session.id, 'user');
        if (session.providerCallId && !session.stopAccepted) {
          try {
            await deps.provider.hangup(session.providerCallId);
            await deps.repository.markStopAccepted(session.id);
          } catch {
            throw new ApiError(503, 'STOP_UNCONFIRMED', '通話停止を確認できません。');
          }
        }
        return response(202, { state: 'stopping' });
      }
      throw errors.notFound();
    } catch (error) {
      const safe = error instanceof ApiError ? error : errors.unavailable();
      return response(safe.statusCode, { error: { code: safe.code, message: safe.message } });
    }
  }
  return { handle };
}
