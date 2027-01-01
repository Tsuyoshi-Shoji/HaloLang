import { afterEach, expect, it, vi } from 'vitest';
import { RealtimeCallControl } from '../src/integrations/realtime-call-control.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';

afterEach(() => vi.unstubAllGlobals());

it('実送信の既定構成では開始を拒否し、既存通話の停止は維持する', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', request);
  const control = new RealtimeCallControl('test-only');
  await expect(control.createProbeCall('v=0\r\n')).rejects.toThrow('ZDR確認が未受入');
  expect(request).not.toHaveBeenCalled();
  await control.hangup('rtc_test');
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    'https://api.openai.com/v1/realtime/calls/rtc_test/hangup',
    expect.objectContaining({ method: 'POST' }),
  );
});

it('SDP 応答が不正でも発行済みの通話をサーバーから停止する', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('invalid', {
      status: 201, headers: { location: '/v1/realtime/calls/rtc_test' },
    }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }));
  const control = new RealtimeCallControl('test-only', request);
  await expect(control.createProbeCall('v=0\r\n')).rejects.toThrow('SDP');
  expect(request.mock.calls[1]).toEqual([
    'https://api.openai.com/v1/realtime/calls/rtc_test/hangup',
    expect.objectContaining({ method: 'POST', redirect: 'error' }),
  ]);
});

it('開始時に確認した ID で停止し、外部の停止失敗を完了とみなさない', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('v=0\r\n', {
      status: 201, headers: { location: '/v1/realtime/calls/rtc_test' },
    }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const control = new RealtimeCallControl('test-only', request);
  const { callId } = await control.createProbeCall('v=0\r\n');
  await expect(control.hangup(callId)).rejects.toThrow('停止受付');
});

it('通話設定からサーバー側で指示を組み立て、字幕と音声を設定する', async () => {
  const config = await loadPersonaConfig();
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    new Response('v=0\r\nanswer', {
      status: 201, headers: { location: '/v1/realtime/calls/rtc_test' },
    }),
  );
  const control = new RealtimeCallControl('test-only', request);
  const result = await control.createCall('v=0\r\noffer', {
    learningLanguage: 'ko', voiceType: 'female', conversationMode: 'business',
  }, config);
  const body = request.mock.calls[0]?.[1]?.body;
  expect(body).toBeInstanceOf(FormData);
  if (!(body instanceof FormData)) throw new Error('FormData がありません。');
  const session = JSON.parse(String(body.get('session')));
  expect(session.instructions).toContain(config.conversation.languages.ko.instructions);
  expect(session.instructions).toContain(config.conversation.modes.business.instructions);
  expect(session.audio.input.transcription.model).toBe('gpt-4o-mini-transcribe');
  expect(session.audio.output.voice).toBe('marin');
  expect(result.callId).toBe('rtc_test');
});

it('不正または過大なSDPはプロバイダーへ送らない', async () => {
  const request = vi.fn<typeof fetch>();
  const control = new RealtimeCallControl('test-only', request);
  await expect(control.createProbeCall('invalid')).rejects.toThrow('SDP');
  await expect(control.createProbeCall(`v=0${'a'.repeat(256 * 1024)}`)).rejects.toThrow('SDP');
  expect(request).not.toHaveBeenCalled();
});
