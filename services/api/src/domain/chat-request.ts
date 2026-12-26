import { errors } from './api-error.js';

export type LearningLanguage = 'ja' | 'en' | 'zh-Hans' | 'ko';
export type VoiceType = 'male' | 'female';
export type ConversationMode = 'daily' | 'business';
export type HistoryRole = 'user' | 'assistant';

export interface ChatRequest {
  readonly requestId: string;
  readonly conversationId: string;
  readonly partnerId: string;
  readonly learningLanguage: LearningLanguage;
  readonly voiceType: VoiceType;
  readonly conversationMode: ConversationMode;
  readonly message: {
    readonly id: string;
    readonly text: string;
  };
  readonly history: readonly {
    readonly role: HistoryRole;
    readonly text: string;
  }[];
  readonly continuation?: boolean;
  readonly scenario?: ChatScenario;
  readonly reviewVocabularyIds?: readonly string[];
}

// 職業別シナリオの指定。値は設定ファイルのコードだけで、利用者の自由入力は含めない。
export interface ChatScenario {
  readonly occupation: string;
  readonly sceneId: string;
}

const scenarioCodePattern = /^[a-z][a-z0-9_]{1,47}$/;

const languages = new Set<LearningLanguage>(['ja', 'en', 'zh-Hans', 'ko']);
const voices = new Set<VoiceType>(['male', 'female']);
const modes = new Set<ConversationMode>(['daily', 'business']);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value);
}

function codePointLength(value: string): number {
  return Array.from(value).length;
}

export function parseChatRequest(value: unknown): ChatRequest {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      'requestId',
      'conversationId',
      'partnerId',
      'learningLanguage',
      'voiceType',
      'conversationMode',
      'message',
      'history',
      'continuation',
      'scenario',
      'reviewVocabularyIds',
    ]) ||
    (value.scenario !== undefined && (
      !isRecord(value.scenario) ||
      Object.keys(value.scenario).length !== 2 ||
      !hasOnlyKeys(value.scenario, ['occupation', 'sceneId']) ||
      typeof value.scenario.occupation !== 'string' ||
      !scenarioCodePattern.test(value.scenario.occupation) ||
      typeof value.scenario.sceneId !== 'string' ||
      !scenarioCodePattern.test(value.scenario.sceneId) ||
      value.conversationMode !== 'business'
    )) ||
    !isUuid(value.requestId) ||
    !isUuid(value.conversationId) ||
    (value.continuation !== undefined && typeof value.continuation !== 'boolean') ||
    (value.reviewVocabularyIds !== undefined &&
      (!Array.isArray(value.reviewVocabularyIds) ||
       value.reviewVocabularyIds.length > 3 ||
       !value.reviewVocabularyIds.every((id) =>
         typeof id === 'string' &&
         /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(id)) ||
       new Set(value.reviewVocabularyIds).size !== value.reviewVocabularyIds.length ||
       value.scenario === undefined)) ||
    typeof value.partnerId !== 'string' ||
    typeof value.learningLanguage !== 'string' ||
    !languages.has(value.learningLanguage as LearningLanguage) ||
    typeof value.voiceType !== 'string' ||
    !voices.has(value.voiceType as VoiceType) ||
    typeof value.conversationMode !== 'string' ||
    !modes.has(value.conversationMode as ConversationMode) ||
    !isRecord(value.message) ||
    !hasOnlyKeys(value.message, ['id', 'text']) ||
    !isUuid(value.message.id) ||
    typeof value.message.text !== 'string' ||
    !Array.isArray(value.history) ||
    value.history.length > 20
  ) {
    throw errors.validation();
  }

  const language = value.learningLanguage as LearningLanguage;
  const voice = value.voiceType as VoiceType;
  const expectedPartner =
    `${language === 'zh-Hans' ? 'zh_hans' : language}_${voice}`;

  if (value.partnerId !== expectedPartner) {
    throw errors.validation();
  }

  const messageText = value.message.text;
  if (messageText.trim().length === 0) throw errors.validation();
  if (codePointLength(messageText) > 2_000) throw errors.tooLarge();

  const history: { role: HistoryRole; text: string }[] = [];
  let historyCodePoints = 0;
  for (const item of value.history) {
    if (
      !isRecord(item) ||
      !hasOnlyKeys(item, ['role', 'text']) ||
      (item.role !== 'user' && item.role !== 'assistant') ||
      typeof item.text !== 'string' ||
      item.text.trim().length === 0
    ) {
      throw errors.validation();
    }
    historyCodePoints += codePointLength(item.text);
    if (historyCodePoints > 12_000) throw errors.tooLarge();
    history.push({ role: item.role, text: item.text });
  }

  return {
    requestId: value.requestId,
    conversationId: value.conversationId,
    partnerId: value.partnerId,
    learningLanguage: language,
    voiceType: voice,
    conversationMode: value.conversationMode as ConversationMode,
    message: { id: value.message.id, text: messageText },
    history,
    ...(typeof value.continuation === 'boolean' ? { continuation: value.continuation } : {}),
    ...(Array.isArray(value.reviewVocabularyIds)
      ? { reviewVocabularyIds: value.reviewVocabularyIds as string[] }
      : {}),
    ...(isRecord(value.scenario)
      ? {
          scenario: {
            occupation: value.scenario.occupation as string,
            sceneId: value.scenario.sceneId as string,
          },
        }
      : {}),
  };
}

export function isAvailableOnFreePlan(request: ChatRequest): boolean {
  return (
    (request.learningLanguage === 'ja' || request.learningLanguage === 'en') &&
    request.conversationMode === 'daily' &&
    request.voiceType === 'male'
  );
}

export function historyForProvider(
  request: ChatRequest,
): readonly { readonly role: HistoryRole; readonly content: string }[] {
  return [
    ...request.history.map(({ role, text }) => ({ role, content: text })),
    { role: 'user', content: request.message.text },
  ];
}
