import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { RealtimeSideband } from '../src/integrations/realtime-sideband.js';

let server: WebSocketServer | undefined;

afterEach(async () => {
  if (!server) return;
  for (const client of server.clients) client.terminate();
  await new Promise<void>((resolve, reject) => {
    server?.close((error) => error ? reject(error) : resolve());
  });
  server = undefined;
});

it.each([true, false])('既定の監視接続を拒否して停止を要求する（停止受付=%s）', async (accepted) => {
  const moderate = vi.fn().mockResolvedValue(false);
  const hangup = accepted ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('test'));
  const sideband = new RealtimeSideband('test-only', moderate, hangup);
  await expect(sideband.open('rtc_test', 10_000)).rejects.toThrow(
    accepted ? '通話監視に接続できません' : '停止の受付も確認できません',
  );
  expect(hangup).toHaveBeenCalledWith('rtc_test');
  expect(moderate).not.toHaveBeenCalled();
});

async function setup(
  moderate: (texts: readonly string[]) => Promise<boolean>,
  hangup: (callId: string) => Promise<void>,
) {
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('監視先を作成できません。');
  const connection = once(server, 'connection');
  const sideband = new RealtimeSideband(
    'test-only', moderate, hangup,
    () => new WebSocket(`ws://127.0.0.1:${address.port}`),
  );
  const session = await sideband.open('rtc_test', 10_000);
  const [peer] = await connection as [WebSocket];
  return { peer, session };
}

it('危険な字幕の検知時に応答停止を送って通話終了を要求する', async () => {
  const moderate = vi.fn().mockResolvedValue(true);
  const hangup = vi.fn().mockResolvedValue(undefined);
  const { peer, session } = await setup(moderate, hangup);
  const cancellation = once(peer, 'message');
  peer.send(JSON.stringify({
    type: 'response.output_audio_transcript.done', transcript: 'test',
  }));
  const [message] = await cancellation;
  expect(JSON.parse(String(message))).toEqual({ type: 'response.cancel' });
  await expect(session.finished).resolves.toEqual({
    reason: 'moderation', stopAccepted: true,
  });
  expect(moderate).toHaveBeenCalledWith(['test']);
  expect(hangup).toHaveBeenCalledWith('rtc_test');
});

it('監視の切断時は終了を要求し、受付失敗を区別する', async () => {
  const hangup = vi.fn().mockRejectedValue(new Error('unavailable'));
  const { peer, session } = await setup(async () => false, hangup);
  peer.terminate();
  await expect(session.finished).resolves.toEqual({
    reason: 'monitoring', stopAccepted: false,
  });
  expect(hangup).toHaveBeenCalledOnce();
});

it('モデレーション不能時は通話を終了する', async () => {
  const hangup = vi.fn().mockResolvedValue(undefined);
  const { peer, session } = await setup(async () => { throw new Error('unavailable'); }, hangup);
  peer.send(JSON.stringify({
    type: 'conversation.item.input_audio_transcription.completed', transcript: 'test',
  }));
  await expect(session.finished).resolves.toEqual({
    reason: 'monitoring', stopAccepted: true,
  });
  expect(hangup).toHaveBeenCalledOnce();
});

it('監視を停止するときもプロバイダーへ通話終了を要求する', async () => {
  const hangup = vi.fn().mockResolvedValue(undefined);
  const { session } = await setup(async () => false, hangup);
  session.stop();
  await expect(session.finished).resolves.toEqual({
    reason: 'ended', stopAccepted: true,
  });
  expect(hangup).toHaveBeenCalledOnce();
});

it('監視時間の上限に達した場合は通話を終了する', async () => {
  const hangup = vi.fn().mockResolvedValue(undefined);
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('監視先を作成できません。');
  const sideband = new RealtimeSideband(
    'test-only', async () => false, hangup,
    () => new WebSocket(`ws://127.0.0.1:${address.port}`),
  );
  const session = await sideband.open('rtc_test', 100);
  await expect(session.finished).resolves.toEqual({ reason: 'limit', stopAccepted: true });
  expect(hangup).toHaveBeenCalledOnce();
});

it('字幕の失敗や不正な監視イベントを受け取ったら通話を終了する', async () => {
  const hangup = vi.fn().mockResolvedValue(undefined);
  const { peer, session } = await setup(async () => false, hangup);
  peer.send(JSON.stringify({ type: 'conversation.item.input_audio_transcription.failed' }));
  await expect(session.finished).resolves.toEqual({
    reason: 'monitoring', stopAccepted: true,
  });
  expect(hangup).toHaveBeenCalledOnce();
});

it('端末から通話設定が変更されたら監視を継続せず停止する', async () => {
  const hangup = vi.fn().mockResolvedValue(undefined);
  const { peer, session } = await setup(async () => false, hangup);
  peer.send(JSON.stringify({ type: 'session.updated' }));
  await expect(session.finished).resolves.toEqual({
    reason: 'monitoring', stopAccepted: true,
  });
  expect(hangup).toHaveBeenCalledOnce();
});

it('端末から音声以外の入力が追加されたら通話を停止する', async () => {
  const hangup = vi.fn().mockResolvedValue(undefined);
  const { peer, session } = await setup(async () => false, hangup);
  peer.send(JSON.stringify({
    type: 'conversation.item.added',
    item: { role: 'user', content: [{ type: 'input_text', text: 'test' }] },
  }));
  await expect(session.finished).resolves.toEqual({
    reason: 'monitoring', stopAccepted: true,
  });
  expect(hangup).toHaveBeenCalledOnce();
});

it('監視接続の失敗時に停止受付も失敗した場合は区別する', async () => {
  const hangup = vi.fn().mockRejectedValue(new Error('unavailable'));
  server = new WebSocketServer({
    port: 0, host: '127.0.0.1', verifyClient: () => false,
  });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('監視先を作成できません。');
  const sideband = new RealtimeSideband(
    'test-only', async () => false, hangup,
    () => new WebSocket(`ws://127.0.0.1:${address.port}`),
  );
  await expect(sideband.open('rtc_test', 10_000)).rejects.toThrow('停止の受付');
  expect(hangup).toHaveBeenCalledOnce();
});
