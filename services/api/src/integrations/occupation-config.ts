import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import type { ChatScenario, LearningLanguage } from '../domain/chat-request.js';

export const occupationCodes = [
  'office_worker',
  'sales',
  'software_engineer',
  'hospitality',
  'retail',
  'food_service',
  'nurse_caregiver',
  'student_job_seeker',
  'manager',
  'marketing',
  'customer_support',
  'designer',
  'teacher',
  'logistics',
  'tourism_guide',
  'researcher',
  'government_public_service',
] as const;

export type OccupationCode = (typeof occupationCodes)[number];

const phaseByOccupation: Readonly<Record<OccupationCode, 1 | 2>> = {
  office_worker: 1,
  sales: 1,
  software_engineer: 1,
  hospitality: 1,
  retail: 1,
  food_service: 1,
  nurse_caregiver: 1,
  student_job_seeker: 1,
  manager: 2,
  marketing: 2,
  customer_support: 2,
  designer: 2,
  teacher: 2,
  logistics: 2,
  tourism_guide: 2,
  researcher: 2,
  government_public_service: 2,
};

export const displayLanguages = ['ja', 'en', 'zh-Hans', 'ko'] as const satisfies readonly LearningLanguage[];
export type DisplayLanguage = (typeof displayLanguages)[number];

export interface SceneDisplay {
  readonly title: string;
  readonly counterpart: string;
  readonly goal: string;
}

export interface ScenarioVocabulary {
  readonly id: string;
  readonly terms: Readonly<Record<LearningLanguage, string>>;
}

export interface OccupationScene {
  readonly sceneId: string;
  readonly counterpartRole: string;
  readonly situation: string;
  readonly goal: string;
  readonly expressionFocus: string;
  readonly display: Readonly<Record<DisplayLanguage, SceneDisplay>>;
  readonly vocabulary: readonly ScenarioVocabulary[];
}

export interface OccupationDefinition {
  readonly code: OccupationCode;
  readonly phase: 1 | 2;
  readonly label: string;
  readonly restrictedTopics: string;
  readonly scenes: readonly OccupationScene[];
}

export interface OccupationConfig {
  readonly configVersion: string;
  readonly instructions: string;
  readonly occupations: ReadonlyMap<OccupationCode, OccupationDefinition>;
  readonly vocabularyById: ReadonlyMap<string, { readonly occupation: OccupationCode; readonly vocabulary: ScenarioVocabulary }>;
}

export class OccupationConfigError extends Error {
  constructor(path: string) {
    super(`Invalid occupation config: ${path}`);
    this.name = 'OccupationConfigError';
  }
}

const sceneIdPattern = /^[a-z][a-z0-9_]{2,47}$/;
const vocabularyIdPattern = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]{1,47}$/;
const MAX_REVIEW_TARGETS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) throw new OccupationConfigError(path);
  return value;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[], path: string): void {
  const keys = Object.keys(value);
  if (keys.length !== expected.length || !keys.every((key) => expected.includes(key))) {
    throw new OccupationConfigError(path);
  }
}

function text(value: unknown, path: string, maxCodePoints: number): string {
  if (typeof value !== 'string') throw new OccupationConfigError(path);
  const trimmed = value.trim();
  if (trimmed.length === 0 || Array.from(trimmed).length > maxCodePoints || hasControlCharacter(trimmed)) {
    throw new OccupationConfigError(path);
  }
  return trimmed;
}

function hasControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return (code < 0x20 && character !== '\n') || code === 0x7f;
  });
}

function term(value: unknown, path: string): string {
  const result = text(value, path, 30);
  if (/[\n/;()（）]/.test(result)) throw new OccupationConfigError(path);
  return result;
}

