import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  CostGuardNotifications, type GuardNotice,
} from '../src/integrations/cost-guard-notifications.js';
import {
  DynamoCostGuardStore, MemoryCostGuardStore, type GuardKey, type GuardStore,
} from '../src/repositories/cost-guard-store.js';

describe('原価通知の既存登録再送', () => {
  it('既存通知の読取直後に変更されたら読取集合を検証し再試行する', async () => {
    const memory = new MemoryCostGuardStore();
    const notice: GuardNotice = {
      code: 'dailyReport', severity: 'daily', occurredAtMs: 1,
      reportDay: '2026-12-01', values: {},
    };
    const sender = { send: vi.fn(async () => {}) };
    await new CostGuardNotifications(memory, sender).enqueue('daily:2026-12-01', notice);
    let injected = false;
    let reads = 0;
    const racing: GuardStore = {
      read: (key) => memory.read(key),
      transact: (action) => memory.transact((tx) => action({
        ...tx,
        get: async <T extends object>(key: GuardKey) => {
          const value = await tx.get<T>(key);
          if (key.pk.startsWith('COST_GUARD#NOTICE#')) {
            reads++;
            if (!injected && value) {
              injected = true;
              await memory.transact(async (other) => {
                await other.get(key);
                other.put(key, { ...value, touched: true });
              });
            }
          }
          return value;
        },
      })),
    };
    await new CostGuardNotifications(racing, sender).enqueue('daily:2026-12-01', notice);
    expect(reads).toBe(2);
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('DynamoDB模擬で既存通知にrevision条件を設定する', async () => {
    let write: TransactWriteCommand | undefined;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: { revision: 'r1' } };
      if (command instanceof TransactWriteCommand) write = command;
      return {};
    });
    const store = new DynamoCostGuardStore('table', { send } as unknown as DynamoDBDocumentClient);
    const notifications = new CostGuardNotifications(store, { send: vi.fn(async () => {}) });
    await notifications.enqueue('daily:2026-12-01', {
      code: 'dailyReport', severity: 'daily', occurredAtMs: 1, reportDay: '2026-12-01', values: {},
    });
    expect(write?.input.TransactItems).toMatchObject([{
      ConditionCheck: {
        ConditionExpression: 'attribute_exists(#pk) AND #revision = :revision',
        ExpressionAttributeValues: { ':revision': 'r1' },
      },
    }]);
  });
});
