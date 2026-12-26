import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

type AdminRequest = {
  readonly method: string;
  readonly path: string;
  readonly authorization?: string;
  readonly body: string;
};

type AdminResponse = { readonly statusCode: number; readonly body: string };
type SalesState = 'on' | 'off';
type Reason = 'incident' | 'maintenance' | 'recovery' | 'release';
type Expected = { readonly state: SalesState; readonly revision: string | null };

interface AdminStore {
  read(): Promise<Record<string, unknown> | undefined>;
  history(): Promise<readonly Record<string, unknown>[]>;
  change(state: SalesState, reason: Reason, actor: string, expected: Expected): Promise<void>;
}

export class DynamoSalesAdminStore implements AdminStore {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private readonly table: string) {}

  async read(): Promise<Record<string, unknown> | undefined> {
    const result = await this.client.send(new GetCommand({
      TableName: this.table,
      Key: { pk: 'FEATURE_SWITCH', sk: 'sales' },
      ConsistentRead: true,
    }));
    return result.Item;
  }

  async history(): Promise<readonly Record<string, unknown>[]> {
    const result = await this.client.send(new QueryCommand({
      TableName: this.table,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': 'AUDIT#sales' },
      ScanIndexForward: false,
      Limit: 50,
    }));
    return result.Items ?? [];
  }

  async change(state: SalesState, reason: Reason, actor: string, expected: Expected): Promise<void> {
    const changedAt = new Date().toISOString();
    const revision = randomUUID();
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { Put: {
          TableName: this.table,
          Item: {
            pk: 'FEATURE_SWITCH', sk: 'sales', switch: 'sales',
            state, reason, changedAt, changedBy: actor, revision,
          },
          ConditionExpression: expected.revision === null
            ? `${expected.state === 'off' ? 'attribute_not_exists(pk) OR ' : ''}(#state = :expectedState AND attribute_not_exists(#revision))`
            : '#state = :expectedState AND #revision = :expectedRevision',
          ExpressionAttributeNames: { '#state': 'state', '#revision': 'revision' },
          ExpressionAttributeValues: {
            ':expectedState': expected.state,
            ...(expected.revision === null ? {} : { ':expectedRevision': expected.revision }),
          },
        } },
        { Put: {
          TableName: this.table,
          Item: {
            pk: 'AUDIT#sales', sk: `${changedAt}#${randomUUID()}`, switch: 'sales',
            state, reason, changedAt, changedBy: actor, revision,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        } },
      ],
    }));
  }
}

export function cognitoAdminVerifier(
  issuer: string,
  clientId: string,
  keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)),
  group: 'sales-admin' | 'cost-guard-admin' = 'sales-admin',
) {
  return async (token: string): Promise<string | undefined> => {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience: clientId, algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp'], maxTokenAge: '15m',
    });
    if (payload.token_use !== 'id' || !Array.isArray(payload['cognito:groups']) ||
        !payload['cognito:groups'].includes(group) ||
        payload['cognito:groups'].includes(group === 'sales-admin' ? 'cost-guard-admin' : 'sales-admin') ||
        payload['cognito:groups'].includes('contact-admin') ||
        typeof payload.sub !== 'string' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(payload.sub)) {
      return undefined;
    }
    return payload.sub;
  };
}

function response(statusCode: number, body: unknown): AdminResponse {
  return { statusCode, body: JSON.stringify(body) };
}

export function createSalesAdmin(
  store: AdminStore,
  verify: (token: string) => Promise<string | undefined>,
) {
  return async (request: AdminRequest): Promise<AdminResponse> => {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(
      request.authorization ?? '',
    );
    if (!match?.[1]) return response(401, { error: 'UNAUTHENTICATED' });
    let actor: string | undefined;
    try {
      actor = await verify(match[1]);
    } catch {
      return response(401, { error: 'UNAUTHENTICATED' });
    }
    if (!actor) return response(401, { error: 'UNAUTHENTICATED' });
    try {
      if (request.method === 'GET' && request.path === '/v1/admin/sales') {
        const item = await store.read();
        if (item && (item.switch !== 'sales' || (item.state !== 'on' && item.state !== 'off') ||
            (item.revision !== undefined && (typeof item.revision !== 'string' ||
              !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.revision))))) {
          return response(503, { error: 'UNAVAILABLE' });
        }
        return response(200, { state: item?.state ?? 'off', revision: item?.revision ?? null });
      }
      if (request.method === 'GET' && request.path === '/v1/admin/sales/audit') {
        const items = await store.history();
        return response(200, {
          entries: items.map(({ state, reason, changedAt, changedBy }) => ({
            state, reason, changedAt, changedBy,
          })),
        });
      }
      if (request.method !== 'POST' || request.path !== '/v1/admin/sales') {
        return response(404, { error: 'NOT_FOUND' });
      }
      if (Buffer.byteLength(request.body, 'utf8') > 1024) return response(413, { error: 'TOO_LARGE' });
      let payload: unknown;
      try {
        payload = JSON.parse(request.body);
      } catch {
        return response(400, { error: 'INVALID_REQUEST' });
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
          Object.keys(payload).length !== 4 ||
          !('state' in payload) || !('reason' in payload) ||
          !('expectedState' in payload) || !('expectedRevision' in payload) ||
          (payload.state !== 'on' && payload.state !== 'off') ||
          (payload.expectedState !== 'on' && payload.expectedState !== 'off') ||
          (payload.expectedRevision !== null &&
            (typeof payload.expectedRevision !== 'string' ||
             !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(payload.expectedRevision))) ||
          (payload.reason !== 'incident' && payload.reason !== 'maintenance' &&
           payload.reason !== 'recovery' && payload.reason !== 'release')) {
        return response(400, { error: 'INVALID_REQUEST' });
      }
      await store.change(payload.state, payload.reason, actor, {
        state: payload.expectedState, revision: payload.expectedRevision,
      });
      return response(200, { state: payload.state });
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException' &&
          'CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
          error.CancellationReasons[0]?.Code === 'ConditionalCheckFailed') {
        return response(409, { error: 'STATE_CHANGED' });
      }
      return response(503, { error: 'UNAVAILABLE' });
    }
  };
}
