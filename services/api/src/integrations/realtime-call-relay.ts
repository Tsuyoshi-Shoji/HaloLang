import type { Server } from 'node:https';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  resolveCallInstructions,
  type PersonaConfig,
} from './persona-config.js';
import type {
  ConversationMode,
  LearningLanguage,
} from '../domain/chat-request.js';

const realtimeModel = 'gpt-realtime-2.1';
const sampleRate = 24_000;
const maxCallDurationMs = 15 * 60 * 1_000;
const maxInputAudioBytes = 24_000;
const maxOutputAudioBytes = 3 * 1024 * 1024;
const maxTranscriptLength = 4_000;
const callPath = '/v1/realtime/calls';

type VoiceType = 'male' | 'female';

interface CallStart {
  readonly type: 'call.start';
  readonly accessToken: string;
  readonly learningLanguage: LearningLanguage;
  readonly conversationMode: ConversationMode;
  readonly voiceType: VoiceType;
}

interface RealtimeCallRelayDependencies {
  readonly apiKey: string;
  readonly localMode: boolean;
  readonly authorizeCallSession: (
    accessToken: string,
  ) => Promise<string>;
  readonly moderate: (texts: readonly string[]) => Promise<boolean>;
  readonly personaConfig: PersonaConfig;
}

interface BufferedResponse {
  readonly audio: Buffer[];
  audioBytes: number;
  transcript: string;
}

interface CallTurn {
  inputItemId?: string;
  awaitingResponse: boolean;
}

const languages = new Set<LearningLanguage>(['ja', 'en', 'zh-Hans', 'ko']);
const modes = new Set<ConversationMode>(['daily', 'business']);
const voices = new Set<VoiceType>(['male', 'female']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCallStart(value: unknown): CallStart | undefined {
  if (
    !isRecord(value) ||
    value.type !== 'call.start' ||
    typeof value.accessToken !== 'string' ||
    typeof value.learningLanguage !== 'string' ||
    !languages.has(value.learningLanguage as LearningLanguage) ||
    typeof value.conversationMode !== 'string' ||
    !modes.has(value.conversationMode as ConversationMode) ||
    typeof value.voiceType !== 'string' ||
    !voices.has(value.voiceType as VoiceType) ||
    Object.keys(value).some(
      (key) =>
        ![
          'type',
          'accessToken',
          'learningLanguage',
          'conversationMode',
          'voiceType',
        ].includes(key),
    )
  ) {
    return undefined;
  }
  return {
    type: 'call.start',
    accessToken: value.accessToken,
    learningLanguage: value.learningLanguage as LearningLanguage,
    conversationMode: value.conversationMode as ConversationMode,
    voiceType: value.voiceType as VoiceType,
  };
}

function sendJson(socket: WebSocket, value: Record<string, unknown>): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(value));
  }
}

function languageCode(language: LearningLanguage): string {
  return language === 'zh-Hans' ? 'zh' : language;
}

function parseJson(data: RawData): unknown {
  try {
    return JSON.parse(data.toString());
  } catch {
    return undefined;
  }
}

function closeQuietly(socket: WebSocket | undefined): void {
  if (
    socket &&
    (socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING)
  ) {
    socket.close();
  }
}

function originAllowed(origin: string | undefined, localMode: boolean): boolean {
  if (!origin) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (localMode) {
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1'].includes(url.hostname)
    );
  }
  const allowedOrigins = (process.env.CALL_REALTIME_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return allowedOrigins.includes(url.origin);
}

export function attachRealtimeCallRelay(
  server: Server,
  dependencies: RealtimeCallRelayDependencies,
): void {
  const websocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });

  server.on('upgrade', (request, socket, head) => {
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'https://localhost');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== callPath) {
      socket.destroy();
      return;
    }
    if (!originAllowed(request.headers.origin, dependencies.localMode)) {
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, (client) => {
      websocketServer.emit('connection', client, request);
    });
  });

  websocketServer.on('connection', (client) => {
    void serveCall(client, dependencies);
  });
}

