import { randomUUID } from 'node:crypto';
import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { guardConflict, guardUnavailable } from '../domain/cost-guard.js';

export type GuardKey = { readonly pk: string; readonly sk: string };
export interface GuardTransaction {
  get<T extends object>(key: GuardKey): Promise<(T & { revision?: string }) | undefined>;
  put(key: GuardKey, value: object, revision?: string): string;
  delete(key: GuardKey): void;
  validateReadSet(): void;
}
export interface GuardStore {
  read<T extends object>(key: GuardKey): Promise<(T & { revision?: string }) | undefined>;
  transact<T>(action: (transaction: GuardTransaction) => Promise<T>): Promise<T>;
}

type Snapshot = { readonly key: GuardKey; readonly value: Record<string, unknown> | undefined };
type Write = { readonly key: GuardKey; readonly value: Record<string, unknown> | undefined };
const encode = (key: GuardKey) => JSON.stringify([key.pk, key.sk]);

export abstract class OptimisticGuardStore implements GuardStore {
  abstract read<T extends object>(key: GuardKey): Promise<(T & { revision?: string }) | undefined>;
  protected abstract commit(reads: readonly Snapshot[], writes: readonly Write[]): Promise<boolean>;

  async transact<T>(action: (transaction: GuardTransaction) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const reads = new Map<string, Snapshot>();
      const writes = new Map<string, Write>();
      let validateReads = false;
      const result = await action({
        get: async <V extends object>(key: GuardKey) => {
          const id = encode(key);
          const pending = writes.get(id);
          if (pending) return structuredClone(pending.value) as (V & { revision?: string }) | undefined;
          if (!reads.has(id)) reads.set(id, { key, value: await this.read<Record<string, unknown>>(key) });
          return structuredClone(reads.get(id)?.value) as (V & { revision?: string }) | undefined;
        },
        put: (key, value, requestedRevision) => {
          const id = encode(key);
          if (!reads.has(id)) throw guardUnavailable();
          const revision = requestedRevision ?? randomUUID();
          writes.set(id, { key, value: { ...structuredClone(value), revision } });
          return revision;
        },
        delete: (key) => {
          const id = encode(key);
          if (!reads.has(id)) throw guardUnavailable();
          writes.set(id, { key, value: undefined });
        },
        validateReadSet: () => { validateReads = true; },
      });
      if (validateReads && reads.size === 0) throw guardUnavailable();
      if ((writes.size === 0 && !validateReads) || await this.commit([...reads.values()], [...writes.values()])) return result;
    }
    throw guardConflict();
  }
}

// ローカル検証専用。本番ランタイムには登録しない。
export class MemoryCostGuardStore extends OptimisticGuardStore {
  private readonly records = new Map<string, Record<string, unknown>>();

  async read<T extends object>(key: GuardKey): Promise<(T & { revision?: string }) | undefined> {
    return structuredClone(this.records.get(encode(key))) as (T & { revision?: string }) | undefined;
  }

  protected async commit(reads: readonly Snapshot[], writes: readonly Write[]): Promise<boolean> {
    for (const { key, value } of reads) {
      if (JSON.stringify(this.records.get(encode(key))) !== JSON.stringify(value)) return false;
    }
    for (const { key, value } of writes) {
      if (value === undefined) this.records.delete(encode(key));
      else this.records.set(encode(key), structuredClone(value));
    }
    return true;
  }
}

export class DynamoCostGuardStore extends OptimisticGuardStore {
  constructor(
    private readonly table: string,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    }),
  ) { super(); }

  async read<T extends object>(key: GuardKey): Promise<(T & { revision?: string }) | undefined> {
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.table, Key: key, ConsistentRead: true,
    }));
    if (!Item) return undefined;
    if (Item.revision !== undefined && (typeof Item.revision !== 'string' || !Item.revision)) {
      throw guardUnavailable();
    }
    const value = { ...Item };
    delete value.pk;
    delete value.sk;
    return value as T & { revision?: string };
  }

  protected async commit(reads: readonly Snapshot[], writes: readonly Write[]): Promise<boolean> {
    const pending = new Map(writes.map((write) => [encode(write.key), write]));
    if (reads.length > 100) throw guardUnavailable();
    const items = reads.map(({ key, value }) => {
      const names: Record<string, string> = { '#pk': 'pk' };
      const values: Record<string, unknown> = {};
      let condition = 'attribute_not_exists(#pk)';
      if (value) {
        names['#revision'] = 'revision';
        condition = 'attribute_exists(#pk) AND attribute_not_exists(#revision)';
        if (value.revision !== undefined) {
          values[':revision'] = value.revision;
          condition = 'attribute_exists(#pk) AND #revision = :revision';
        }
        if (value.state !== undefined) {
          names['#state'] = 'state';
          values[':state'] = value.state;
          condition += ' AND #state = :state';
        }
        for (const field of ['epoch', 'counter', 'generation', 'lastActivityAtMs']) {
          if (value[field] !== undefined) {
            names[`#${field}`] = field;
            values[`:${field}`] = value[field];
            condition += ` AND #${field} = :${field}`;
          }
        }
      }
      const common = {
        TableName: this.table,
        ConditionExpression: condition,
        ExpressionAttributeNames: names,
        ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
      };
      const write = pending.get(encode(key));
      return write
        ? write.value === undefined
          ? { Delete: { ...common, Key: key } }
          : { Put: { ...common, Item: { ...write.value, ...key } } }
        : { ConditionCheck: { ...common, Key: key } };
    });
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: items }));
      return true;
    } catch (error) {
      if (error instanceof TransactionCanceledException &&
          error.CancellationReasons?.some((reason) => reason.Code === 'ConditionalCheckFailed' ||
            reason.Code === 'TransactionConflict')) return false;
      throw error;
    }
  }
}
