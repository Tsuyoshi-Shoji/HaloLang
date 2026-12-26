import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

const { dbSend } = vi.hoisted(() => ({ dbSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));

import { DynamoContactDeviceDisclosure } from '../src/integrations/contact-device-disclosure.js';

const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const matched = {
  category: 'privacy_request', status: 'in_progress', ttlAt: 200,
  matchedDeviceId: 'private-device', codeHash: 'a'.repeat(64),
};
const makeDisclosure = () => new DynamoContactDeviceDisclosure('contacts', 'devices', () => 100_000);

beforeEach(() => { dbSend.mockReset(); });

describe('確認済み端末の開示の競合制御', () => {
  it('返す値と照合済み請求を同時に条件確認し、監査以外に書き込まない', async () => {
    dbSend.mockResolvedValueOnce({ Item: matched })
      .mockResolvedValueOnce({ Item: { platform: 'ios', lastSeenAt: 90, ttlAt: 200 } })
      .mockResolvedValueOnce({});
    await expect(makeDisclosure().disclose(caseNumber, 'admin'))
      .resolves.toEqual({ device: { platform: 'ios', lastSeenAt: 90 } });
    const tx = dbSend.mock.calls[2]?.[0] as TransactWriteCommand;
    const [request, audit, device] = tx.input.TransactItems!;
    expect(request?.ConditionCheck?.ConditionExpression).toContain('matchedDeviceId = :device AND codeHash = :hash');
    expect(device?.ConditionCheck).toMatchObject({
      TableName: 'devices',
      Key: { pk: 'DEVICE#private-device', sk: 'DEVICE' },
      ConditionExpression: 'ttlAt = :ttl AND #platform = :platform AND lastSeenAt = :lastSeenAt',
      ExpressionAttributeValues: { ':ttl': 200, ':platform': 'ios', ':lastSeenAt': 90 },
    });
    expect(audit?.Put?.Item?.operation).toBe('disclose_device');
    expect(JSON.stringify(audit)).not.toContain('private-device');
    expect(JSON.stringify(audit)).not.toContain(matched.codeHash);
    expect(tx.input.TransactItems).toHaveLength(3);
  });

  it('不存在と失効済みも読取時の状態を条件確認する', async () => {
    for (const [record, condition, values] of [
      [undefined, 'attribute_not_exists(pk)', undefined],
      [{ ttlAt: 100 }, 'ttlAt = :ttl', { ':ttl': 100 }],
    ] as const) {
      dbSend.mockResolvedValueOnce({ Item: matched }).mockResolvedValueOnce({ Item: record }).mockResolvedValueOnce({});
      await expect(makeDisclosure().disclose(caseNumber, 'admin')).resolves.toEqual({ device: null });
      const tx = dbSend.mock.calls.at(-1)?.[0] as TransactWriteCommand;
      const check = tx.input.TransactItems?.[2]?.ConditionCheck;
      expect(check?.ConditionExpression).toBe(condition);
      expect(check?.ExpressionAttributeValues).toEqual(values);
    }
  });

  it('競合・障害・応答喪失では開示せず、再送時は新しい記録を再読取する', async () => {
    const disclosure = makeDisclosure();
    for (const message of ['condition failed', 'storage unavailable', 'response lost']) {
      dbSend.mockResolvedValueOnce({ Item: matched })
        .mockResolvedValueOnce({ Item: { platform: 'ios', lastSeenAt: 90, ttlAt: 200 } })
        .mockRejectedValueOnce(new Error(message));
      await expect(disclosure.disclose(caseNumber, 'admin')).rejects.toThrow(message);
    }
    dbSend.mockResolvedValueOnce({ Item: matched })
      .mockResolvedValueOnce({ Item: { platform: 'android', lastSeenAt: 99, ttlAt: 201 } })
      .mockResolvedValueOnce({});
    await expect(disclosure.disclose(caseNumber, 'admin'))
      .resolves.toEqual({ device: { platform: 'android', lastSeenAt: 99 } });
    const tx = dbSend.mock.calls.at(-1)?.[0] as TransactWriteCommand;
    expect(tx.input.TransactItems?.[2]?.ConditionCheck?.ExpressionAttributeValues)
      .toEqual({ ':ttl': 201, ':platform': 'android', ':lastSeenAt': 99 });
  });

  it('読取中に請求が失効した場合や時計が後退した場合は監査・開示しない', async () => {
    for (const second of [200_000, 99_000]) {
      const clock = vi.fn().mockReturnValueOnce(100_000).mockReturnValueOnce(second);
      dbSend.mockResolvedValueOnce({ Item: matched })
        .mockResolvedValueOnce({ Item: { platform: 'ios', lastSeenAt: 90, ttlAt: 200 } });
      await expect(new DynamoContactDeviceDisclosure('contacts', 'devices', clock)
        .disclose(caseNumber, 'admin')).rejects.toThrow();
    }
    expect(dbSend.mock.calls).toHaveLength(4);
  });
});
