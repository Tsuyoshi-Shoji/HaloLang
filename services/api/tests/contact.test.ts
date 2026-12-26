import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteCommand, GetCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { GenerateDataKeyCommand, DecryptCommand } from '@aws-sdk/client-kms';
import { generateKeyPair, SignJWT } from 'jose';

const { dbSend, kmsSend } = vi.hoisted(() => ({ dbSend: vi.fn(), kmsSend: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/lib-dynamodb')>(),
  DynamoDBDocumentClient: { from: () => ({ send: dbSend }) },
}));
vi.mock('@aws-sdk/client-kms', async (original) => ({
  ...await original<typeof import('@aws-sdk/client-kms')>(),
  KMSClient: class { send = kmsSend; },
}));

import { createContactApi, type ContactStore } from '../src/handlers/contact-api.js';
import { ContactAdminConflict, contactAdminVerifier, createContactAdmin } from '../src/handlers/contact-admin.js';
import { cognitoAdminVerifier } from '../src/handlers/sales-admin.js';
import { KmsContactCipher, type ContactCipher } from '../src/integrations/contact-cipher.js';
import { DynamoContactDeviceDisclosure } from '../src/integrations/contact-device-disclosure.js';
import { DynamoContactExpiration } from '../src/integrations/contact-expiration.js';
import { DynamoContactNotifier } from '../src/integrations/contact-notifier.js';
import { contactReminderDue, DynamoContactReminder } from '../src/integrations/contact-reminders.js';
import { DynamoContactStore } from '../src/repositories/contact-repository.js';
import { DynamoContactAdminStore } from '../src/repositories/contact-admin-repository.js';
import { errors } from '../src/domain/api-error.js';

const key = 'b3a5bbd8-d723-499e-b717-06b245c23ed6';
const caseNumber = 'd570796b-92c7-41e6-bf13-386ad481278e';
const code = 'x'.repeat(43);
const cipher: ContactCipher = {
  encrypt: async (_id, value) => ({ ciphertext: Buffer.from(value), encryptedKey: Buffer.of(1), iv: Buffer.of(2), tag: Buffer.of(3) }),
  decrypt: async (_id, value) => Buffer.from(value.ciphertext).toString(),
};

function request(path: string, value: unknown, deviceId?: string) {
  return {
    method: 'POST', path, body: JSON.stringify(value), idempotencyKey: key,
    ...(deviceId ? { authenticatedDeviceId: deviceId } : {}),
  };
}

beforeEach(() => { dbSend.mockReset(); kmsSend.mockReset(); });