async function serveCall(
  client: WebSocket,
  dependencies: RealtimeCallRelayDependencies,
): Promise<void> {
  let closing = false;
  let connected = false;
  let closeProvider = (): void => {};
  const turn: CallTurn = { awaitingResponse: false };
  const responses = new Map<string, BufferedResponse>();
  const timeout = setTimeout(() => {
    closing = true;
    sendJson(client, { type: 'call.error', code: 'CALL_TIMEOUT' });
    client.close(1000);
    closeProvider();
  }, maxCallDurationMs);
  timeout.unref();

  const fail = (code: string): void => {
    if (closing) return;
    closing = true;
    sendJson(client, { type: 'call.error', code });
    client.close(1011);
    closeProvider();
  };

  client.on('close', () => {
    closing = true;
    clearTimeout(timeout);
    closeProvider();
  });
  client.on('error', () => {
    closing = true;
    clearTimeout(timeout);
    closeProvider();
  });

  const startMessage = await new Promise<CallStart | undefined>((resolve) => {
    let settled = false;
    const finish = (value: CallStart | undefined): void => {
      if (settled) return;
      settled = true;
      clearTimeout(startTimer);
      client.off('close', handleClose);
      client.off('message', handleMessage);
      resolve(value);
    };
    const handleMessage = (data: RawData): void => {
      finish(parseCallStart(parseJson(data)));
    };
    const handleClose = (): void => finish(undefined);
    const startTimer = setTimeout(() => finish(undefined), 10_000);
    startTimer.unref();
    client.once('close', handleClose);
    client.once('message', handleMessage);
  });
  if (!startMessage || closing) {
    fail('INVALID_CALL_REQUEST');
    return;
  }

  try {
    await dependencies.authorizeCallSession(
      startMessage.accessToken,
    );
  } catch {
    fail('CALL_NOT_AUTHORIZED');
    return;
  }
  if (closing) return;

  const instructions = resolveCallInstructions(
    dependencies.personaConfig,
    startMessage,
  );
  const voice =
    startMessage.voiceType === 'female' ? 'marin' : 'cedar';
  const providerUrl = new URL('wss://api.openai.com/v1/realtime');
  providerUrl.searchParams.set('model', realtimeModel);
  const provider = new WebSocket(providerUrl, {
    headers: { Authorization: `Bearer ${dependencies.apiKey}` },
    handshakeTimeout: 10_000,
    maxPayload: 64 * 1024,
  });
  closeProvider = () => closeQuietly(provider);

  const end = (): void => {
    if (closing) return;
    closing = true;
    clearTimeout(timeout);
    closeProvider();
    sendJson(client, { type: 'call.ended' });
    client.close(1000);
  };
  const safetyBlocked = (): void => {
    sendJson(client, { type: 'call.safety_blocked' });
    end();
  };

  provider.on('open', () => {
    provider.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          type: 'realtime',
          output_modalities: ['audio'],
          instructions,
          audio: {
            input: {
              format: { type: 'audio/pcm', rate: sampleRate },
              transcription: {
                model: 'gpt-4o-mini-transcribe',
                language: languageCode(startMessage.learningLanguage),
              },
              turn_detection: {
                type: 'server_vad',
                create_response: false,
                interrupt_response: false,
              },
            },
            output: {
              format: { type: 'audio/pcm', rate: sampleRate },
              voice,
            },
          },
        },
      }),
    );
  });

  provider.on('message', (data) => {
    if (closing) return;
    void handleProviderMessage(
      data,
      client,
      provider,
      responses,
      turn,
      dependencies,
      () => !closing,
      () => {
        connected = true;
        sendJson(client, { type: 'call.connected' });
      },
      fail,
      safetyBlocked,
    );
  });
  provider.on('error', () => fail('PROVIDER_UNAVAILABLE'));
  provider.on('close', () => {
    if (!closing) {
      closing = true;
      clearTimeout(timeout);
      if (client.readyState === WebSocket.OPEN) {
        sendJson(client, { type: 'call.ended' });
        client.close(1000);
      }
    }
  });

  client.on('message', (data) => {
    if (!connected || closing || provider.readyState !== WebSocket.OPEN) {
      return;
    }
    const event = parseJson(data);
    if (!isRecord(event) || typeof event.type !== 'string') {
      fail('INVALID_CALL_EVENT');
      return;
    }
    if (event.type === 'call.end') {
      end();
      return;
    }
    if (
      event.type !== 'input_audio_buffer.append' ||
      typeof event.audio !== 'string' ||
      event.audio.length > maxInputAudioBytes * 2 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        event.audio,
      )
    ) {
      fail('INVALID_CALL_EVENT');
      return;
    }
    if (turn.inputItemId !== undefined || turn.awaitingResponse) return;
    sendJson(provider, { type: 'input_audio_buffer.append', audio: event.audio });
  });
}

