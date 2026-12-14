import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { errors } from '../domain/api-error.js';
import type {
  ChatRequest,
  ConversationMode,
  LearningLanguage,
} from '../domain/chat-request.js';

export const CALL_MODEL_PROFILE = 'high';

interface Persona {
  readonly learningLanguage: LearningLanguage;
  readonly voiceProfileId: string;
}

interface ConversationModeConfig {
  readonly modelProfile: 'low' | 'medium';
  readonly instructions: string;
}

export interface PersonaConfig {
  readonly configVersion: string;
  readonly modelProfiles: Readonly<Record<'low' | 'medium' | 'high', string>>;
  readonly personas: Readonly<Record<string, Persona>>;
  readonly conversation: {
    readonly common: { readonly instructions: string };
    readonly languages: Readonly<
      Record<LearningLanguage, { readonly instructions: string }>
    >;
    readonly modes: Readonly<
      Record<ConversationMode, ConversationModeConfig>
    >;
  };
  readonly agents: {
    readonly chat: { readonly instructions: string };
    readonly videoCall: { readonly instructions: string };
  };
  readonly voiceProfiles: Readonly<Record<string, { readonly locale: string }>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw errors.unavailable();
  return value;
}

function requireText(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw errors.unavailable();
  }
  return value;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): void {
  if (
    Object.keys(value).length !== expected.length ||
    !Object.keys(value).every((key) => expected.includes(key))
  ) {
    throw errors.unavailable();
  }
}

function validateConfig(value: unknown): PersonaConfig {
  const root = requireRecord(value);
  exactKeys(root, [
    'schemaVersion',
    'configVersion',
    'modelProfiles',
    'personas',
    'conversation',
    'agents',
    'voiceProfiles',
  ]);
  if (root.schemaVersion !== 1) throw errors.unavailable();

  const modelProfiles = requireRecord(root.modelProfiles);
  exactKeys(modelProfiles, ['low', 'medium', 'high']);
  const lowModel = requireText(modelProfiles.low);
  const mediumModel = requireText(modelProfiles.medium);
  const highModel = requireText(modelProfiles.high);
  if (
    !/^gpt-[a-zA-Z0-9.-]+$/.test(lowModel) ||
    !/^gpt-[a-zA-Z0-9.-]+$/.test(mediumModel) ||
    !/^gpt-[a-zA-Z0-9.-]+$/.test(highModel)
  ) {
    throw errors.unavailable();
  }

  const personasValue = requireRecord(root.personas);
  const voiceProfilesValue = requireRecord(root.voiceProfiles);
  const expectedPersonas = [
    'ja_male',
    'ja_female',
    'en_male',
    'en_female',
    'zh_hans_male',
    'zh_hans_female',
    'ko_male',
    'ko_female',
  ];
  exactKeys(personasValue, expectedPersonas);
  exactKeys(voiceProfilesValue, expectedPersonas);

  const personas: Record<string, Persona> = {};
  const voiceProfiles: Record<string, { locale: string }> = {};
  const languageByPartner: Record<string, LearningLanguage> = {
    ja_male: 'ja',
    ja_female: 'ja',
    en_male: 'en',
    en_female: 'en',
    zh_hans_male: 'zh-Hans',
    zh_hans_female: 'zh-Hans',
    ko_male: 'ko',
    ko_female: 'ko',
  };

  for (const partnerId of expectedPersonas) {
    const persona = requireRecord(personasValue[partnerId]);
    exactKeys(persona, ['learningLanguage', 'voiceProfileId']);
    const language = languageByPartner[partnerId];
    if (persona.learningLanguage !== language || persona.voiceProfileId !== partnerId) {
      throw errors.unavailable();
    }
    personas[partnerId] = {
      learningLanguage: language,
      voiceProfileId: partnerId,
    };

    const voice = requireRecord(voiceProfilesValue[partnerId]);
    exactKeys(voice, ['voiceType', 'locale']);
    if (
      voice.voiceType !== partnerId.split('_').at(-1) ||
      typeof voice.locale !== 'string'
    ) {
      throw errors.unavailable();
    }
    voiceProfiles[partnerId] = { locale: voice.locale };
  }

  const conversation = requireRecord(root.conversation);
  exactKeys(conversation, ['common', 'languages', 'modes']);
  const common = requireRecord(conversation.common);
  exactKeys(common, ['instructions']);
  const languageConfigs = requireRecord(conversation.languages);
  exactKeys(languageConfigs, ['ja', 'en', 'zh-Hans', 'ko']);
  const languages = {} as Record<
    LearningLanguage,
    { readonly instructions: string }
  >;
  for (const language of ['ja', 'en', 'zh-Hans', 'ko'] as const) {
    const languageConfig = requireRecord(languageConfigs[language]);
    exactKeys(languageConfig, ['responseLanguage', 'instructions']);
    languages[language] = {
      instructions: `学習対象言語: ${requireText(languageConfig.responseLanguage)}\n${requireText(languageConfig.instructions)}`,
    };
  }

  const modesValue = requireRecord(conversation.modes);
  exactKeys(modesValue, ['daily', 'business']);
  const modes = {} as Record<ConversationMode, ConversationModeConfig>;
  for (const mode of ['daily', 'business'] as const) {
    const modeConfig = requireRecord(modesValue[mode]);
    exactKeys(modeConfig, ['modelProfile', 'instructions']);
    const modelProfile = modeConfig.modelProfile;
    if (modelProfile !== 'low' && modelProfile !== 'medium') {
      throw errors.unavailable();
    }
    modes[mode] = {
      modelProfile,
      instructions: requireText(modeConfig.instructions),
    };
  }
  if (modes.daily.modelProfile !== 'low' || modes.business.modelProfile !== 'medium') {
    throw errors.unavailable();
  }

  const agentsValue = requireRecord(root.agents);
  exactKeys(agentsValue, ['chat', 'videoCall']);
  const chatAgent = requireRecord(agentsValue.chat);
  exactKeys(chatAgent, ['instructions']);
  const videoCallAgent = requireRecord(agentsValue.videoCall);
  exactKeys(videoCallAgent, ['instructions']);

  return {
    configVersion: requireText(root.configVersion),
    modelProfiles: { low: lowModel, medium: mediumModel, high: highModel },
    personas,
    conversation: {
      common: { instructions: requireText(common.instructions) },
      languages,
      modes,
    },
    agents: {
      chat: { instructions: requireText(chatAgent.instructions) },
      videoCall: { instructions: requireText(videoCallAgent.instructions) },
    },
    voiceProfiles,
  };
}

