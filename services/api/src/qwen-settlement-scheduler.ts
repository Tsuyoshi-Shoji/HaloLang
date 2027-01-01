import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { isUuid } from './domain/chat-request.js';
import { settlementPartition } from './integrations/qwen-settlement-outbox.js';
import { isDeviceId } from './security/device-token.js';

// 標準キューは重複配送があり得る。受領応答の喪失時にも予約IDを変えない。
export async function dispatchSettlements(
  table: string, queueUrl: string,
  db: Pick<DynamoDBDocumentClient, 'send'>, queue: Pick<SQSClient, 'send'>,
) {
  let cursor: Record<string, unknown> | undefined;
  let sent = 0;
  let failed = 0;
  do {
    const page = await db.send(new QueryCommand({
      TableName: table, KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': settlementPartition },
      ExclusiveStartKey: cursor, Limit: 25,
    }));
    for (const { sk: reservationId, deviceId, revision } of page.Items ?? []) {
      if (!isUuid(reservationId) || !isDeviceId(deviceId) || !isUuid(revision)) {
        failed++;
        continue;
      }
      try {
        const result = await queue.send(new SendMessageCommand({
          QueueUrl: queueUrl, MessageBody: JSON.stringify({ deviceId, reservationId }),
        }));
        if (!result.MessageId) {
          failed++;
          continue;
        }
        await db.send(new DeleteCommand({
          TableName: table, Key: { pk: settlementPartition, sk: reservationId },
          ConditionExpression: '#rev = :rev',
          ExpressionAttributeNames: { '#rev': 'revision' },
          ExpressionAttributeValues: { ':rev': revision },
        }));
        sent++;
      } catch {
        // 個別の失敗で後続予約を止めず、識別子やキュー本文をログに残さない。
        failed++;
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  if (failed) throw new Error(`監視キューへの投入未確認 ${failed} 件`);
  return sent;
}

export async function handler() {
  const table = process.env.COST_GUARD_TABLE;
  const queueUrl = process.env.QWEN_SETTLEMENT_QUEUE_URL;
  if (!table || !queueUrl) throw new Error('通話精算の監視設定が不足しています。');
  return dispatchSettlements(table, queueUrl,
    DynamoDBDocumentClient.from(new DynamoDBClient({})), new SQSClient({}));
}
