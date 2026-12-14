import { describe, expect, it } from 'vitest';
import { createChatApi, type ApiRequest } from '../src/handlers/chat-api.js';
import type { AiProvider } from '../src/integrations/openai-client.js';
import { loadPersonaConfig } from '../src/integrations/persona-config.js';
import {
  loadOccupationConfig,
  reviewTargets,
  usedVocabulary,
  validateOccupationConfig,
  type OccupationConfig,
} from '../src/integrations/occupation-config.js';
import { StoreBilling, type Plan } from '../src/integrations/store-billing.js';
import { MemoryChatRepository, type SavedConversation } from '../src/repositories/chat-repository.js';
import { MemoryLearningRecordRepository } from '../src/repositories/learning-record-repository.js';
import { testDeviceAuth, withBearerSubjects } from './support/device-auth.js';

class FakeAiProvider implements AiProvider {
  readonly instructions: string[] = [];
  readonly feedbackResponse = JSON.stringify({
    scores: { vocabulary: 3, structure: 3, clarity: 3, grammar: 3, naturalness: 3 },
    hints: ['addReason'],
  });

  async isFlagged(): Promise<boolean> {
    return false;
  }

  async generate(input: { readonly instructions: string }): Promise<string> {
    this.instructions.push(input.instructions);
    return input.instructions.startsWith('Assess') ? this.feedbackResponse : 'Sure, let us start.';
  }
}

const subject = '57f26d92-1b14-4c80-a591-d085c7d26629';
const owner = `device:${subject}`;
const conversationId = '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570';
const scenario = { occupation: 'sales', sceneId: 'product_presentation' };

function turn(index: number, overrides: Record<string, unknown> = {}) {
  return {
    requestId: `4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d8${index}`,
    conversationId,
    partnerId: 'en_male',
    learningLanguage: 'en',
    voiceType: 'male',
    conversationMode: 'business',
    message: { id: `00b63f09-59f9-4e52-bbdf-80be5edcf4b${index}`, text: 'Let me explain our proposal today.' },
    history: [],
    ...(index > 0 ? { continuation: true } : {}),
    scenario,
    ...overrides,
  };
}

function request(body: unknown, overrides: Partial<ApiRequest> = {}): ApiRequest {
  return {
    method: 'POST',
    path: '/v1/chat/responses',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: body === null ? '' : JSON.stringify(body),
    sourceIp: '127.0.0.1',
    authenticatedSubject: subject,
    ...overrides,
  };
}

async function json(body: string | AsyncIterable<Uint8Array>): Promise<unknown> {
  if (typeof body !== 'string') throw new Error('Expected a JSON body.');
  return JSON.parse(body);
}

async function setup(plan: Plan = 'standard', occupationConfig?: OccupationConfig | null) {
  const saved = new Map<string, SavedConversation>();
  const provider = new FakeAiProvider();
  const learningRecords = new MemoryLearningRecordRepository();
  const config = occupationConfig === null ? undefined : occupationConfig ?? await loadOccupationConfig();
  const api = withBearerSubjects(createChatApi({
    repository: new MemoryChatRepository(),
    deviceAuth: testDeviceAuth(),
    aiProvider: provider,
    personaConfig: await loadPersonaConfig(),
    ...(config ? { occupationConfig: config } : {}),
    localMode: false,
    idempotencySecret: 'test-only-fingerprint-key'.repeat(2),
    commercial: {
      subscriptions: {
        billing: new StoreBilling('test-only-binding-key'.repeat(2), {
          appId: 'test.app', issuer: 'test', keyId: 'test', privateKey: 'unused',
          sandbox: true, products: { standard: 'standard-id', premium: 'premium-id' },
        }),
        plan: async () => plan,
        register: async () => { throw new Error('Unexpected purchase registration'); },
      },
      history: { list: async () => ({ conversations: [] }), remove: async () => undefined },
      conversations: {
        load: async (ownerKey, id) => saved.get(`${ownerKey}:${id}`),
        save: async (ownerKey, id, conversation) => {
          saved.set(`${ownerKey}:${id}`, conversation);
        },
      },
      feedback: {
        dailyLimit: 10,
        repository: {
          updateFeedback: async (ownerKey, id, _revision, feedback) => {
            const current = saved.get(`${ownerKey}:${id}`);
            if (current) saved.set(`${ownerKey}:${id}`, { ...current, ...(feedback ? { feedback } : {}) });
          },
          loadDaily: async () => undefined,
          listDaily: async () => [],
          saveDaily: async () => undefined,
          deleteDaily: async () => undefined,
        },
      },
      learningRecords,
    },
  }));
  return { api, provider, saved, learningRecords };
}