describe('問い合わせ API', () => {
  it('認証なしでコードなし請求を受け付け、入力と保存障害を分ける', async () => {
    const submit = vi.fn<ContactStore['submit']>(async () => ({ kind: 'accepted', caseNumber }));
    const store: ContactStore = { submit, issue: vi.fn(), confirm: vi.fn() };
    const api = createContactApi(store, cipher, 'a'.repeat(32));
    const path = '/v1/public/contact';
    const body = { category: 'privacy_request', message: '相談', replyTo: 'a@example.com', requestCode: null, locale: 'ja' };
    const result = await api(request(path, body));
    expect(result?.statusCode).toBe(202);
    expect(JSON.parse(result!.body)).toEqual({ caseNumber });
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ category: 'privacy_request', codeHash: null });
    expect((await api(request(path, { ...body, replyTo: null })))?.statusCode).toBe(400);
    expect((await api(request(path, { ...body, category: 'bug', requestCode: code })))?.statusCode).toBe(400);
    for (const message of ['\u0000相談', '相談\n追記', '相談\u0085追記']) {
      expect((await api(request(path, { ...body, message })))?.statusCode).toBe(400);
    }
    submit.mockRejectedValueOnce(new Error('secret'));
    const failure = await api(request(path, body));
    expect(failure?.statusCode).toBe(500);
    expect(JSON.parse(failure!.body).error.code).toBe('INTERNAL_ERROR');
    expect(failure?.body).not.toContain('secret');
    submit.mockRejectedValueOnce(errors.unavailable());
    expect((await api(request(path, body)))?.statusCode).toBe(503);
  });

  it('CORS は設定済みの HTTPS origin と問い合わせ用の preflight だけを許可する', async () => {
    const submit = vi.fn<ContactStore['submit']>(async () => ({ kind: 'accepted', caseNumber }));
    const store: ContactStore = { submit, issue: vi.fn(), confirm: vi.fn() };
    const origin = 'https://legal.example';
    const api = createContactApi(store, cipher, 'a'.repeat(32), Date.now, origin);
    const preflight = await api({
      method: 'OPTIONS',
      path: '/v1/public/contact',
      body: '',
      origin,
      preflightMethod: 'POST',
      preflightHeaders: 'content-type, idempotency-key',
    });
    expect(preflight).toMatchObject({
      statusCode: 204,
      body: '',
      headers: {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'POST',
        'access-control-allow-headers': 'content-type, idempotency-key',
      },
    });

    const body = {
      category: 'bug', message: '相談', replyTo: null, requestCode: null, locale: 'ja',
    };
    const rejected = await api({ ...request('/v1/public/contact', body), origin: 'https://attacker.example' });
    expect(rejected?.statusCode).toBe(403);
    expect(submit).not.toHaveBeenCalled();

    const accepted = await api({ ...request('/v1/public/contact', body), origin });
    expect(accepted?.statusCode).toBe(202);
    expect(accepted?.headers['access-control-allow-origin']).toBe(origin);
  });

  it('請求コード発行は端末認証必須で、JST境界の制限と秘密の非保存を守る', async () => {
    const issue = vi.fn(async () => true);
    const api = createContactApi({ submit: vi.fn(), issue, confirm: vi.fn() }, cipher, 'a'.repeat(32), () => Date.parse('2026-12-16T14:59:50Z'));
    const path = '/v1/privacy-request-codes';
    expect((await api(request(path, {})))?.statusCode).toBe(401);
    const result = await api(request(path, {}, 'device'));
    expect(result?.statusCode).toBe(201);
    const issued = JSON.parse(result!.body).requestCode as string;
    expect(issued).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(issue.mock.calls)).not.toContain(issued);
    issue.mockResolvedValueOnce(false);
    const limited = await api(request(path, {}, 'device'));
    expect(limited?.statusCode).toBe(429);
    expect(limited?.headers['retry-after']).toBe('10');
  });

  it('照合は匿名認証とキーを要求し、内部障害と不一致を区別する', async () => {
    const confirm = vi.fn(async () => 'confirmed' as const);
    const api = createContactApi({ submit: vi.fn(), issue: vi.fn(), confirm }, cipher, 'a'.repeat(32));
    const path = '/v1/privacy-request-confirmations';
    const body = { caseNumber, requestCode: code };
    expect((await api(request(path, body)))?.statusCode).toBe(401);
    expect(JSON.parse((await api(request(path, body, 'device')))!.body)).toEqual({ status: 'confirmed' });
    expect(JSON.stringify(confirm.mock.calls)).not.toContain(code);
    confirm.mockResolvedValueOnce('invalid' as never);
    expect((await api(request(path, body, 'other')))!.statusCode).toBe(400);
    confirm.mockResolvedValueOnce('conflict' as never);
    expect((await api(request(path, body, 'device')))!.statusCode).toBe(409);
    confirm.mockRejectedValueOnce(new Error('secret'));
    const failure = await api(request(path, body, 'device'));
    expect(failure?.statusCode).toBe(500);
    expect(failure?.body).not.toContain('secret');
  });
});

