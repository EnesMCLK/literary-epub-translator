import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createAIProviderClient,
  AIProviderError,
  verifyProviderConnection,
} from '../aiProvider';
import {
  findModelConfig,
  getModelsForProvider,
  getRecommendedPaidModelId,
  isModelLocked,
  PROVIDER_LIST,
  resolveEffectiveModelId,
} from '../../config/providers';
import { calculateDynamicStats } from '../../utils/statsCalculator';
import { BookStats } from '../../types/ai';

describe('Multi-Provider Adapters & Dynamic Stats Calculator', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers all 6 requested providers with current non-deprecated models', () => {
    const ids = PROVIDER_LIST.map((p) => p.id);
    expect(ids).toEqual(['google', 'openai', 'anthropic', 'deepseek', 'qwen', 'gemma']);

    for (const id of ids) {
      expect(getModelsForProvider(id).length).toBeGreaterThanOrEqual(2);
    }

    // Legacy Gemini 2.5 IDs smoothly upgrade to Gemini Helium
    expect(resolveEffectiveModelId('google', 'gemini-2.5-flash')).toBe('gemini-helium');
    expect(findModelConfig('gemini-2.5-flash')?.id).toBe('gemini-helium');
  });

  it('sends Anthropic direct-browser CORS header and Ephemeral Prompt Caching block', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'Merhaba dünya' }],
          usage: { input_tokens: 50, output_tokens: 15, cache_read_input_tokens: 400 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const client = createAIProviderClient({
      providerId: 'anthropic',
      apiKey: 'sk-ant-test',
      modelId: 'claude-sonnet-5-6',
    });

    const res = await client.generate({
      systemInstruction: 'You are a literary translator.',
      prompt: 'Hello world',
      temperature: 0.3,
    });

    expect(res.text).toBe('Merhaba dünya');
    expect(res.usage.cachedTokens).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const headers = init?.headers as Record<string, string>;
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(headers['x-api-key']).toBe('sk-ant-test');

    const body = JSON.parse(String(init?.body));
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('routes OpenAI, DeepSeek, Qwen, and custom-endpoint Gemma through OpenAI-compatible HTTP', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Çeviri tamamlandı' } }],
          usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const cases = [
      { providerId: 'openai' as const, modelId: 'gpt-6-luna', expectedUrl: 'https://api.openai.com/v1/chat/completions' },
      { providerId: 'deepseek' as const, modelId: 'deepseek-flash', expectedUrl: 'https://api.deepseek.com/v1/chat/completions' },
      { providerId: 'qwen' as const, modelId: 'qwen3.5-plus', expectedUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions' },
      { providerId: 'gemma' as const, modelId: 'gemma4:27b', baseUrl: 'http://localhost:11434/v1', expectedUrl: 'http://localhost:11434/v1/chat/completions' },
    ];

    for (const c of cases) {
      const client = createAIProviderClient({
        providerId: c.providerId,
        apiKey: c.baseUrl ? '' : 'sk-test-key',
        modelId: c.modelId,
        baseUrl: c.baseUrl,
      });
      const res = await client.generate({ prompt: 'Hello', temperature: 0.3 });
      expect(res.text).toBe('Çeviri tamamlandı');
    }

    const calledUrls = fetchMock.mock.calls.map((call) => call[0]);
    expect(calledUrls).toEqual(cases.map((c) => c.expectedUrl));
  });

  it('classifies browser CORS fetch TypeError into actionable CORS_OR_NETWORK AIProviderError', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const client = createAIProviderClient({
      providerId: 'deepseek',
      apiKey: 'sk-test',
      modelId: 'deepseek-flash',
    });

    await expect(client.generate({ prompt: 'Hello' })).rejects.toSatisfy(
      (err: unknown) => err instanceof AIProviderError && err.code === 'CORS_OR_NETWORK'
    );
  });

  it('calculates Smart Batch cost and duration accurately across Free Gemini vs Paid Anthropic/DeepSeek', () => {
    const sampleBook: BookStats = {
      totalChars: 300_000,
      totalWords: 50_000,
      totalSentences: 3_000,
      estimatedTokens: 150_000,
      estimatedSegments: 1_500,
      estimatedChunks: 85, // Smart Batches!
      estimatedDurationFree: 6,
      estimatedDurationPro: 2,
    };

    const freeGemini = calculateDynamicStats(sampleBook, 'Turkish', 'gemini-helium', true, false, 'Ücretsiz', 'google');
    expect(freeGemini?.isFreePricing).toBe(true);
    expect(freeGemini?.costDisplay).toBe('Ücretsiz');
    expect(freeGemini?.batchesCount).toBe(85);
    expect(freeGemini?.dynamicDurationFree).toBeLessThan(15); // 85 batches @ 15 RPM = ~6 min instead of 100+ min!

    const paidDeepSeek = calculateDynamicStats(sampleBook, 'Turkish', 'deepseek-flash', true, true, 'Ücretsiz', 'deepseek');
    expect(paidDeepSeek?.isFreePricing).toBe(false);
    expect(paidDeepSeek?.dynamicCost).toBeLessThan(0.10);

    const paidClaude = calculateDynamicStats(sampleBook, 'Turkish', 'claude-sonnet-5-6', true, true, 'Ücretsiz', 'anthropic');
    expect(paidClaude?.isFreePricing).toBe(false);
    expect(paidClaude?.dynamicCost).toBeGreaterThan(paidDeepSeek!.dynamicCost);
  });

  it('keeps free models unlocked, locks paid models until key verification, and selects optimal paid models', () => {
    const googleModels = getModelsForProvider('google');
    const helium = googleModels.find((m) => m.id === 'gemini-helium')!;
    const carbon = googleModels.find((m) => m.id === 'gemini-4-carbon')!;

    // Unverified Google key: Free models unlocked, Paid-only models locked
    expect(
      isModelLocked(helium, { apiKey: '', modelId: 'gemini-helium', isPaidTier: false, isKeyVerified: false })
    ).toBe(false);
    expect(
      isModelLocked(carbon, { apiKey: 'AIzaTest', modelId: 'gemini-4-carbon', isPaidTier: true, isKeyVerified: false })
    ).toBe(true);

    // Verified Google key + Paid Tier ON: Paid models unlock
    expect(
      isModelLocked(carbon, { apiKey: 'AIzaTest', modelId: 'gemini-4-carbon', isPaidTier: true, isKeyVerified: true })
    ).toBe(false);

    // Paid-only providers (OpenAI/Claude/DeepSeek/Qwen) stay locked until isKeyVerified === true
    const claudeHaiku = getModelsForProvider('anthropic').find((m) => m.id === 'claude-haiku-5-5')!;
    expect(
      isModelLocked(claudeHaiku, { apiKey: 'sk-ant-unverified', modelId: 'claude-haiku-5-5', isPaidTier: true, isKeyVerified: false })
    ).toBe(true);
    expect(
      isModelLocked(claudeHaiku, { apiKey: 'sk-ant-verified', modelId: 'claude-haiku-5-5', isPaidTier: true, isKeyVerified: true })
    ).toBe(false);

    // Optimal recommended paid models per provider
    expect(getRecommendedPaidModelId('google')).toBe('gemini-helium');
    expect(getRecommendedPaidModelId('openai')).toBe('gpt-6-luna');
    expect(getRecommendedPaidModelId('anthropic')).toBe('claude-haiku-5-5');
    expect(getRecommendedPaidModelId('deepseek')).toBe('deepseek-flash');
    expect(getRecommendedPaidModelId('qwen')).toBe('qwen3.5-plus');
    expect(getRecommendedPaidModelId('gemma')).toBe('gemma-4-31b-it');
  });

  it('verifies Google keys via zero-token GET /v1beta/models and parses real JSON error messages', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    // Valid key (with accidental quotes/spaces cleaned)
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [{ name: 'models/gemini-helium' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const okRes = await verifyProviderConnection({
      providerId: 'google',
      apiKey: ' "AIzaValidKey123" ',
      modelId: 'gemini-helium',
    });
    expect(okRes.ok).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=20');
    const reqHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(reqHeaders['x-goog-api-key']).toBe('AIzaValidKey123');

    // Invalid key returns real Google message (NOT opaque httpMeta wrapper)
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: 'API key not valid. Please pass a valid API key.',
            status: 'INVALID_ARGUMENT',
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const errRes = await verifyProviderConnection({
      providerId: 'google',
      apiKey: 'AIzaInvalid',
      modelId: 'gemini-helium',
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.errorCode).toBe('AUTH_ERROR');
    expect(errRes.message).toContain('API key not valid');
    expect(errRes.message).not.toContain('httpMeta');
  });
});
