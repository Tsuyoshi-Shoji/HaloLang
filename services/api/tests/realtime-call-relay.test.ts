import { createServer } from 'node:https';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import { attachRealtimeCallRelay } from '../src/integrations/realtime-call-relay.js';

const fake = vi.hoisted(() => ({
  servers: [] as import('node:events').EventEmitter[],
  sockets: [] as {
    events: import('node:events').EventEmitter;
    sent: string[];
  }[],
}));

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    WebSocketServer: class extends EventEmitter {
      constructor() {
        super();
        fake.servers.push(this);
      }
    },
    WebSocket: class extends EventEmitter {
      static readonly OPEN = 1;
      static readonly CONNECTING = 0;
      readyState = 1;
      readonly sent: string[] = [];

      constructor() {
        super();
        fake.sockets.push({ events: this, sent: this.sent });
      }

      send(data: string): void {
        this.sent.push(data);
      }

      close(): void {
        this.readyState = 3;
        this.emit('close');
      }
    },
  };
});

beforeEach(() => {
  fake.servers.length = 0;
  fake.sockets.length = 0;
});

type TestSocket = (typeof fake.sockets)[number];

function emit(socket: TestSocket, event: Record<string, unknown>): void {
  socket.events.emit('message', Buffer.from(JSON.stringify(event)));
}

async function startCall(moderate: (texts: readonly string[]) => Promise<boolean>) {
  const { WebSocket } = await import('ws');
  new WebSocket('wss://test.invalid');
  attachRealtimeCallRelay(createServer(), {
    apiKey: 'unused-test-key',
    localMode: true,
    authorizeCallSession: async () => '57f26d92-1b14-4c80-a591-d085c7d26629',
    moderate,
    personaConfig: await loadPersonaConfig(),
  });
  const client = fake.sockets[0];
  fake.servers[0].emit('connection', client.events);
  emit(client, {
    type: 'call.start',
    accessToken: 'test',
    learningLanguage: 'en',
    conversationMode: 'daily',
    voiceType: 'male',
  });
  await vi.waitFor(() => expect(fake.sockets).toHaveLength(2));
  const upstream = fake.sockets[1];
  emit(upstream, { type: 'session.updated' });
  return { client, upstream };
}

it('ends a call when a committed input is blocked without requesting an AI response', async () => {
  const { client, upstream } = await startCall(async () => true);
  emit(upstream, { type: 'input_audio_buffer.committed', item_id: 'turn-1' });
  emit(upstream, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'turn-1',
    transcript: 'sample',
  });

  await vi.waitFor(() => expect(client.sent).toContain('{"type":"call.ended"}'));
  expect(client.sent).toContain('{"type":"call.safety_blocked"}');
  expect(upstream.sent).not.toContain('{"type":"response.create"}');
});

it('does not generate if a second turn is committed during inspection', async () => {
  let approveInput: (flagged: boolean) => void = () => {
    throw new Error('Moderation has not started');
  };
  const { client, upstream } = await startCall(
    () => new Promise<boolean>((resolve) => {
      approveInput = resolve;
    }),
  );
  emit(upstream, { type: 'input_audio_buffer.committed', item_id: 'turn-1' });
  emit(upstream, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'turn-1',
    transcript: 'sample',
  });
  emit(upstream, { type: 'input_audio_buffer.committed', item_id: 'turn-2' });
  approveInput(false);

  await vi.waitFor(() => expect(client.sent).toContain(
    '{"type":"call.error","code":"INVALID_PROVIDER_EVENT"}',
  ));
  expect(upstream.sent).not.toContain('{"type":"response.create"}');
});

it('forwards completed audio only after accepting the response transcript', async () => {
  let approveOutput: (flagged: boolean) => void = () => {
    throw new Error('Output moderation has not started');
  };
  const moderate = vi.fn<(texts: readonly string[]) => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      approveOutput = resolve;
    }));
  const { client, upstream } = await startCall(moderate);
  emit(upstream, { type: 'input_audio_buffer.committed', item_id: 'turn-1' });
  emit(upstream, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'turn-1',
    transcript: 'Hello',
  });
  await vi.waitFor(() => expect(upstream.sent).toContain('{"type":"response.create"}'));
  emit(upstream, { type: 'response.created', response: { id: 'response-1' } });
  emit(upstream, {
    type: 'response.output_audio.delta',
    response_id: 'response-1',
    delta: 'AQID',
  });
  emit(upstream, {
    type: 'response.output_audio_transcript.delta',
    response_id: 'response-1',
    delta: 'Hi',
  });
  emit(upstream, {
    type: 'response.done',
    response: { id: 'response-1', status: 'completed' },
  });
  expect(moderate).toHaveBeenLastCalledWith(['Hi']);
  expect(client.sent).not.toContain('{"type":"call.audio","audio":"AQID"}');

  approveOutput(false);
  await vi.waitFor(() => expect(client.sent).toContain('{"type":"call.audio","audio":"AQID"}'));
  emit(client, { type: 'call.end' });
});