describe('DynamoDB の競合制御', () => {
  it('受付はケース・冪等記録・通知予定を同時保存し再送と内容変更を区別する', async () => {
    const store = new DynamoContactStore('contacts');
    dbSend.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const input = {
      key: 'key', fingerprint: 'fingerprint', caseNumber, category: 'privacy_request' as const,
      codeHash: null, encrypted: await cipher.encrypt(caseNumber, 'secret'), now: 100,
    };
    expect(await store.submit(input)).toEqual({ kind: 'accepted', caseNumber });
    const command = dbSend.mock.calls[1]?.[0];
    expect(command).toBeInstanceOf(TransactWriteCommand);
    expect(command.input.TransactItems).toHaveLength(3);
    dbSend.mockResolvedValueOnce({ Item: { ttlAt: 200, fingerprint: 'fingerprint', caseNumber } });
    expect(await store.submit(input)).toEqual({ kind: 'accepted', caseNumber });
    dbSend.mockResolvedValueOnce({ Item: { ttlAt: 200, fingerprint: 'other', caseNumber } });
    expect(await store.submit(input)).toEqual({ kind: 'conflict' });
  });

  it('冪等記録は TTL の物理削除を待たず期限時刻に失効する', async () => {
    const store = new DynamoContactStore('contacts');
    const input = {
      key: 'key', fingerprint: 'new', caseNumber, category: 'bug' as const,
      codeHash: null, encrypted: await cipher.encrypt(caseNumber, 'secret'), now: 100,
    };
    dbSend.mockResolvedValueOnce({ Item: { ttlAt: 100, fingerprint: 'old', caseNumber: key } })
      .mockResolvedValueOnce({});
    expect(await store.submit(input)).toEqual({ kind: 'accepted', caseNumber });
    const transaction = dbSend.mock.calls[1]?.[0];
    expect(transaction.input.TransactItems[1].Put.ConditionExpression).toContain('ttlAt <= :now');
  });

  it('照合は消費・ケース紐付け・結果を同時確定し競合を安全に扱う', async () => {
    const store = new DynamoContactStore('contacts');
    const input = { key: 'key', fingerprint: 'hash', deviceId: 'device', caseNumber, codeHash: 'codehash', now: 100 };
    dbSend.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    expect(await store.confirm(input)).toBe('confirmed');
    const transaction = dbSend.mock.calls[1]?.[0];
    expect(transaction).toBeInstanceOf(TransactWriteCommand);
    expect(transaction.input.TransactItems).toHaveLength(3);
    expect(JSON.stringify(transaction.input)).toContain('attribute_not_exists(matchedDeviceId)');
    expect(transaction.input.TransactItems[1].Update.ConditionExpression).toContain(
      '#status IN (:unconfirmed, :reviewed, :inProgress)',
    );
    dbSend.mockResolvedValueOnce({ Item: { fingerprint: 'hash', ttlAt: 200 } });
    expect(await store.confirm(input)).toBe('confirmed');
    const conflict = Object.assign(new Error('failed'), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    });
    dbSend.mockResolvedValueOnce({}).mockRejectedValueOnce(conflict).mockResolvedValueOnce({});
    expect(await store.confirm(input)).toBe('invalid');
  });

  it('照合が完了・削除・請求終了と競合したとき、コード消費も成立しない', async () => {
    const store = new DynamoContactStore('contacts');
    const input = { key: 'key', fingerprint: 'hash', deviceId: 'device', caseNumber, codeHash: 'codehash', now: 100 };
    for (const reason of ['完了', '削除', '請求終了']) {
      const conflict = Object.assign(new Error(reason), {
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
      });
      dbSend.mockResolvedValueOnce({}).mockRejectedValueOnce(conflict).mockResolvedValueOnce({});
      expect(await store.confirm(input)).toBe('invalid');
      const transaction = dbSend.mock.calls.at(-2)?.[0];
      expect(transaction).toBeInstanceOf(TransactWriteCommand);
      expect(transaction.input.TransactItems[1].Update.ConditionExpression).toContain('#status IN');
      expect(transaction.input.TransactItems).toHaveLength(3);
    }
  });

  it('照合の応答喪失後は保存済み結果を返し、別入力や障害を区別する', async () => {
    const store = new DynamoContactStore('contacts');
    const input = { key: 'key', fingerprint: 'hash', deviceId: 'device', caseNumber, codeHash: 'codehash', now: 100 };
    dbSend.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ Item: { fingerprint: 'hash', ttlAt: 200 } });
    expect(await store.confirm(input)).toBe('confirmed');
    dbSend.mockResolvedValueOnce({ Item: { fingerprint: 'other', ttlAt: 200 } });
    expect(await store.confirm(input)).toBe('conflict');
    const failure = new Error('storage failed');
    dbSend.mockResolvedValueOnce({}).mockRejectedValueOnce(failure).mockResolvedValueOnce({});
    await expect(store.confirm(input)).rejects.toBe(failure);
  });

  it('発行は日次枠とコード登録を同一トランザクションで制限する', async () => {
    const store = new DynamoContactStore('contacts');
    const input = { deviceId: 'device', codeHash: 'hash', day: '2026-12-16', now: 100, expiresAt: 200 };
    dbSend.mockResolvedValueOnce({});
    expect(await store.issue(input)).toBe(true);
    const transaction = dbSend.mock.calls[0]?.[0];
    expect(transaction).toBeInstanceOf(TransactWriteCommand);
    expect(JSON.stringify(transaction.input)).toContain('#count < :limit');
    dbSend.mockRejectedValueOnce(Object.assign(new Error(), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    }));
    expect(await store.issue(input)).toBe(false);
    const mixedFailure = Object.assign(new Error('private storage failure'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'ProvisionedThroughputExceeded' }],
    });
    dbSend.mockRejectedValueOnce(mixedFailure);
    await expect(store.issue(input)).rejects.toBe(mixedFailure);
    dbSend.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(store.issue(input)).rejects.toThrow();
  });
});

