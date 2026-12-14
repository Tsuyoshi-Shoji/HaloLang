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
    readonly messages: readonly {
      readonly role: HistoryRole;
      readonly content: string;
    }[];
  }): Promise<string>;
}

export class OpenAiClient implements AiProvider {
  constructor(
    private readonly apiKey: string,
    private readonly requestTimeoutMs = 35_000,
    private readonly fetcher: typeof fetch = fetch,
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
        max_output_tokens: MAX_CHAT_OUTPUT_TOKENS,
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
    readonly learningLanguage: LearningLanguage;
    readonly messages: readonly { readonly content: string }[];
  }): Promise<string> {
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