describe('occupation config', () => {
  it('同梱の設定は17職業×5場面と一意な語彙IDを満たす', async () => {
    const config = await loadOccupationConfig();
    expect(config.occupations.size).toBe(17);
    for (const occupation of config.occupations.values()) {
      expect(occupation.scenes).toHaveLength(5);
    }
    expect(config.vocabularyById.size).toBe(17 * 5 * 4);
  });

  it('未知のキーや語彙IDの重複を拒否する', async () => {
    const config = await loadOccupationConfig();
    const raw = {
      schemaVersion: 1,
      configVersion: config.configVersion,
      common: { instructions: config.instructions },
      occupations: Object.fromEntries([...config.occupations.values()].map((occupation) => [occupation.code, {
        phase: occupation.phase,
        label: occupation.label,
        allowedModes: ['business'],
        restrictedTopics: occupation.restrictedTopics,
        scenes: occupation.scenes.map((scene) => ({
          sceneId: scene.sceneId,
          counterpartRole: scene.counterpartRole,
          situation: scene.situation,
          goal: scene.goal,
          expressionFocus: scene.expressionFocus,
          display: scene.display,
          vocabulary: scene.vocabulary.map(({ id, terms }) => ({ id, ...terms })),
        })),
      }])),
    };
    expect(() => validateOccupationConfig(raw)).not.toThrow();
    expect(() => validateOccupationConfig({ ...raw, extra: true })).toThrow();
    const duplicated = structuredClone(raw);
    const scenes = duplicated.occupations.sales!.scenes;
    scenes[1]!.vocabulary[0]!.id = scenes[0]!.vocabulary[0]!.id;
    expect(() => validateOccupationConfig(duplicated)).toThrow();
  });

  it('英語は単語境界、日本語は部分一致で使用語彙を判定する', async () => {
    const config = await loadOccupationConfig();
    const sales = config.occupations.get('sales')!;
    const vocabulary = sales.scenes[0]!.vocabulary[0]!;
    const english = vocabulary.terms.en;
    expect(usedVocabulary(sales, 'en', `So, ${english.toUpperCase()}!`)).toContain(vocabulary.id);
    expect(usedVocabulary(sales, 'en', `x${english}x`)).not.toContain(vocabulary.id);
    expect(usedVocabulary(sales, 'ja', `本日は${vocabulary.terms.ja}について`)).toContain(vocabulary.id);
  });

  it('復習対象は提示済みかつ未使用で、現在の場面以外から最大3件', async () => {
    const config = await loadOccupationConfig();
    const sales = config.occupations.get('sales')!;
    const [first, second, third] = sales.scenes;
    const presented = new Set([...first!.vocabulary, ...second!.vocabulary, ...third!.vocabulary].map(({ id }) => id));
    const used = new Set([second!.vocabulary[0]!.id]);
    const targets = reviewTargets(sales, first!, presented, used);
    expect(targets.map(({ id }) => id)).toEqual(second!.vocabulary.slice(1).map(({ id }) => id));
  });
});

