import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:https';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatApi } from '../src/handlers/chat-api.js';
import { GuardCallPermitVerifier } from '../src/integrations/cost-guard-call-permit.js';
import { closedTestGrantKey, closedTestGuard, closedTestPermitService, closedTestPricingKey } from '../src/integrations/closed-test-calls.js';
import { CostGuardSwitches } from '../src/integrations/cost-guard-switches.js';
import { LocalMockAiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { attachDistributionListener, QwenDistributionRelay, qwenDistributionPath } from '../src/integrations/qwen-distribution-relay.js';
import { createDistributionServer, loadDistributionEntryConfig } from '../src/qwen-distribution-server.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';
import { MemoryCostGuardStore } from '../src/repositories/cost-guard-store.js';
import { bearer, testDeviceAuth, TEST_DEVICE_TOKEN_SECRET } from './support/device-auth.js';

async function setup(budget = 1_000_000) {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 15, 12) });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const verifier = new GuardCallPermitVerifier([{ keyId: 'test', publicKey }]);
  const store = new MemoryCostGuardStore();
  const switches = new CostGuardSwitches(store);
  await switches.changeManual('call', 'on', 'off', null, 'admin', 'recovery');
  const service = closedTestPermitService(store, JSON.stringify({
    keyId: 'test', privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    leaseMs: 30_000, stopMarginMs: 1000,
  }));
  const { calls, entitlement } = closedTestGuard(store, verifier, 30_000, 1000);
  const deviceId = randomUUID();
  const grant = closedTestGrantKey(deviceId);
  await store.transact(async (tx) => {
    await tx.get(grant);
    await tx.get(closedTestPricingKey);
    tx.put(grant, { enabled: true, expiresAtMs: Date.now() + 600_000 });
    tx.put(closedTestPricingKey, {
      microyenPerMinute: 60_000, setupMicroyen: 100,
      budget: { dayMicroyen: budget, monthMicroyen: budget },
    });
  });
  const isBlocked = vi.fn(async () => false);
  const api = createChatApi({
    localMode: false, deviceAuth: testDeviceAuth(), repository: new MemoryChatRepository(),
    aiProvider: new LocalMockAiProvider(), personaConfig: await loadPersonaConfig(),
    idempotencySecret: 'test-only-idempotency-key'.repeat(2),
    commercial: { userOperations: { isBlocked, report: async () => {} }, qwenCalls: service,
      costGuardSwitches: switches },
  });
  const token = bearer(deviceId, 'android');
  const request = async (path: string, authorization = token) => {
    const response = await api.handle({
      path: '/v1/calls/' + path, method: path === 'access' || path.endsWith('/status') ? 'GET' : 'POST',
      headers: { authorization, 'content-type': 'application/json' }, sourceIp: '127.0.0.1', body: '{}',
    });
    return { code: response.statusCode, body: JSON.parse(response.body as string) };
  };
  expect(await request('access')).toEqual({ code: 200, body: { allowed: true } });
  expect((await request('access', bearer(randomUUID(), 'android'))).code).not.toBe(200);
  isBlocked.mockResolvedValueOnce(true);
  expect((await request('access')).code).not.toBe(200);
  const issued = await request('start-permits');
  expect(issued.code).toBe(200);
  const { callId, startPermit } = issued.body;
  const start = {
    type: 'call.start', callId, startPermit, accessToken: token.substring(7), idempotencyKey: randomUUID(),
    learningLanguage: 'ja', conversationMode: 'daily', voiceType: 'female', collectFeedback: false,
  };
  const events: Record<string, unknown>[] = [];
  const connect = vi.fn(async () => ({ connectedAtMs: Date.now(), connectedAtMonotonicMs: performance.now() }));
  const stop = vi.fn(async () => ({
    kind: 'disconnected' as const, connection: await connect.mock.results[0]!.value,
    disconnectedAtMs: Date.now(), disconnectedAtMonotonicMs: performance.now(),
  }));
  const generate = vi.fn(async () => ({ audio: Buffer.from([1, 2]), transcript: '安全な応答', matchesAudio: true }));
  const safety = vi.fn(async (): Promise<'allow' | 'block'> => 'allow');
  const relay = (usePcm = false) => new QwenDistributionRelay({
    calls, verifier, isBlocked, tokenSecret: TEST_DEVICE_TOKEN_SECRET, requestedMs: 60_000,
    detector: usePcm ? undefined : { ended: () => true, reset: () => {} },
    send: (message) => { events.push(JSON.parse(message)); },
    upstream: { connect, stop, generate, transcribe: async () => '合成入力' },
    entitlement,
    callEnabled: async () => true, occupationEnabled: async () => false, validateScenario: async () => false,
    safety: { check: safety },
  });
  return { calls, deviceId, relay, events, request, start, connect, stop, generate, safety, isBlocked, store, grant };
}

