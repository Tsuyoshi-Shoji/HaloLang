import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/domain/api-error.js';
import { OpenAiClient, UnavailableAiProvider } from '../src/integrations/openai-client.js';

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI integration', () => {
  it('通信を注入しない既定構成ではModerationと生成を送信しない', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const client = new OpenAiClient('test-key');
    await expect(client.isFlagged(['synthetic'])).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    await expect(client.generate({
      model: 'test', instructions: 'test', learningLanguage: 'en', messages: [],
    })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('未確認の送信先では生成と安全性検査の双方を拒否する', async () => {
    const provider = new UnavailableAiProvider();
    await expect(provider.isFlagged()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    await expect(provider.generate()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('uses the moderation endpoint before interpreting input as safe', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ results: [{ flagged: true }] }), {
        status: 200,
      }),
    );
    const client = new OpenAiClient('test-key', 1_000, fetcher);

    await expect(client.isFlagged(['unsafe example'])).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.openai.com/v1/moderations',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer test-key',
        }),
        body: JSON.stringify({
          model: 'omni-moderation-latest',
          input: ['unsafe example'],
        }),
      }),
    );
  });

  it('blocks if any history item is flagged', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [{ flagged: false }, { flagged: true }],
        }),
        { status: 200 },
      ),
    );
    const client = new OpenAiClient('test-key', 1_000, fetcher);

    await expect(client.isFlagged(['safe history', 'flagged history'])).resolves
      .toBe(true);
  });

  it('uses server-owned model configuration and disables response storage', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: 'A generated reply.' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const client = new OpenAiClient('test-key', 1_000, fetcher);

    await expect(
      client.generate({
        model: 'gpt-6-luna',
        instructions: 'Speak English.',
        learningLanguage: 'en',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).resolves.toBe('A generated reply.');
    const requestBody = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(requestBody.model).toBe('gpt-6-luna');
    expect(requestBody.store).toBe(false);
    expect(requestBody.instructions).toBe('Speak English.');
    expect(requestBody.reasoning).toBeUndefined();
    expect(requestBody.max_output_tokens).toBe(512);
  });

  it('通話の検証指定を Responses API に渡す', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: 'completed', output_text: 'Hello.' }), { status: 200 }),
    );
    const client = new OpenAiClient('test-key', 1_000, fetcher);
    await client.generate({
      model: 'gpt-6.2-sol',
      instructions: 'Speak English.',
      learningLanguage: 'en',
      messages: [{ role: 'user', content: 'hello' }],
      reasoningEffort: 'low',
      maxOutputTokens: 1536,
    });
    const requestBody = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(requestBody.reasoning).toEqual({ effort: 'low' });
    expect(requestBody.max_output_tokens).toBe(1536);
    expect(requestBody.store).toBe(false);
  });

  it('fails closed on provider and malformed moderation responses', async () => {
    const failedFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('provider detail', { status: 500 }),
    );
    const client = new OpenAiClient('test-key', 1_000, failedFetcher);

    await expect(client.isFlagged(['text'])).rejects.toThrow(ApiError);
  });
});
