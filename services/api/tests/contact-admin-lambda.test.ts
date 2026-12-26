import { afterEach, describe, expect, it, vi } from 'vitest';

const { createContactAdmin, dbSend, kmsSend } = vi.hoisted(() => ({
  createContactAdmin: vi.fn(), dbSend: vi.fn(), kmsSend: vi.fn(),
}));
vi.mock('../src/handlers/contact-admin.js', async (original) => ({
  ...await original<typeof import('../src/handlers/contact-admin.js')>(),
  createContactAdmin,
}));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));
vi.mock('@aws-sdk/client-kms', async (original) => ({
  ...await original<typeof import('@aws-sdk/client-kms')>(),
  KMSClient: class { send = kmsSend; },
}));

import { handler } from '../src/contact-admin-lambda.js';

afterEach(() => vi.unstubAllEnvs());

describe('問い合わせ管理 Lambda の固定拒否', () => {
  it('設定が揃っていても管理 API を起動せず、本文・返信先を読まずに 503 を返す', async () => {
    vi.stubEnv('DYNAMODB_TABLE', 'contact-table');
    vi.stubEnv('CONTACT_DATA_KEY_ARN', 'arn:aws:kms:ap-northeast-1:000000000000:key/test');
    vi.stubEnv('CONTACT_ADMIN_ISSUER', 'https://cognito-idp.ap-northeast-1.amazonaws.com/pool');
    vi.stubEnv('CONTACT_ADMIN_CLIENT_ID', 'client');

    for (const event of [
      { httpMethod: 'GET', path: '/v1/admin/contacts', headers: { Authorization: 'Bearer a.b.c' } },
      {
        httpMethod: 'POST', path: '/v1/admin/contacts/d570796b-92c7-41e6-bf13-386ad481278e/complete',
        headers: { authorization: 'Bearer a.b.c' }, body: '{"result":"completed"}',
      },
      { httpMethod: 'DELETE', path: '/v1/admin/contacts/d570796b-92c7-41e6-bf13-386ad481278e' },
    ]) {
      const result = await handler(event);
      expect(result).toEqual({
        statusCode: 503,
        body: JSON.stringify({ error: 'UNAVAILABLE' }),
        headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
      });
    }
    expect(createContactAdmin).not.toHaveBeenCalled();
    expect(dbSend).not.toHaveBeenCalled();
    expect(kmsSend).not.toHaveBeenCalled();
  });
});
