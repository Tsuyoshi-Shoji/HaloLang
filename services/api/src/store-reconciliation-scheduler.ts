import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';

const client = new SQSClient({});

export async function handler(): Promise<void> {
  const queueUrl = process.env.STORE_RECONCILIATION_QUEUE_URL;
  if (!queueUrl) throw new Error('ストア照合キューの設定が不足しています。');
  await client.send(new SendMessageCommand({
    QueueUrl: queueUrl, MessageBody: JSON.stringify({ kind: 'scan' }),
  }));
}
