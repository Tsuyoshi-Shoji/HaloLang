import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { send, verify, verifier } = vi.hoisted(() => {
  const verify = vi.fn();
  return { send: vi.fn(), verify, verifier: vi.fn(() => verify) };
});
vi.mock('../src/handlers/sales-admin.js', () => ({ cognitoAdminVerifier: verifier }));
vi.mock('@aws-sdk/lib-dynamodb', async (load) => ({
  ...await load<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('COST_GUARD_TABLE', 'guard-test');
  vi.stubEnv('ADMIN_ISSUER', 'https://issuer.example.invalid');
  vi.stubEnv('ADMIN_CLIENT_ID', 'test-client');
  verify.mockResolvedValue('11111111-2222-4333-8444-555555555555');
  send.mockResolvedValue({});
});
afterEach(() => vi.unstubAllEnvs());

const request = {
  method: 'POST', authorization: 'Bearer a.b.c',
  body: JSON.stringify({
    feature: 'chatFree', expectedState: 'off', expectedRevision: null, state: 'on', reason: 'recovery',
  }),
};

it('原価専用グループで認証し、空表からの初期化と監査を同時に確定する', async () => {
  const { handler } = await import('../src/cost-guard-admin-lambda.js');
  expect(verifier).toHaveBeenCalledWith('https://issuer.example.invalid', 'test-client', undefined, 'cost-guard-admin');
  expect((await handler(request)).statusCode).toBe(200);
  const commands = send.mock.calls.map(([command]) => command);
  expect(commands.filter((command) => command instanceof GetCommand)).toHaveLength(2);
  const writes = commands.filter((command) => command instanceof TransactWriteCommand);
  expect(writes).toHaveLength(1);
  const items = writes[0].input.TransactItems ?? [];
  expect(items).toHaveLength(2);
  expect(items.map((item) => item.Put?.Item?.pk))
    .toEqual(['FEATURE_SWITCH', 'AUDIT#chatFree']);
  const revision = items[0].Put?.Item?.revision;
  expect(revision).toEqual(expect.any(String));
  for (const item of items) {
    expect(item.Put).toMatchObject({
      TableName: 'guard-test', ConditionExpression: 'attribute_not_exists(#pk)',
      Item: { switch: 'chatFree', state: 'on', reason: 'recovery', revision },
    });
  }
});

it('認証失敗・対象外の販売スイッチ・不正入力ではデータに触れない', async () => {
  const { handler } = await import('../src/cost-guard-admin-lambda.js');
  verify.mockResolvedValueOnce(undefined);
  expect((await handler(request)).statusCode).toBe(401);
  expect((await handler({ ...request, body: request.body.replace('chatFree', 'sales') })).statusCode).toBe(400);
  expect((await handler(null)).statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();
});

it('原価テーブル未設定で起動せず、別テーブルには代替しない', async () => {
  vi.stubEnv('COST_GUARD_TABLE', undefined);
  await expect(import('../src/cost-guard-admin-lambda.js')).rejects.toThrow('原価管理設定');
  expect(send).not.toHaveBeenCalled();
});