describe('occupation scenario chat', () => {
  it('場面カタログはプロンプト本文を含まず、未対応の職業は404', async () => {
    const { api } = await setup('free');
    const response = await api.handle(request(null, { method: 'GET', path: '/v1/occupations/sales/scenes' }));
    expect(response.statusCode).toBe(200);
    const body = await json(response.body) as { scenes: unknown[] };
    expect(body.scenes).toHaveLength(5);
    expect(JSON.stringify(body)).not.toMatch(/"(counterpartRole|situation|expressionFocus|restrictedTopics)":/);
    expect((await api.handle(request(null, { method: 'GET', path: '/v1/occupations/none/scenes' }))).statusCode).toBe(404);
    expect((await api.handle(request(null, {
      method: 'GET', path: '/v1/occupations/sales/scenes', authenticatedSubject: undefined,
    }))).statusCode).toBe(401);
  });

  it('有料プランのビジネス会話で場面をプロンプトに加え、学習記録を本文なしで更新する', async () => {
    const { api, provider, saved, learningRecords } = await setup();
    const config = await loadOccupationConfig();
    const scene = config.occupations.get('sales')!.scenes.find(({ sceneId }) => sceneId === scenario.sceneId)!;
    const text = `I will show the ${scene.vocabulary[0]!.terms.en} now.`;
    const response = await api.handle(request(turn(0, { message: { id: '00b63f09-59f9-4e52-bbdf-80be5edcf4b0', text } })));
    expect(response.statusCode).toBe(200);
    expect(provider.instructions[0]).toContain(scene.situation);
    expect(provider.instructions[0]).toContain(scene.vocabulary[1]!.terms.en);
    expect(provider.instructions[0]).not.toContain(text);
    expect(saved.get(`${owner}:${conversationId}`)?.scenario).toEqual(scenario);

    const record = await learningRecords.load(owner, 'en', 'sales');
    expect(record).toMatchObject({
      practicedSceneIds: [scenario.sceneId],
      usedVocabularyIds: [scene.vocabulary[0]!.id],
    });
    expect(record?.presentedVocabularyIds).toHaveLength(4);
    expect(JSON.stringify(record)).not.toContain(text);
  });

  it('無料プラン・日常モード・未知の場面・保存済み会話との不一致を拒否する', async () => {
    const free = await setup('free');
    expect((await free.api.handle(request(turn(0)))).statusCode).toBe(403);
    expect(free.provider.instructions).toHaveLength(0);

    const { api, provider } = await setup();
    expect((await api.handle(request(turn(0, { conversationMode: 'daily' })))).statusCode).toBe(400);
    expect((await api.handle(request(turn(0, { scenario: { occupation: 'sales', sceneId: 'unknown_scene' } })))).statusCode).toBe(400);
    expect((await api.handle(request(turn(0, { scenario: { ...scenario, extra: 1 } })))).statusCode).toBe(400);
    expect(provider.instructions).toHaveLength(0);

    expect((await api.handle(request(turn(0)))).statusCode).toBe(200);
    const withoutScenario: Record<string, unknown> = { ...turn(1) };
    delete withoutScenario.scenario;
    expect((await api.handle(request(withoutScenario))).statusCode).toBe(409);
  });

  it('設定を読み込めない環境では場面付き会話を受け付けない', async () => {
    const { api } = await setup('standard', null);
    expect((await api.handle(request(turn(0)))).statusCode).toBe(503);
  });

  it('場面付き会話のフィードバックのヒントを学習記録に集計し、学習記録を削除できる', async () => {
    const { api, learningRecords } = await setup();
    await api.handle(request(turn(0)));
    await api.handle(request(turn(1, {
      message: { id: '00b63f09-59f9-4e52-bbdf-80be5edcf4b1', text: 'We can deliver by next month.' },
    })));
    const feedback = await api.handle(request({ confirmation: 'GENERATE_FEEDBACK' }, {
      path: `/v1/feedback/${conversationId}`, headers: { 'Content-Type': 'application/json' },
    }));
    expect(feedback.statusCode).toBe(200);
    expect((await learningRecords.load(owner, 'en', 'sales'))?.hintCounts).toEqual({ addReason: 1 });

    const list = await api.handle(request(null, { method: 'GET', path: '/v1/learning-records' }));
    expect(await json(list.body)).toMatchObject({ records: [{ learningLanguage: 'en', occupation: 'sales' }] });
    expect((await api.handle(request(null, { method: 'DELETE', path: '/v1/learning-records/en/unknown' }))).statusCode).toBe(400);
    expect((await api.handle(request(null, { method: 'DELETE', path: '/v1/learning-records/en/sales' }))).statusCode).toBe(204);
    expect(await learningRecords.list(owner)).toHaveLength(0);
  });
});