describe('暗号化・管理認可', () => {
  it('本文を KMS のデータキーとケース単位の認証付き暗号で保護し改変を拒否する', async () => {
    const masterKey = Buffer.alloc(32, 7);
    kmsSend.mockImplementation(async (command: unknown) => {
      if (command instanceof GenerateDataKeyCommand) return { Plaintext: Buffer.from(masterKey), CiphertextBlob: Buffer.of(1) };
      if (command instanceof DecryptCommand) return { Plaintext: Buffer.from(masterKey) };
      throw new Error();
    });
    const secure = new KmsContactCipher('key');
    const encrypted = await secure.encrypt(caseNumber, '本文');
    expect(Buffer.from(encrypted.ciphertext).includes(Buffer.from('本文'))).toBe(false);
    expect(await secure.decrypt(caseNumber, encrypted)).toBe('本文');
    await expect(secure.decrypt(key, encrypted)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('販売管理と問い合わせ管理は相互のグループだけでは認可しない', async () => {
    const pair = await generateKeyPair('RS256');
    const issuer = 'https://example.com/pool';
    const verifier = contactAdminVerifier(issuer, 'client', async () => pair.publicKey);
    const token = async (group: string) => new SignJWT({ token_use: 'id', 'cognito:groups': [group] })
      .setProtectedHeader({ alg: 'RS256' }).setIssuer(issuer).setAudience('client')
      .setSubject(caseNumber).setIssuedAt().setExpirationTime('5m').sign(pair.privateKey);
    expect(await verifier(await token('sales-admin'))).toBeUndefined();
    expect(await verifier(await token('contact-admin'))).toBe(caseNumber);
    const salesVerifier = cognitoAdminVerifier(issuer, 'client', async () => pair.publicKey);
    expect(await salesVerifier(await token('contact-admin'))).toBeUndefined();
    expect(await salesVerifier(await token('sales-admin'))).toBe(caseNumber);
    const detail = vi.fn();
    const admin = createContactAdmin({ list: vi.fn(), detail, update: vi.fn(), remove: vi.fn(), complete: vi.fn() }, verifier);
    expect((await admin({ method: 'GET', path: `/v1/admin/contacts/${caseNumber}`, body: '', authorization: `Bearer ${await token('sales-admin')}` })).statusCode).toBe(401);
    expect(detail).not.toHaveBeenCalled();
  });

  it('管理詳細は監査が失敗すると本文を復号しない', async () => {
    const decrypt = vi.fn(cipher.decrypt);
    const store = new DynamoContactAdminStore('contacts', { ...cipher, decrypt }, () => 100_000);
    dbSend.mockResolvedValueOnce({ Item: { ttlAt: 200, encrypted: {} } }).mockRejectedValueOnce(new Error('audit failed'));
    await expect(store.detail(caseNumber, 'admin')).rejects.toThrow();
    expect(dbSend.mock.calls[0]?.[0]).toBeInstanceOf(GetCommand);
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('営業日と7日目の日次再通知を判定し、通知予定を状態更新と同時に保存する', async () => {
    const createdAt = Date.parse('2026-12-14T03:00:00Z') / 1000;
    const item = {
      caseNumber, category: 'privacy_request' as const, status: 'unconfirmed' as const,
      revision: key, createdAt, ttlAt: createdAt + 30 * 86_400,
    };
    const tuesday = Date.parse('2026-12-15T12:00:00Z') / 1000;
    expect(contactReminderDue(item, tuesday, () => false)).toBe(true);
    expect(contactReminderDue(item, tuesday, () => true)).toBe(false);
    const sunday = Date.parse('2026-12-20T12:00:00Z') / 1000;
    expect(contactReminderDue({ ...item, status: 'reviewed' }, sunday, () => true)).toBe(true);
    expect(contactReminderDue({ ...item, reminderDay: '2026-12-15' }, tuesday, () => false)).toBe(false);
    dbSend.mockResolvedValueOnce({});
    const reminder = new DynamoContactReminder('contacts', () => false, () => tuesday * 1000);
    expect(await reminder.schedule(item)).toBe('scheduled');
    expect(dbSend.mock.calls[0]?.[0]).toBeInstanceOf(TransactWriteCommand);
    expect(dbSend.mock.calls[0]?.[0].input.TransactItems).toHaveLength(2);
  });

  it('請求終了時は消費済みコードと通知を削除し最小限の証跡だけを残す', async () => {
    const now = 1_800_000_000;
    const hash = 'a'.repeat(64);
    dbSend.mockResolvedValueOnce({ Item: { createdAt: now - 86_400, matchedDeviceId: 'device', codeHash: hash } })
      .mockResolvedValueOnce({});
    const store = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    await store.complete(caseNumber, 'admin', 'unable_to_verify');
    const items = dbSend.mock.calls[1]?.[0].input.TransactItems as Array<Record<string, unknown>>;
    const transaction = JSON.stringify(items);
    expect(transaction).toContain(`CODE#${hash}`);
    expect(transaction).toContain(`NOTICE#${caseNumber}`);
    const proof = items.find((item) => JSON.stringify(item).includes(`PROOF#${caseNumber}`));
    expect(JSON.stringify(proof)).not.toContain('device');
    expect(JSON.stringify(proof)).not.toContain(hash);
  });

  it('照合済み匿名記録の実処理が未接続の間は完了証跡を作らない', async () => {
    const now = 1_800_000_000;
    dbSend.mockResolvedValueOnce({ Item: {
      createdAt: now - 60, matchedDeviceId: 'device', codeHash: 'a'.repeat(64),
    } });
    const store = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    await expect(store.complete(caseNumber, 'admin', 'completed')).rejects.toThrow();
    expect(dbSend).toHaveBeenCalledTimes(1);
  });

  it('一般問い合わせの完了は revision 条件、再通知削除と監査を同時に確定する', async () => {
    const now = 1_800_000_000;
    dbSend.mockResolvedValueOnce({ Item: { createdAt: now - 86_400 } }).mockResolvedValueOnce({});
    const store = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    await store.update(caseNumber, 'admin', 'completed', key);
    const command = dbSend.mock.calls[1]?.[0];
    expect(command).toBeInstanceOf(TransactWriteCommand);
    const items = command.input.TransactItems as Array<Record<string, unknown>>;
    const update = JSON.stringify(items[0]);
    expect(update).toContain('#category <> :privacy');
    expect(update).toContain('revision = :expectedRevision');
    expect(update).toContain('completedFromRevision');
    expect(JSON.stringify(items)).toContain('REMINDER#');
    expect(JSON.stringify(items)).not.toContain('"sk":"PENDING"');
    expect(JSON.stringify(items)).toContain(`AUDIT#${caseNumber}`);
    expect(JSON.stringify(items)).not.toContain('replyTo');
  });

  describe('問い合わせ専用データの失効', () => {
    it('期限到来だけを条件付きで削除し、並行更新と次ページを保持する', async () => {
      const next = { pk: 'CASE#next', sk: 'CASE' };
      const expired = [
        { pk: `CASE#${caseNumber}`, sk: 'CASE', ttlAt: 100 },
        { pk: `IDEM#${'b'.repeat(64)}`, sk: 'RESULT', ttlAt: 99 },
      ];
      dbSend.mockResolvedValueOnce({ Items: expired, LastEvaluatedKey: next })
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(Object.assign(new Error('changed'), { name: 'ConditionalCheckFailedException' }));
      const worker = new DynamoContactExpiration('contacts', () => 100_000);
      expect(await worker.deletePage()).toEqual({ deleted: 1, changed: 1, cursor: next });
      const scan = dbSend.mock.calls[0]?.[0];
      expect(scan).toBeInstanceOf(ScanCommand);
      expect(scan.input.ConsistentRead).toBe(true);
      const removal = dbSend.mock.calls[1]?.[0];
      expect(removal).toBeInstanceOf(DeleteCommand);
      expect(removal.input.ConditionExpression).toContain('ttlAt = :ttl');
      expect(removal.input.ExpressionAttributeValues).toEqual({ ':ttl': 100, ':now': 100 });
    });

    describe('確認済み端末記録の開示', () => {
      const matched = {
        category: 'privacy_request', status: 'in_progress', ttlAt: 200,
        matchedDeviceId: 'device', codeHash: 'a'.repeat(64),
      };

      it('認可済み管理者に確認済みの端末情報だけを監査後に返す', async () => {
        const disclosure = new DynamoContactDeviceDisclosure('contacts', 'devices', () => 100_000);
        dbSend.mockResolvedValueOnce({ Item: matched })
          .mockResolvedValueOnce({ Item: { platform: 'ios', lastSeenAt: 90, ttlAt: 200, appAttestPublicKey: 'secret' } })
          .mockResolvedValueOnce({});
        expect(await disclosure.disclose(caseNumber, 'admin')).toEqual({ device: { platform: 'ios', lastSeenAt: 90 } });
        const audit = dbSend.mock.calls[2]?.[0];
        expect(audit).toBeInstanceOf(TransactWriteCommand);
        expect(audit.input.TransactItems[0].ConditionCheck.ConditionExpression).toContain('matchedDeviceId = :device');
        expect(JSON.stringify(audit.input.TransactItems[1])).not.toContain('matchedDeviceId');
        expect(JSON.stringify(audit.input.TransactItems[1])).not.toContain(matched.codeHash);
      });

      it('未確認・期限切れ・監査失敗・確認後の競合では開示しない', async () => {
        const disclosure = new DynamoContactDeviceDisclosure('contacts', 'devices', () => 100_000);
        for (const item of [{ ...matched, matchedDeviceId: undefined }, { ...matched, ttlAt: 100 }]) {
          dbSend.mockResolvedValueOnce({ Item: item });
          await expect(disclosure.disclose(caseNumber, 'admin')).rejects.toThrow();
        }
        dbSend.mockResolvedValueOnce({ Item: matched })
          .mockResolvedValueOnce({ Item: { platform: 'ios', lastSeenAt: 90, ttlAt: 200 } })
          .mockRejectedValueOnce(new Error('audit or condition failed'));
        await expect(disclosure.disclose(caseNumber, 'admin')).rejects.toThrow();
        dbSend.mockResolvedValueOnce({ Item: matched })
          .mockResolvedValueOnce({ Item: { platform: 'ios', lastSeenAt: 90, ttlAt: 100 } })
          .mockResolvedValueOnce({});
        expect(await disclosure.disclose(caseNumber, 'admin')).toEqual({ device: null });
      });

      it('管理認証がない場合や接続がない場合は専用操作を呼び出さない', async () => {
        const discloseDevice = vi.fn().mockResolvedValue({ device: null });
        const store = { list: vi.fn(), detail: vi.fn(), update: vi.fn(), remove: vi.fn(), complete: vi.fn(), discloseDevice };
        const request = { method: 'GET', path: `/v1/admin/contacts/${caseNumber}/device`, body: '' };
        const admin = createContactAdmin(store, async () => 'admin');
        expect((await admin(request)).statusCode).toBe(401);
        expect(discloseDevice).not.toHaveBeenCalled();
        expect((await admin({ ...request, authorization: 'Bearer a.b.c' })).statusCode).toBe(200);
        expect(discloseDevice).toHaveBeenCalledWith(caseNumber, 'admin');
        const disabled = createContactAdmin({ ...store, discloseDevice: undefined }, async () => 'admin');
        expect((await disabled({ ...request, authorization: 'Bearer a.b.c' })).statusCode).toBe(503);
      });
    });

    it('削除障害や専用外の項目は成功扱いせず、カーソルを進めない', async () => {
      const worker = new DynamoContactExpiration('contacts', () => 100_000);
      dbSend.mockResolvedValueOnce({ Items: [{ pk: 'OTHER#key', sk: 'DATA', ttlAt: 99 }] });
      await expect(worker.deletePage()).rejects.toThrow();
      expect(dbSend).toHaveBeenCalledTimes(1);
      dbSend.mockResolvedValueOnce({ Items: [{ pk: `CODE#${'a'.repeat(64)}`, sk: 'CODE', ttlAt: 99 }] })
        .mockRejectedValueOnce(new Error('storage failed'));
      await expect(worker.deletePage()).rejects.toThrow('storage failed');
    });
  });

  it('完了応答喪失後の同一操作は成功し、競合や別の管理者は拒否する', async () => {
    const now = 1_800_000_000;
    const existing = { createdAt: now - 100 };
    const conflict = Object.assign(new Error('conditional'), {
      name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    });
    const store = new DynamoContactAdminStore('contacts', cipher, () => now * 1000);
    dbSend.mockResolvedValueOnce({ Item: existing })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ Item: {
        status: 'completed', category: 'bug', completedBy: 'admin',
        completedFromRevision: key, ttlAt: now + 100,
      } });
    await expect(store.update(caseNumber, 'admin', 'completed', key)).resolves.toBeUndefined();
    dbSend.mockResolvedValueOnce({ Item: existing })
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ Item: {
        status: 'completed', category: 'bug', completedBy: 'another-admin',
        completedFromRevision: key, ttlAt: now + 100,
      } });
    await expect(store.update(caseNumber, 'admin', 'completed', key)).rejects.toBeInstanceOf(ContactAdminConflict);
    dbSend.mockResolvedValueOnce({ Item: existing })
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ Item: { status: 'in_progress', category: 'privacy_request', ttlAt: now + 100 } });
    await expect(store.update(caseNumber, 'admin', 'completed', key)).rejects.toBeInstanceOf(ContactAdminConflict);
    dbSend.mockRejectedValueOnce(conflict);
    await expect(store.update(caseNumber, 'admin', 'reviewed', key)).rejects.toBeInstanceOf(ContactAdminConflict);
    dbSend.mockResolvedValueOnce({});
    await expect(store.update(caseNumber, 'admin', 'completed', key)).rejects.toBeInstanceOf(ContactAdminConflict);
  });

  it('完了済みケースは再通知を生成・送信せず、保管障害時も送信しない', async () => {
    const now = 1_800_000_000;
    const item = {
      caseNumber, category: 'bug' as const, status: 'completed' as const,
      revision: key, createdAt: now - 10 * 86_400, ttlAt: now + 100,
    };
    const reminder = new DynamoContactReminder('contacts', () => false, () => now * 1000);
    expect(contactReminderDue(item, now, () => false)).toBe(false);
    expect(await reminder.schedule(item)).toBe('not_due');
    expect(dbSend).not.toHaveBeenCalled();
    const sender = vi.fn();
    const notifier = new DynamoContactNotifier('contacts', { send: sender }, () => now * 1000);
    const notice = { caseNumber, category: 'bug', ttlAt: now + 100 };
    dbSend.mockResolvedValueOnce({ Item: notice })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), {
        name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
      }));
    await notifier.send(caseNumber, '2026-12-16');
    expect(sender).not.toHaveBeenCalled();
    dbSend.mockResolvedValueOnce({ Item: notice }).mockRejectedValueOnce(new Error('database unavailable'));
    await expect(notifier.send(caseNumber, '2026-12-16')).rejects.toThrow();
    expect(sender).not.toHaveBeenCalled();
  });

  it('管理 API は完了状態と期待 revision を渡し、競合を409で返す', async () => {
    const update = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ContactAdminConflict());
    const admin = createContactAdmin({
      list: vi.fn(), detail: vi.fn(), update, remove: vi.fn(), complete: vi.fn(),
    }, async () => 'admin');
    const input = {
      method: 'POST', path: `/v1/admin/contacts/${caseNumber}/status`,
      authorization: 'Bearer a.b.c', body: JSON.stringify({ state: 'completed', expectedRevision: key }),
    };
    expect((await admin(input)).statusCode).toBe(200);
    expect(update).toHaveBeenCalledWith(caseNumber, 'admin', 'completed', key);
    expect((await admin(input)).statusCode).toBe(409);
  });
});
