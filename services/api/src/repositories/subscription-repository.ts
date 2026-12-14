import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { errors } from '../domain/api-error.js';
import {
  type Plan, type PurchaseReference, StoreBilling, stores, validPurchaseReference,
} from '../integrations/store-billing.js';
import { guardKey } from './user-operations-repository.js';

export class SubscriptionRepository {
  constructor(
    readonly billing: StoreBilling,
    private readonly table: string,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {}

  async plan(subject: string): Promise<Plan> {
    const { Items } = await this.client.send(new QueryCommand({
      TableName: this.table,
      ConsistentRead: true,
      KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':owner': `OWNER#device:${subject}`, ':prefix': 'SUBSCRIPTION#' },
      Limit: 5,
    }));
    const results = await Promise.all((Items ?? []).map(({ store: value, reference }) => {
      const store = stores.find((candidate) => candidate === value);
      if (!store || typeof reference !== 'string' || !validPurchaseReference(store, reference)) {
        throw new Error('Invalid stored purchase reference.');
      }
      return this.billing.verify(subject, { store, reference });
    }));
    const active = results.filter((result) => result && !result.acknowledgeProduct);
    if (active.some((result) => result?.plan === 'premium')) return 'premium';
    if (active.some((result) => result?.plan === 'standard')) return 'standard';
    if (results.some((result) => result?.acknowledgeProduct)) throw errors.unavailable();
    return 'free';
  }

  async register(subject: string, purchase: PurchaseReference): Promise<void> {
    const result = await this.billing.verify(subject, purchase);
    if (!result) throw errors.notAvailable();
    await this.client.send(new TransactWriteCommand({
      TransactItems: [
        { ConditionCheck: {
          TableName: this.table, Key: guardKey(subject), ConditionExpression: 'attribute_not_exists(pk)',
        } },
        { Put: {
          TableName: this.table,
          Item: {
            pk: `OWNER#device:${subject}`,
            sk: `SUBSCRIPTION#${purchase.store}#${result.plan}`,
            store: purchase.store,
            reference: result.reference,
          },
        } },
      ],
    }));
    await this.billing.acknowledge(result);
  }
}
