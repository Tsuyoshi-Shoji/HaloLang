import { errors } from '../domain/api-error.js';
import { MAX_CHAT_OUTPUT_TOKENS } from '../domain/chat-cost.js';
import type { HistoryRole, LearningLanguage } from '../domain/chat-request.js';

export interface AiProvider {
  isFlagged(texts: readonly string[]): Promise<boolean>;
  generate(input: {
    readonly model: string;
    readonly instructions: string;
    readonly learningLanguage: LearningLanguage;
    readonly reasoningEffort?: 'low';
    readonly maxOutputTokens?: number;
    readonly messages: readonly {
      readonly role: HistoryRole;
      readonly content: string;
    }[];
  }): Promise<string>;
}

export class UnavailableAiProvider implements AiProvider {
  async isFlagged(): Promise<boolean> {
    throw errors.unavailable();
  }

  async generate(): Promise<string> {
    throw errors.unavailable();
  }
}

export class OpenAiClient implements AiProvider {
  constructor(
    private readonly apiKey: string,
    private readonly requestTimeoutMs = 35_000,
    private readonly fetcher: typeof fetch = async () => { throw errors.unavailable(); },
  ) {
    if (apiKey.trim().length === 0) throw errors.unavailable();
  }

  async isFlagged(texts: readonly string[]): Promise<boolean> {
    const payload = await this.post(
      'https://api.openai.com/v1/moderations',
      {
        model: 'omni-moderation-latest',
        input: texts,
      },
      10_000,
    );
    if (!Array.isArray(payload.results) || payload.results.length !== texts.length) {
      throw errors.unavailable();
    }
    let flagged = false;
    for (const result of payload.results) {
      if (
        typeof result !== 'object' ||
        result === null ||
        !('flagged' in result) ||
        typeof result.flagged !== 'boolean'
      ) {
        throw errors.unavailable();
      }
      flagged ||= result.flagged;
    }
    return flagged;
  }

  async generate(input: {
    readonly model: string;
    readonly instructions: string;
    readonly learningLanguage: LearningLanguage;
    readonly reasoningEffort?: 'low';
    readonly maxOutputTokens?: number;
    readonly messages: readonly {
      readonly role: HistoryRole;
      readonly content: string;
    }[];
  }): Promise<string> {
    const payload = await this.post(
      'https://api.openai.com/v1/responses',
      {
        model: input.model,
        instructions: input.instructions,
        input: input.messages,
        ...(input.reasoningEffort ? { reasoning: { effort: input.reasoningEffort } } : {}),
        max_output_tokens: input.maxOutputTokens ?? MAX_CHAT_OUTPUT_TOKENS,
        store: false,
      },
      this.requestTimeoutMs,
    );
    if (payload.status !== 'completed') throw errors.unavailable();
    const outputText = extractOutputText(payload);
    if (!outputText || outputText.trim().length === 0) throw errors.unavailable();
    return outputText;
  }

  private async post(
    url: string,
    body: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw errors.unavailable();
    }
    if (!response.ok) throw errors.unavailable();
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw errors.unavailable();
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw errors.unavailable();
    }
    return payload as Record<string, unknown>;
  }
}

export class LocalMockAiProvider implements AiProvider {
  async isFlagged(): Promise<boolean> {
    return false;
  }

