import type { ConversationMode, LearningLanguage, VoiceType } from '../domain/chat-request.js';
import { parseCallRequest } from '../domain/call-request.js';
import { resolveCallInstructions, type PersonaConfig } from './persona-config.js';

const callsUrl = 'https://api.openai.com/v1/realtime/calls';
const maxSdpBytes = 256 * 1024;

export interface RealtimeCallSettings {
  readonly learningLanguage: LearningLanguage;
  readonly voiceType: VoiceType;
  readonly conversationMode: ConversationMode;
}

// SDP と通話 ID はメモリ内だけに保持し、プロバイダーのエラー本文もログに出さない。
export class RealtimeCallControl {
  constructor(private readonly apiKey: string, private readonly request?: typeof fetch) {}

  async createProbeCall(sdp: string): Promise<{ answer: string; callId: string }> {
    return this.create(sdp, {
      type: 'realtime', model: 'gpt-realtime-2.1', output_modalities: ['audio'],
      instructions: 'For this connectivity check, say only "HaloLang test".',
      audio: { input: { turn_detection: null } },
    });
  }

  async createCall(
    sdp: string,
    settings: RealtimeCallSettings,
    config: PersonaConfig,
  ): Promise<{ answer: string; callId: string }> {
    const request = parseCallRequest({ ...settings, offerSdp: sdp });
    const instructions = resolveCallInstructions(config, request);
    return this.create(sdp, {
      type: 'realtime',
      model: 'gpt-realtime-2.1',
      output_modalities: ['audio'],
      instructions,
      audio: {
        input: {
          transcription: { model: 'gpt-4o-mini-transcribe' },
          turn_detection: { type: 'server_vad' },
        },
        output: { voice: request.voiceType === 'female' ? 'marin' : 'cedar' },
      },
    });
  }

  private async create(
    sdp: string,
    session: Record<string, unknown>,
  ): Promise<{ answer: string; callId: string }> {
    if (!this.request) throw new Error('ZDR確認が未受入のため通話を開始できません。');
    if (!sdp.startsWith('v=0') || Buffer.byteLength(sdp, 'utf8') > maxSdpBytes) {
      throw new Error('SDP 要求が不正です。');
    }
    const body = new FormData();
    body.set('sdp', sdp);
    body.set('session', JSON.stringify(session));
    const result = await this.request(callsUrl, {
      method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}` },
      redirect: 'error', body, signal: AbortSignal.timeout(10_000),
    });
    if (!result.ok) throw new Error('プロバイダーの通話開始応答を確認できません。');
    const location = new URL(result.headers.get('location') ?? '', callsUrl);
    const callId = /^\/v1\/realtime\/calls\/([A-Za-z0-9_-]+)$/.exec(location.pathname)?.[1];
    if (location.origin !== new URL(callsUrl).origin || !callId) {
      throw new Error('停止対象の通話 ID が不明です。検証環境で停止を確認してください。');
    }
    try {
      const answer = await result.text();
      if (!answer.startsWith('v=0') || Buffer.byteLength(answer, 'utf8') > maxSdpBytes) {
        throw new Error('SDP 応答が不正です。');
      }
      return { answer, callId };
    } catch (error) {
      await this.hangup(callId);
      throw error;
    }
  }

  async hangup(callId: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]+$/.test(callId)) throw new Error('停止対象の通話 ID が不正です。');
    const result = await (this.request ?? fetch)(`${callsUrl}/${callId}/hangup`, {
      method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}` },
      redirect: 'error', signal: AbortSignal.timeout(5_000),
    });
    if (!result.ok) throw new Error('プロバイダーの停止受付を確認できません。');
  }
}
