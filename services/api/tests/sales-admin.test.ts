import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import { cognitoAdminVerifier, createSalesAdmin, DynamoSalesAdminStore } from '../src/handlers/sales-admin.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const actor = '57f26d92-1b14-4c80-a591-d085c7d26629';
const issuer = 'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_example';
const clientId = 'admin-client';

it('管理者 ID トークンの署名・対象・期限・種別を検証する', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'test-key', alg: 'RS256' };
  const verifier = cognitoAdminVerifier(issuer, clientId, createLocalJWKSet({ keys: [jwk] }));
  const token = (audience: string, type: string, expiry: string, groups = ['sales-admin']) =>
    new SignJWT({ token_use: type, 'cognito:groups': groups }).setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(issuer).setAudience(audience).setSubject(actor).setIssuedAt()
      .setExpirationTime(expiry).sign(privateKey);

  await expect(verifier(await token(clientId, 'id', '5m'))).resolves.toBe(actor);
  await expect(verifier(await token(clientId, 'access', '5m'))).resolves.toBeUndefined();
  await expect(verifier(await token(clientId, 'id', '5m', []))).resolves.toBeUndefined();
  await expect(verifier(await token('other-client', 'id', '5m'))).rejects.toThrow();
  await expect(verifier(await token(clientId, 'id', '-1m'))).rejects.toThrow();
  const guard = cognitoAdminVerifier(issuer, clientId, createLocalJWKSet({ keys: [jwk] }), 'cost-guard-admin');
  const guardToken = await token(clientId, 'id', '5m', ['cost-guard-admin']);
  await expect(guard(guardToken)).resolves.toBe(actor);
  await expect(verifier(guardToken)).resolves.toBeUndefined();
  for (const groups of [['sales-admin'], ['contact-admin'], ['sales-admin', 'cost-guard-admin'],
    ['contact-admin', 'cost-guard-admin']]) {
    await expect(guard(await token(clientId, 'id', '5m', groups))).resolves.toBeUndefined();
  }
  const otherKey = await generateKeyPair('RS256');
  const forged = await new SignJWT({ token_use: 'id' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(issuer).setAudience(clientId).setSubject(actor).setIssuedAt()
    .setExpirationTime('5m').sign(otherKey.privateKey);
  await expect(verifier(forged)).rejects.toThrow();
});

it('認証なし・不正入力・保存失敗ではスイッチを変更しない', async () => {
  const store = {
    read: vi.fn(async () => undefined),
    history: vi.fn(async () => []),
    change: vi.fn(async () => { throw new Error('DynamoDB unavailable'); }),
  };
  const admin = createSalesAdmin(store, vi.fn(async () => actor));
  const base = { method: 'POST', path: '/v1/admin/sales',
    body: '{"state":"on","reason":"release","expectedState":"off","expectedRevision":null}' };
  expect((await admin(base)).statusCode).toBe(401);
  expect((await admin({ ...base, authorization: 'Bearer a.b.c', body: '{"state":"on","reason":"other"}' }))
    .statusCode).toBe(400);
  expect(store.change).not.toHaveBeenCalled();
  expect((await admin({ ...base, authorization: 'Bearer a.b.c' })).statusCode).toBe(503);
  expect(store.change).toHaveBeenCalledWith('on', 'release', actor, { state: 'off', revision: null });
});

it('未設定は停止、不正なスイッチは利用不可とし、監査履歴には許可した情報だけを返す', async () => {
  const store = {
    read: vi.fn<() => Promise<Record<string, unknown> | undefined>>().mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ switch: 'sales', state: 'invalid' }),
    history: vi.fn(async () => [{
      state: 'off', reason: 'incident', changedAt: '2026-12-15T00:00:00Z',
      changedBy: actor, unexpected: 'do-not-return',
    }]),
    change: vi.fn(async () => undefined),
  };
  const admin = createSalesAdmin(store, vi.fn(async () => actor));
  const request = { method: 'GET', path: '/v1/admin/sales', authorization: 'Bearer a.b.c', body: '' };
  expect(JSON.parse((await admin(request)).body)).toEqual({ state: 'off', revision: null });
  expect((await admin(request)).statusCode).toBe(503);
  expect(JSON.parse((await admin({ ...request, path: '/v1/admin/sales/audit' })).body)).toEqual({
    entries: [{
      state: 'off', reason: 'incident', changedAt: '2026-12-15T00:00:00Z', changedBy: actor,
    }],
  });
});

it('スイッチ変更と監査レコードを同一トランザクションで書き込む', async () => {
  send.mockReset().mockResolvedValueOnce({});
  const store = new DynamoSalesAdminStore('switches');
  await store.change('off', 'incident', actor, { state: 'on', revision: actor });

  const command: unknown = send.mock.calls[0]?.[0];
  if (!(command instanceof TransactWriteCommand)) throw new Error('Expected transaction');
  const writes = command.input.TransactItems;
  expect(writes).toHaveLength(2);
  expect(writes?.[0]?.Put?.Item).toMatchObject({
    pk: 'FEATURE_SWITCH', sk: 'sales', state: 'off', reason: 'incident', changedBy: actor,
  });
  expect(writes?.[0]?.Put?.ConditionExpression).toContain('#revision = :expectedRevision');
  expect(writes?.[0]?.Put?.ExpressionAttributeValues?.[':expectedRevision']).toBe(actor);
  expect(writes?.[1]?.Put?.Item).toMatchObject({
    pk: 'AUDIT#sales', state: 'off', reason: 'incident', changedBy: actor,
    changedAt: writes?.[0]?.Put?.Item?.changedAt,
  });
  expect(writes?.[1]?.Put?.ConditionExpression).toBe('attribute_not_exists(pk)');
});

it('状態変更の競合を拒否して現在の状態の再取得を求める', async () => {
  const error = Object.assign(new Error('conflict'), {
    name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
  });
  const store = {
    read: vi.fn(async () => undefined), history: vi.fn(async () => []),
    change: vi.fn(async () => { throw error; }),
  };
  const admin = createSalesAdmin(store, vi.fn(async () => actor));
  const result = await admin({
    method: 'POST', path: '/v1/admin/sales', authorization: 'Bearer a.b.c',
    body: '{"state":"on","reason":"recovery","expectedState":"off","expectedRevision":null}',
  });
  expect(result.statusCode).toBe(409);
  expect(JSON.parse(result.body)).toEqual({ error: 'STATE_CHANGED' });
});