afterEach(() => vi.useRealTimers());

describe('配布用通話中継の起動設定', () => {
  it('ZDR未受入なら偽依存を使っても配布用待受を構築しない', () => {
    const dependencies = vi.fn();
    expect(() => createDistributionServer({ cert: 'test', key: 'test' }, 1, dependencies))
      .toThrow('ZDR確認が未受入');
    expect(dependencies).not.toHaveBeenCalled();
  });

  it('承認フラグと設定が揃うまで秘密ファイルを読まず拒否する', () => {
    expect(() => loadDistributionEntryConfig({})).toThrow('配布用通話中継の実接続は承認されていません。');
    expect(() => loadDistributionEntryConfig({
      HALOLANG_DISTRIBUTION_CONFIRM_REAL: 'yes',
    })).toThrow('配布用通話中継の設定が不足しています。');
  });
});

describe('配布用の端末認証・許可発行・原価予約・模擬音声', () => {
  it.each([true, false])('開始許可の後でも期限切れ・取消済みの端末は拒否する（enabled=%s）', async (enabled) => {
    const f = await setup();
    await f.store.transact(async tx => {
      await tx.get(f.grant);
      tx.put(f.grant, { enabled, expiresAtMs: Date.now() + (enabled ? 0 : 60_000) });
    });
    expect((await f.request('access')).code).not.toBe(200);
    expect((await f.request('start-permits')).code).not.toBe(200);
    await f.relay().receive(JSON.stringify(f.start));
    expect(f.connect).not.toHaveBeenCalled();
    expect((await f.request(f.start.callId + '/stop')).body.status).toBe('neverStarted');
  });

  it('開始許可の構成エラーに秘密値を含めない', () => {
    expect(() => closedTestPermitService(new MemoryCostGuardStore(), 'invalid-secret'))
      .toThrow(/^配布用通話の開始許可設定が不正です。$/);
  });

  it('長い無音と短い雑音では上流に渡さず、分割された発話と400msの無音で一度だけ応答する', async () => {
    const f = await setup();
    const session = f.relay(true);
    await session.receive(JSON.stringify(f.start));
    const append = (pcm: Buffer) => session.receive(JSON.stringify({
      type: 'input_audio.append', audio: pcm.toString('base64'),
    }));
    for (let i = 0; i < 32; ++i) await append(Buffer.alloc(32_000));
    await append(Buffer.alloc(640, 4));
    await append(Buffer.alloc(12_800));
    await append(Buffer.alloc(3_200, 4));
    await session.receive(JSON.stringify({ type: 'input_audio.clear' }));
    await append(Buffer.alloc(12_800));
    expect(f.generate).not.toHaveBeenCalled();
    await append(Buffer.alloc(318, 4));
    await append(Buffer.alloc(2_882, 4));
    await append(Buffer.alloc(12_798));
    expect(f.generate).not.toHaveBeenCalled();
    await append(Buffer.alloc(2));
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.events.map(e => e.type)).toEqual(['call.connected', 'call.input_stopped', 'call.response']);
    await session.disconnect();
  });

  it('専用TLS経路に限定し、平文・クエリ・ブラウザー・上限超過を接続前に拒否する', () => {
    const server = createServer();
    const deps = vi.fn(() => { throw new Error(); });
    expect(() => attachDistributionListener(server, 0, deps)).toThrow();
    const sockets = attachDistributionListener(server, 1, deps);
    expect(() => attachDistributionListener(server, 1, deps)).toThrow();
    expect(sockets.options).toMatchObject({ maxPayload: 65_536, perMessageDeflate: false });
    const upgrade = vi.spyOn(sockets, 'handleUpgrade').mockImplementation(() => {});
    const socket = { encrypted: true, destroy: vi.fn() };
    const send = (url = qwenDistributionPath, headers = {}) =>
      server.emit('upgrade', { url, headers }, socket, Buffer.alloc(0));
    send('/v1/calls');
    send(qwenDistributionPath + '?token=x');
    send(undefined, { origin: 'https://example.org' });
    send(undefined, { 'sec-websocket-protocol': 'test' });
    socket.encrypted = false;
    send();
    socket.encrypted = true;
    send();
    sockets.clients.add(Object.create(WebSocket.prototype));
    send();
    expect(socket.destroy).toHaveBeenCalledTimes(6);
    expect(upgrade).toHaveBeenCalledOnce();
    expect(deps).not.toHaveBeenCalled();
    sockets.clients.clear();
    sockets.close();
  });
  it('許可を一度だけ消費し、応答を検査してから送信し、停止要求後も未確定原価を保持する', async () => {
    const f = await setup();
    const session = f.relay();
    await session.receive(JSON.stringify(f.start));
    expect(f.events).toEqual([{ type: 'call.connected' }]);
    await f.relay().receive(JSON.stringify(f.start));
    expect(f.events.pop()).toEqual({ type: 'call.error', code: 'CALL_NOT_AUTHORIZED' });
    expect(f.connect).toHaveBeenCalledOnce();
    await session.receive(JSON.stringify({ type: 'input_audio.append', audio: 'AQI=' }));
    expect(f.safety).toHaveBeenCalledTimes(2);
    expect(f.events.map(e => e.type)).toEqual(['call.connected', 'call.input_stopped', 'call.response']);
    expect(f.events[2]).toMatchObject({ audio: 'AQI=', transcript: '安全な応答' });
    const { callId } = f.start;
    expect((await f.request(callId + '/status', bearer(randomUUID(), 'android'))).body.status).toBe('unknown');
    expect((await f.request(callId + '/stop')).body.status).toBe('inProgress');
    await vi.advanceTimersByTimeAsync(3000);
    await session.disconnect();
    expect(f.stop).toHaveBeenCalledOnce();
    expect((await f.request(callId + '/status')).body.status).toBe('stoppedSettlementPending');
  });

  it.each(['署名', '期限', '別端末', '無効トークン', '停止', '予算', '利用停止'] as const)(
    '%sの問題を検出したら上流接続しない', async (reason) => {
      const f = await setup(reason === '予算' ? 1 : undefined);
      if (reason === '署名') f.start.startPermit += 'x';
      if (reason === '期限') await vi.advanceTimersByTimeAsync(300_000);
      if (reason === '別端末') f.start.accessToken = bearer(randomUUID(), 'android').substring(7);
      if (reason === '無効トークン') f.start.accessToken = 'invalid';
      if (reason === '停止') expect((await f.request(f.start.callId + '/stop')).body.status).toBe('neverStarted');
      if (reason === '利用停止') f.isBlocked.mockResolvedValue(true);
      await f.relay().receive(JSON.stringify(f.start));
      expect(f.events).toEqual([{ type: 'call.error', code: reason === '予算' ? 'FEATURE_PAUSED' :
        reason === '無効トークン' ? 'UNAUTHENTICATED' : 'CALL_NOT_AUTHORIZED' }]);
      expect(f.connect).not.toHaveBeenCalled();
    },
  );

  it('出力検査で拒否されたら文字起こしと音声を送信しない', async () => {
    const f = await setup();
    const relay = f.relay();
    f.safety.mockResolvedValueOnce('allow').mockResolvedValueOnce('block');
    await relay.receive(JSON.stringify({ ...f.start, collectFeedback: true }));
    await relay.receive(JSON.stringify({ type: 'input_audio.append', audio: 'AQI=' }));
    expect(f.events.map(e => e.type)).toEqual(['call.connected', 'call.input_stopped', 'call.error']);
    expect(f.stop).toHaveBeenCalledOnce();
  });
});