export function validateOccupationConfig(value: unknown): OccupationConfig {
  const root = record(value, 'root');
  exactKeys(root, ['schemaVersion', 'configVersion', 'common', 'occupations'], 'root');
  if (root.schemaVersion !== 1) throw new OccupationConfigError('schemaVersion');
  const configVersion = text(root.configVersion, 'configVersion', 40);
  const common = record(root.common, 'common');
  exactKeys(common, ['instructions'], 'common');
  const instructions = text(common.instructions, 'common.instructions', 2_000);

  const occupationsValue = record(root.occupations, 'occupations');
  exactKeys(occupationsValue, occupationCodes, 'occupations');
  const occupations = new Map<OccupationCode, OccupationDefinition>();
  const vocabularyById = new Map<string, { occupation: OccupationCode; vocabulary: ScenarioVocabulary }>();
  for (const code of occupationCodes) {
    const path = `occupations.${code}`;
    const occupation = record(occupationsValue[code], path);
    exactKeys(occupation, ['phase', 'label', 'allowedModes', 'restrictedTopics', 'scenes'], path);
    if (occupation.phase !== phaseByOccupation[code]) throw new OccupationConfigError(`${path}.phase`);
    if (!Array.isArray(occupation.allowedModes) || occupation.allowedModes.length !== 1 ||
        occupation.allowedModes[0] !== 'business') {
      throw new OccupationConfigError(`${path}.allowedModes`);
    }
    if (!Array.isArray(occupation.scenes) || occupation.scenes.length < 5 || occupation.scenes.length > 10) {
      throw new OccupationConfigError(`${path}.scenes`);
    }
    const sceneIds = new Set<string>();
    const scenes: OccupationScene[] = [];
    for (const [index, sceneValue] of occupation.scenes.entries()) {
      const scenePath = `${path}.scenes[${index}]`;
      const scene = record(sceneValue, scenePath);
      exactKeys(scene, [
        'sceneId', 'counterpartRole', 'situation', 'goal', 'expressionFocus', 'display', 'vocabulary',
      ], scenePath);
      if (typeof scene.sceneId !== 'string' || !sceneIdPattern.test(scene.sceneId) || sceneIds.has(scene.sceneId)) {
        throw new OccupationConfigError(`${scenePath}.sceneId`);
      }
      sceneIds.add(scene.sceneId);
      const displayValue = record(scene.display, `${scenePath}.display`);
      exactKeys(displayValue, displayLanguages, `${scenePath}.display`);
      const display = {} as Record<DisplayLanguage, SceneDisplay>;
      for (const language of displayLanguages) {
        const displayPath = `${scenePath}.display.${language}`;
        const item = record(displayValue[language], displayPath);
        exactKeys(item, ['title', 'counterpart', 'goal'], displayPath);
        const wide = language === 'en' ? 1.5 : 1;
        display[language] = {
          title: text(item.title, `${displayPath}.title`, 30 * wide),
          counterpart: text(item.counterpart, `${displayPath}.counterpart`, 30 * wide),
          goal: text(item.goal, `${displayPath}.goal`, 60 * wide),
        };
      }
      if (!Array.isArray(scene.vocabulary) || scene.vocabulary.length < 3 || scene.vocabulary.length > 8) {
        throw new OccupationConfigError(`${scenePath}.vocabulary`);
      }
      const vocabulary: ScenarioVocabulary[] = [];
      for (const [vocabularyIndex, vocabularyValue] of scene.vocabulary.entries()) {
        const vocabularyPath = `${scenePath}.vocabulary[${vocabularyIndex}]`;
        const item = record(vocabularyValue, vocabularyPath);
        exactKeys(item, ['id', ...displayLanguages], vocabularyPath);
        if (typeof item.id !== 'string' || !vocabularyIdPattern.test(item.id) ||
            !item.id.startsWith(`${code}.`) || vocabularyById.has(item.id)) {
          throw new OccupationConfigError(`${vocabularyPath}.id`);
        }
        const terms = {} as Record<LearningLanguage, string>;
        for (const language of displayLanguages) {
          terms[language] = term(item[language], `${vocabularyPath}.${language}`);
        }
        const entry = { id: item.id, terms };
        vocabularyById.set(item.id, { occupation: code, vocabulary: entry });
        vocabulary.push(entry);
      }
      scenes.push({
        sceneId: scene.sceneId,
        counterpartRole: text(scene.counterpartRole, `${scenePath}.counterpartRole`, 120),
        situation: text(scene.situation, `${scenePath}.situation`, 120),
        goal: text(scene.goal, `${scenePath}.goal`, 120),
        expressionFocus: text(scene.expressionFocus, `${scenePath}.expressionFocus`, 120),
        display,
        vocabulary,
      });
    }
    occupations.set(code, {
      code,
      phase: phaseByOccupation[code],
      label: text(occupation.label, `${path}.label`, 40),
      restrictedTopics: text(occupation.restrictedTopics, `${path}.restrictedTopics`, 300),
      scenes,
    });
  }
  return { configVersion, instructions, occupations, vocabularyById };
}

