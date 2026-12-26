import { createContactAdmin, contactAdminVerifier } from './handlers/contact-admin.js';
import { KmsContactCipher } from './integrations/contact-cipher.js';
import { DynamoContactAdminStore } from './repositories/contact-admin-repository.js';

interface ContactAdminEvent {
  readonly path?: string;
  readonly httpMethod?: string;
  readonly headers?: Record<string, string | undefined>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
  readonly queryStringParameters?: Record<string, string | undefined> | null;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function header(headers: Record<string, string | undefined>, name: string): string | undefined {
  const target = name.toLowerCase();
  return Object.entries(headers).find(([key]) => key.toLowerCase() === target)?.[1];
}

// 問い合わせ受付の固定拒否（api-runtime.ts）と同じく、通知・監視・実削除の受入が完了するまで
// 管理 API も SAM の条件に依存せず拒否する。解除は受付側の固定拒否と同時に、承認を得てコードで行う。
const contactAdminReleaseBlocked = true;

let admin: ReturnType<typeof createContactAdmin> | undefined;

function createAdmin() {
  const table = requiredEnv('DYNAMODB_TABLE');
  const cipher = new KmsContactCipher(requiredEnv('CONTACT_DATA_KEY_ARN'));
  const store = new DynamoContactAdminStore(table, cipher, Date.now, 'OperationsQueue');
  return createContactAdmin(
    store,
    contactAdminVerifier(
      requiredEnv('CONTACT_ADMIN_ISSUER'),
      requiredEnv('CONTACT_ADMIN_CLIENT_ID'),
    ),
  );
}

export async function handler(event: ContactAdminEvent) {
  if (contactAdminReleaseBlocked) {
    return {
      statusCode: 503,
      body: JSON.stringify({ error: 'UNAVAILABLE' }),
      headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
    };
  }
  admin ??= createAdmin();
  const headers = event.headers ?? {};
  const body = event.isBase64Encoded && event.body
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body ?? '';
  return admin({
    method: event.httpMethod ?? '',
    path: event.path ?? '/',
    body,
    authorization: header(headers, 'authorization'),
    cursor: event.queryStringParameters?.cursor,
  });
}