export async function loadPersonaConfig(): Promise<PersonaConfig> {
  const localPath = resolve(process.cwd(), 'services/api/config/ai/persona-config.yml');
  const lambdaPath = resolve(process.cwd(), 'config/ai/persona-config.yml');
  const configPath = existsSync(lambdaPath) ? lambdaPath : localPath;
  const contents = await readFile(configPath, 'utf8');
  return validateConfig(parse(contents, { uniqueKeys: true }));
}

export function resolveConversation(
  config: PersonaConfig,
  request: ChatRequest,
  modelProfileOverride?: 'low' | 'high',
  scenarioInstructions?: string,
): { readonly model: string; readonly instructions: string } {
  const persona = config.personas[request.partnerId];
  if (!persona || persona.learningLanguage !== request.learningLanguage) {
    throw errors.validation();
  }
  const mode = config.conversation.modes[request.conversationMode];
  return {
    model: config.modelProfiles[modelProfileOverride ?? mode.modelProfile],
    instructions: [
      config.conversation.common.instructions,
      config.conversation.languages[request.learningLanguage].instructions,
      mode.instructions,
      ...(scenarioInstructions ? [scenarioInstructions] : []),
      config.agents.chat.instructions,
    ].join('\n\n'),
  };
}

export function resolveCallInstructions(
  config: PersonaConfig,
  input: {
    readonly learningLanguage: LearningLanguage;
    readonly voiceType: 'male' | 'female';
    readonly conversationMode: ConversationMode;
  },
): string {
  const language = input.learningLanguage;
  const partnerId = `${language === 'zh-Hans' ? 'zh_hans' : language}_${input.voiceType}`;
  const persona = config.personas[partnerId];
  if (!persona || persona.learningLanguage !== language) {
    throw errors.validation();
  }
  return [
    config.conversation.common.instructions,
    config.conversation.languages[language].instructions,
    config.conversation.modes[input.conversationMode].instructions,
    config.agents.videoCall.instructions,
  ].join('\n\n');
}

export function resolveCallConversation(
  config: PersonaConfig,
  input: {
    readonly learningLanguage: LearningLanguage;
    readonly voiceType: 'male' | 'female';
    readonly conversationMode: ConversationMode;
  },
): { readonly model: string; readonly instructions: string } {
  return {
    model: config.modelProfiles[CALL_MODEL_PROFILE],
    instructions: resolveCallInstructions(config, input),
  };
}
