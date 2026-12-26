import { createSalesAdmin, cognitoAdminVerifier, DynamoSalesAdminStore } from './handlers/sales-admin.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('Sales admin configuration is incomplete.');
  return value;
}

const admin = createSalesAdmin(
  new DynamoSalesAdminStore(required('FEATURE_SWITCHES_TABLE')),
  cognitoAdminVerifier(required('ADMIN_ISSUER'), required('ADMIN_CLIENT_ID')),
);

export async function handler(event: {
  readonly httpMethod?: string;
  readonly path?: string;
  readonly headers?: Record<string, string | undefined>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
}) {
  const headers = event.headers ?? {};
  const authorizationKey = Object.keys(headers).find((key) => key.toLowerCase() === 'authorization');
  const result = await admin({
    method: event.httpMethod ?? '',
    path: event.path ?? '',
    authorization: authorizationKey ? headers[authorizationKey] : undefined,
    body: event.isBase64Encoded && event.body
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body ?? '',
  });
  return {
    ...result,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  };
}