export async function loadOccupationConfig(): Promise<OccupationConfig> {
  const localPath = resolve(process.cwd(), 'services/api/config/ai/occupation-config.yml');
  const lambdaPath = resolve(process.cwd(), 'config/ai/occupation-config.yml');
  const configPath = existsSync(lambdaPath) ? lambdaPath : localPath;
  const contents = await readFile(configPath, 'utf8');
  return validateOccupationConfig(parse(contents, { uniqueKeys: true }));
}

export function isOccupationCode(value: string): value is OccupationCode {
  return (occupationCodes as readonly string[]).includes(value);
}

export function findScene(
  config: OccupationConfig,
  scenario: ChatScenario,
): { readonly occupation: OccupationDefinition; readonly scene: OccupationScene } | undefined {
  if (!isOccupationCode(scenario.occupation)) return undefined;
  const occupation = config.occupations.get(scenario.occupation);
  const scene = occupation?.scenes.find((item) => item.sceneId === scenario.sceneId);
  return occupation && scene ? { occupation, scene } : undefined;
}

// 前回までに提示したが未使用の語彙から、現在の場面以外のものを設定順に数件だけ選ぶ。
export function reviewTargets(
  occupation: OccupationDefinition,
  scene: OccupationScene,
  presented: ReadonlySet<string>,
  used: ReadonlySet<string>,
): readonly ScenarioVocabulary[] {
  const current = new Set(scene.vocabulary.map(({ id }) => id));
  return occupation.scenes
    .flatMap((item) => item.vocabulary)
    .filter(({ id }) => presented.has(id) && !used.has(id) && !current.has(id))
    .slice(0, MAX_REVIEW_TARGETS);
}

// システム指示へは設定ファイル由来の値だけを入れ、利用者の入力は連結しない。
export function scenarioInstructions(
  config: OccupationConfig,
  occupation: OccupationDefinition,
  scene: OccupationScene,
  learningLanguage: LearningLanguage,
  review: readonly ScenarioVocabulary[],
): string {
  const vocabulary = scene.vocabulary.map(({ terms }) => terms[learningLanguage]).join('、');
  return [
    config.instructions,
    `利用者の職業: ${occupation.label}`,
    `場面: ${scene.situation}`,
    `AIの相手役: ${scene.counterpartRole}`,
    `会話の目的: ${scene.goal}`,
    `重点表現: ${scene.expressionFocus}`,
    `この場面で自然に使う語彙: ${vocabulary}`,
    ...(review.length > 0
      ? [`復習として会話に自然に入れる語彙: ${review.map(({ terms }) => terms[learningLanguage]).join('、')}`]
      : []),
    `扱わない話題: ${occupation.restrictedTopics}`,
  ].join('\n');
}

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 利用者の発言に職業語彙が含まれるかを決定的に判定する。本文は保存しない。
export function usedVocabulary(
  occupation: OccupationDefinition,
  learningLanguage: LearningLanguage,
  message: string,
): readonly string[] {
  const normalized = normalize(message);
  const used = new Set<string>();
  for (const scene of occupation.scenes) {
    for (const { id, terms } of scene.vocabulary) {
      const target = normalize(terms[learningLanguage]);
      const found = learningLanguage === 'en'
        ? new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(target)}([^\\p{L}\\p{N}]|$)`, 'u').test(normalized)
        : normalized.includes(target);
      if (found) used.add(id);
    }
  }
  return [...used];
}

export function sceneCatalog(occupation: OccupationDefinition) {
  return {
    occupation: occupation.code,
    scenes: occupation.scenes.map((scene) => ({
      sceneId: scene.sceneId,
      display: scene.display,
      vocabulary: scene.vocabulary.map(({ id, terms }) => ({ id, terms })),
    })),
  };
}