  async generate(input: {
    readonly instructions: string;
    readonly learningLanguage: LearningLanguage;
    readonly messages: readonly { readonly content: string }[];
  }): Promise<string> {
    if (input.instructions.includes('"evidenceMessageIndices"')) {
      const feedback: Record<LearningLanguage, string> = {
        ja: JSON.stringify({
          scores: {
            vocabulary: 3,
            structure: 3,
            clarity: 3,
            grammar: 3,
            naturalness: 3,
          },
          reasons: {
            vocabulary: '複数の語彙を使っています。',
            structure: '発言の流れが分かります。',
            clarity: '内容を読み取れます。',
            grammar: '文の形は概ね整っています。',
            naturalness: '自然な表現が見られます。',
          },
          evidenceMessageIndices: {
            vocabulary: [0],
            structure: [0],
            clarity: [0],
            grammar: [0],
            naturalness: [0],
          },
          strength: '経験を伝える表現ができています。',
          strengthEvidenceMessageIndices: [0],
          nextStep: '理由を一つ添えて説明してみましょう。',
          nextStepEvidenceMessageIndices: [0],
          hints: ['addReason'],
        }),
        en: JSON.stringify({
          scores: {
            vocabulary: 3,
            structure: 3,
            clarity: 3,
            grammar: 3,
            naturalness: 3,
          },
          reasons: {
            vocabulary: 'You use several relevant words.',
            structure: 'The ideas follow a clear order.',
            clarity: 'The main point is understandable.',
            grammar: 'The sentence forms are generally clear.',
            naturalness: 'Some common expressions are used.',
          },
          evidenceMessageIndices: {
            vocabulary: [0],
            structure: [0],
            clarity: [0],
            grammar: [0],
            naturalness: [0],
          },
          strength: 'You can describe an experience clearly.',
          strengthEvidenceMessageIndices: [0],
          nextStep: 'Try adding one reason to an opinion.',
          nextStepEvidenceMessageIndices: [0],
          hints: ['addReason'],
        }),
        'zh-Hans': JSON.stringify({
          scores: {
            vocabulary: 3,
            structure: 3,
            clarity: 3,
            grammar: 3,
            naturalness: 3,
          },
          reasons: {
            vocabulary: '使用了多种相关词语。',
            structure: '表达顺序清晰。',
            clarity: '主要内容容易理解。',
            grammar: '句子结构总体清楚。',
            naturalness: '使用了一些常见表达。',
          },
          evidenceMessageIndices: {
            vocabulary: [0],
            structure: [0],
            clarity: [0],
            grammar: [0],
            naturalness: [0],
          },
          strength: '你能清楚地描述经历。',
          strengthEvidenceMessageIndices: [0],
          nextStep: '试着为观点补充一个理由。',
          nextStepEvidenceMessageIndices: [0],
          hints: ['addReason'],
        }),
        ko: JSON.stringify({
          scores: {
            vocabulary: 3,
            structure: 3,
            clarity: 3,
            grammar: 3,
            naturalness: 3,
          },
          reasons: {
            vocabulary: '주제에 맞는 여러 단어를 사용합니다.',
            structure: '내용의 순서가 분명합니다.',
            clarity: '핵심 내용을 이해할 수 있습니다.',
            grammar: '문장 형태가 대체로 명확합니다.',
            naturalness: '일상적인 표현을 사용합니다.',
          },
          evidenceMessageIndices: {
            vocabulary: [0],
            structure: [0],
            clarity: [0],
            grammar: [0],
            naturalness: [0],
          },
          strength: '경험을 명확하게 설명할 수 있습니다.',
          strengthEvidenceMessageIndices: [0],
          nextStep: '의견에 이유를 하나 덧붙여 보세요.',
          nextStepEvidenceMessageIndices: [0],
          hints: ['addReason'],
        }),
      };
      return feedback[input.learningLanguage];
    }
    const responses: Record<LearningLanguage, string> = {
      ja: 'それは興味深いですね。特にどんなところが好きですか？',
      en: 'That sounds interesting. What do you enjoy most about it?',
      'zh-Hans': '听起来很有意思。你最喜欢哪一点？',
      ko: '흥미롭네요. 어떤 점이 가장 마음에 드세요?',
    };
    return responses[input.learningLanguage];
  }
}

function extractOutputText(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === 'string') return payload.output_text;
  if (!Array.isArray(payload.output)) throw errors.unavailable();
  const parts: string[] = [];
  for (const item of payload.output) {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('content' in item) ||
      !Array.isArray(item.content)
    ) {
      continue;
    }
    for (const content of item.content) {
      if (
        typeof content === 'object' &&
        content !== null &&
        'type' in content &&
        (content.type === 'output_text' || content.type === 'refusal') &&
        'text' in content &&
        typeof content.text === 'string'
      ) {
        parts.push(content.text);
      }
    }
  }
  return parts.join('');
}
