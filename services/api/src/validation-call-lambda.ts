import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { createValidationCallApi } from './handlers/validation-call-api.js';
import { loadPersonaConfig } from './integrations/persona-config.js';
import { RealtimeCallControl } from './integrations/realtime-call-control.js';
import { ValidationCallRepository } from './repositories/validation-call-repository.js';
import { verifyDeviceToken } from './security/device-token.js';
import { ApiError } from './domain/api-error.js';

interface ApiEvent {
  readonly path?: string;
  readonly httpMethod?: string;
  readonly headers?: Record<string, string | undefined>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) throw new Error('検証通話の設定が不足しています。');
  return value;
}

async function createRuntime() {
  const allowedSubject = required('VALIDATION_SUBJECT');
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(allowedSubject)) {
    throw new Error('検証ユーザーの設定が不正です。');
  }
  const client = new LambdaClient({});
  const monitor = required('MONITOR_FUNCTION');
  const repository = new ValidationCallRepository(required('DYNAMODB_TABLE'), required('IDEMPOTENCY_HMAC_SECRET'));
  return createValidationCallApi({
    allowedSubject,
    repository,
    provider: new RealtimeCallControl(required('OPENAI_CALL_API_KEY')),
    config: await loadPersonaConfig(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    startMonitor: async (id) => {
      const result = await client.send(new InvokeCommand({
        FunctionName: monitor,
        InvocationType: 'Event',
        Payload: Buffer.from(JSON.stringify({ id })),
      }));
      if (result.StatusCode !== 202) throw new Error('監視の起動を受け付けられませんでした。');
    },
  });
}

const runtime = createRuntime();

/** Authorization ヘッダーの匿名端末トークンを検証し、端末 ID を返す。無効なら undefined。 */
function deviceSubject(headers: Record<string, string | undefined>): string | undefined {
  const authorization = Object.entries(headers)
    .find(([name]) => name.toLowerCase() === 'authorization')?.[1];
  const match = authorization ? /^Bearer ([A-Za-z0-9._~-]+)$/.exec(authorization) : null;
  if (!match?.[1]) return undefined;
  try {
    return verifyDeviceToken(match[1], required('DEVICE_TOKEN_SECRET')).deviceId;
  } catch (error) {
    if (error instanceof ApiError) return undefined;
    throw error;
  }
}

export async function handler(event: ApiEvent) {
  const api = await runtime;
  const subject = deviceSubject(event.headers ?? {});
  return api.handle({
    path: event.path ?? '/',
    method: event.httpMethod ?? '',
    headers: event.headers ?? {},
    body: event.isBase64Encoded && event.body
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : (event.body ?? ''),
    ...(subject ? { subject } : {}),
  });
}