async function handleProviderMessage(
  data: RawData,
  client: WebSocket,
  provider: WebSocket,
  responses: Map<string, BufferedResponse>,
  turn: CallTurn,
  dependencies: RealtimeCallRelayDependencies,
  isActive: () => boolean,
  onConnected: () => void,
  fail: (code: string) => void,
  safetyBlocked: () => void,
): Promise<void> {
  const event = parseJson(data);
  if (!isRecord(event) || typeof event.type !== 'string') {
    fail('INVALID_PROVIDER_EVENT');
    return;
  }
  if (event.type === 'error') {
    fail('PROVIDER_UNAVAILABLE');
    return;
  }
  if (event.type === 'session.updated') {
    onConnected();
    return;
  }
  if (event.type === 'input_audio_buffer.committed') {
    if (typeof event.item_id !== 'string' || turn.inputItemId || turn.awaitingResponse) {
      fail('INVALID_PROVIDER_EVENT');
      return;
    }
    turn.inputItemId = event.item_id;
    return;
  }
  if (event.type === 'conversation.item.input_audio_transcription.failed') {
    fail('SAFETY_CHECK_UNAVAILABLE');
    return;
  }
  if (event.type === 'conversation.item.input_audio_transcription.completed') {
    if (
      turn.inputItemId === undefined ||
      event.item_id !== turn.inputItemId ||
      turn.awaitingResponse ||
      typeof event.transcript !== 'string' ||
      !event.transcript.trim()
    ) {
      fail('SAFETY_CHECK_UNAVAILABLE');
      return;
    }
    turn.awaitingResponse = true;
    if (event.transcript.length > maxTranscriptLength) {
      fail('INPUT_TOO_LARGE');
      return;
    }
    try {
      if (await dependencies.moderate([event.transcript])) {
        if (isActive()) safetyBlocked();
        return;
      }
    } catch {
      fail('SAFETY_CHECK_UNAVAILABLE');
      return;
    }
    if (!isActive()) return;
    turn.inputItemId = undefined;
    sendJson(client, {
      type: 'call.transcript',
      role: 'user',
      text: event.transcript,
    });
    sendJson(provider, { type: 'response.create' });
    return;
  }

  if (event.type === 'response.created' && isRecord(event.response)) {
    const responseId = event.response.id;
    if (typeof responseId !== 'string' ||
      turn.inputItemId !== undefined || !turn.awaitingResponse || responses.size !== 0
    ) {
      fail('INVALID_PROVIDER_EVENT');
      return;
    }
    responses.set(responseId, { audio: [], audioBytes: 0, transcript: '' });
    return;
  }

  if (
    (event.type === 'response.output_audio.delta' ||
      event.type === 'response.output_audio_transcript.delta') &&
    typeof event.response_id === 'string'
  ) {
    const response = responses.get(event.response_id);
    if (!response) return;
    if (event.type === 'response.output_audio.delta') {
      if (typeof event.delta !== 'string') return;
      const chunk = Buffer.from(event.delta, 'base64');
      response.audioBytes += chunk.length;
      if (response.audioBytes > maxOutputAudioBytes) {
        fail('OUTPUT_TOO_LARGE');
        return;
      }
      response.audio.push(chunk);
    } else if (typeof event.delta === 'string') {
      response.transcript += event.delta;
      if (response.transcript.length > maxTranscriptLength) {
        fail('OUTPUT_TOO_LARGE');
      }
    }
    return;
  }

  if (event.type === 'response.done' && isRecord(event.response)) {
    const responseId = event.response.id;
    const response = typeof responseId === 'string' ? responses.get(responseId) : undefined;
    if (!response || !response.transcript.trim() || event.response.status !== 'completed') {
      fail('SAFETY_CHECK_UNAVAILABLE');
      return;
    }
    responses.clear();
    try {
      if (await dependencies.moderate([response.transcript])) {
        if (isActive()) safetyBlocked();
        return;
      }
    } catch {
      fail('SAFETY_CHECK_UNAVAILABLE');
      return;
    }
    if (!isActive()) return;
    sendJson(client, {
      type: 'call.transcript',
      role: 'assistant',
      text: response.transcript,
    });
    for (const chunk of response.audio) {
      sendJson(client, {
        type: 'call.audio',
        audio: chunk.toString('base64'),
      });
    }
    sendJson(client, { type: 'call.response_completed' });
    turn.awaitingResponse = false;
  }
}
