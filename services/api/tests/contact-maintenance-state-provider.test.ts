import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import type { ContactCipher, ContactCiphertext } from '../src/integrations/contact-cipher.js';
import { DynamoContactMaintenanceStateProvider } from '../src/integrations/contact-maintenance-state-provider.js';
import type { ContactMaintenanceStoredState } from '../src/integrations/contact-maintenance-checkpoint-runner.js';

function fixture() {
  const plaintexts = new Map<string, string>();
  let sequence = 0;
  let item: Record<string, unknown> | undefined;
  const cipher: ContactCipher = {
    encrypt: vi.fn(async (_context: string, value: string): Promise<ContactCiphertext> => {
      const ciphertext = Buffer.from(String(++sequence));
      plaintexts.set(ciphertext.toString('base64'), value);
      return {
        encryptedKey: Buffer.from('wrapped-key'),
        iv: Buffer.alloc(12, 1),
        ciphertext,
        tag: Buffer.alloc(16, 2),
      };
    }),
    decrypt: vi.fn(async (_context: string, value: ContactCiphertext) => {
      const plaintext = plaintexts.get(Buffer.from(value.ciphertext).toString('base64'));
      if (!plaintext) throw new Error('decrypt failed');
      return plaintext;
    }),
  };
  const send = vi.fn(async (command: unknown) => {
    if (command instanceof GetCommand) return { Item: item };
    if (command instanceof PutCommand) {
      const input = command.input;
      const condition = input.ConditionExpression;
      if (condition === 'attribute_not_exists(pk)' && item) {
        throw Object.assign(new Error('conditional'), { name: 'ConditionalCheckFailedException' });
      }
      if (condition?.includes('revision = :expected') &&
          item?.revision !== input.ExpressionAttributeValues?.[':expected']) {
        throw Object.assign(new Error('conditional'), { name: 'ConditionalCheckFailedException' });
      }
      item = structuredClone(input.Item);
      return {};
    }
    throw new Error('unexpected command');
  });
  const client = { send } as unknown as DynamoDBDocumentClient;
  const provider = new DynamoContactMaintenanceStateProvider('contact-table', cipher, client);
  return {
    provider, cipher, send,
    get item() { return item; },
  };
}

describe('問い合わせcheckpointのDynamoDB保存provider', () => {
  it('欠落を初期化扱いせず、明示初期化後は強整合読取する', async () => {
    const f = fixture();
    await expect(f.provider.read()).rejects.toThrow('欠落');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(await f.provider.initialize()).toBe(true);
    const state = await f.provider.read() as ContactMaintenanceStoredState;
    expect(state.phase).toBe('idle');
    expect(state.revision).toBe((f.item as Record<string, unknown>).revision);
    const read = f.send.mock.calls.at(-1)?.[0];
    expect(read).toBeInstanceOf(GetCommand);
    expect((read as GetCommand).input.ConsistentRead).toBe(true);
  });

  it('cursorを既存KMS cipherで暗号化し、revision条件付きで更新する', async () => {
    const f = fixture();
    await f.provider.initialize();
    const current = await f.provider.read() as ContactMaintenanceStoredState;
    const id = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
    const next: ContactMaintenanceStoredState = {
      revision: '4c4a4b8a-0f5a-4f20-a905-60e8d0b68028',
      phase: 'running',
      leaseUntilMs: 1_060_000,
      checkpoint: {
        reminder: {
          complete: false, retryRequired: false,
          cursor: {
            pk: `CASE#${id}`, sk: 'CASE', workQueue: 'CONTACT_CASE', workOrder: `000000000100#${id}`,
          },
        },
        notification: { complete: true, retryRequired: false },
      },
    };
    expect(await f.provider.compareAndSwap(current.revision, next)).toBe(true);
    expect(JSON.stringify(f.item)).not.toContain(id);
    expect(await f.provider.read()).toEqual(next);
    const put = f.send.mock.calls.filter(([command]) => command instanceof PutCommand).at(-1)?.[0] as PutCommand;
    expect(put.input.ConditionExpression).toBe('attribute_exists(pk) AND revision = :expected');
    expect(put.input.ExpressionAttributeValues).toEqual({ ':expected': current.revision });
  });

  it('revision不一致・暗号文破損・余分な平文属性を拒否する', async () => {
    const f = fixture();
    await f.provider.initialize();
    const current = await f.provider.read() as ContactMaintenanceStoredState;
    const next = { revision: '4c4a4b8a-0f5a-4f20-a905-60e8d0b68028', phase: 'idle' } as const;
    expect(await f.provider.compareAndSwap('wrong-revision', next)).toBe(false);
    expect((await f.provider.read() as ContactMaintenanceStoredState).revision).toBe(current.revision);

    (f.item as Record<string, unknown>).encrypted = { encryptedKey: 'bad', iv: 'bad', ciphertext: 'bad', tag: 'bad' };
    await expect(f.provider.read()).rejects.toThrow('暗号文');
    (f.item as Record<string, unknown>).encrypted = { encryptedKey: 'd3JhcHBlZC1rZXk=', iv: 'AQEBAQEBAQEBAQEB', ciphertext: 'Mg==', tag: 'AgICAgICAgICAgICAgICAg==' };
    (f.item as Record<string, unknown>).caseNumber = 'unprotected';
    await expect(f.provider.read()).rejects.toThrow('欠落または不正');
  });
});
