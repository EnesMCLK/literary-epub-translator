import {
  AIProviderId,
  BookStrategy,
  GlossaryEntry,
  UILanguage,
  UsageStats,
} from '../types/ai';
import {
  getProviderApiKey,
  PROVIDERS,
  resolveEffectiveModelId,
} from '../config/providers';
import {
  ANALYSIS_RESPONSE_SCHEMA,
  BookAnalysisMetadata,
  getAnalysisPrompt,
  getSystemInstruction,
} from '../prompts';
import {
  AIProviderClient,
  AIProviderError,
  createAIProviderClient,
} from './aiProvider';
import {
  BatchSegmentInput,
  chunkHtmlContent,
  ContextPair,
  formatBatchUserPrompt,
  parseBatchResponse,
  stripMarkdownFences,
  validateTranslatedSegment,
} from './batcher';
import { isNonTranslatableHtml } from './epubDom';
import { buildTranslationMemoryKey, fileStorage } from './storageService';
import { STRINGS_LOGS } from '../lang/logs';

function getLogStr(uiLang: string, key: string): string {
  const bundle = STRINGS_LOGS[uiLang] || STRINGS_LOGS.en;
  return bundle[key] || STRINGS_LOGS.en[key] || key;
}

export interface TranslatorOptions {
  providerId: AIProviderId;
  modelId: string;
  customModelId?: string;
  apiKey?: string;
  baseUrl?: string;
  temperature?: number;
  sourceLanguage?: string;
  targetLanguage?: string;
  isPaidTier?: boolean;
  /** Optional injection point for unit tests */
  clientOverride?: AIProviderClient;
}

export interface BatchTranslationResult {
  translations: Map<number, string>;
  repairedCount: number;
  cachedCount: number;
  failedIndices: number[];
}

export class LiteraryTranslator {
  readonly providerId: AIProviderId;
  readonly modelId: string;
  private readonly apiKey: string;
  private readonly baseUrl?: string;
  private readonly isPaidTier: boolean;
  private readonly sourceLanguage: string;
  private readonly targetLanguage: string;
  private readonly clientOverride?: AIProviderClient;

  private temperature: number;
  private bookStrategy: BookStrategy | null = null;
  private strategyFingerprint: string = 'default';

  private usage: UsageStats = {
    promptTokens: 0,
    candidatesTokens: 0,
    totalTokens: 0,
    cachedTokens: 0,
  };

  private readonly REQUEST_DELAY_MS = 4500;
  private readonly MAX_SINGLE_CHUNK_LENGTH = 6000;

  constructor(options: TranslatorOptions) {
    this.providerId = options.providerId;
    this.modelId = resolveEffectiveModelId(options.providerId, options.modelId, options.customModelId);
    this.apiKey = options.apiKey?.trim() || getProviderApiKey(options.providerId);
    this.baseUrl = options.baseUrl?.trim() || undefined;
    this.temperature = Math.max(0.15, Math.min(0.4, options.temperature ?? 0.3));
    this.sourceLanguage = options.sourceLanguage || 'Automatic';
    this.targetLanguage = options.targetLanguage || 'Turkish';
    this.isPaidTier = PROVIDERS[options.providerId].supportsFreeTier
      ? Boolean(options.isPaidTier)
      : true;
    this.clientOverride = options.clientOverride;
  }

  private getClient(overrideModelId?: string): AIProviderClient {
    if (this.clientOverride) return this.clientOverride;
    return createAIProviderClient({
      providerId: this.providerId,
      apiKey: this.apiKey,
      modelId: overrideModelId || this.modelId,
      baseUrl: this.baseUrl,
    });
  }

  private recordUsage(delta: UsageStats): void {
    this.usage.promptTokens += delta.promptTokens || 0;
    this.usage.candidatesTokens += delta.candidatesTokens || 0;
    this.usage.totalTokens += delta.totalTokens || 0;
    this.usage.cachedTokens = (this.usage.cachedTokens || 0) + (delta.cachedTokens || 0);
  }

  getUsage(): UsageStats {
    return { ...this.usage };
  }

  setStrategy(strategy: BookStrategy): void {
    this.bookStrategy = strategy;
    if (typeof strategy.detected_creativity_level === 'number' && !Number.isNaN(strategy.detected_creativity_level)) {
      this.temperature = Math.max(0.15, Math.min(0.4, strategy.detected_creativity_level));
    }
    // Lightweight fingerprint so changing glossary/strategy invalidates stale cache entries
    const glossarySig = (strategy.glossary || [])
      .map((g) => `${g.source}=${g.target}`)
      .sort()
      .join(';');
    const rawSig = `${strategy.genre_en}|${strategy.tone_en}|${strategy.register_note || ''}|${glossarySig}`;
    let h = 2166136261;
    for (let i = 0; i < rawSig.length; i++) {
      h ^= rawSig.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    this.strategyFingerprint = (h >>> 0).toString(36);
  }

  private buildCacheKey(htmlSnippet: string): string {
    return buildTranslationMemoryKey(
      this.providerId,
      this.modelId,
      this.sourceLanguage,
      this.targetLanguage,
      this.strategyFingerprint,
      htmlSnippet.trim()
    );
  }

  /**
   * Analyzes book metadata + real prose sample to generate BookStrategy + Glossary.
   */
  async analyzeBook(
    metadata: BookAnalysisMetadata,
    sampleText: string | undefined,
    uiLang: UILanguage = 'en',
    feedback?: string,
    onLog?: (msg: string, type: 'info' | 'warning' | 'error' | 'success') => void
  ): Promise<BookStrategy> {
    let activeModel = this.modelId;
    const prompt = getAnalysisPrompt(
      this.sourceLanguage,
      this.targetLanguage,
      metadata,
      uiLang,
      sampleText,
      feedback
    );

    let attempt = 0;
    const baseMaxRetries = 2;

    while (attempt <= 4) {
      try {
        const client = this.getClient(activeModel);
        const res = await client.generate({
          prompt,
          temperature: 0.25,
          jsonMode: true,
          jsonSchema: ANALYSIS_RESPONSE_SCHEMA,
          maxOutputTokens: 2048,
          timeoutMs: 60_000,
        });

        this.recordUsage(res.usage);

        const parsed = this.parseStrategyJson(res.text);
        if (parsed) {
          return parsed;
        }
        throw new Error('Malformed JSON returned from literary analysis.');
      } catch (err: unknown) {
        const providerErr = err instanceof AIProviderError ? err : null;
        const msg = err instanceof Error ? err.message : String(err);

        if (providerErr?.code === 'AUTH_ERROR' || providerErr?.code === 'CORS_OR_NETWORK') {
          if (onLog) onLog(getLogStr(uiLang, 'error').replace('{0}', msg), 'error');
          throw err;
        }

        const isQuota = providerErr?.code === 'QUOTA_EXCEEDED' || msg.toLowerCase().includes('429');
        const isModelOrServer =
          providerErr?.code === 'MODEL_NOT_FOUND' || providerErr?.code === 'SERVER_ERROR';

        attempt++;
        const maxRetries = isQuota ? 4 : baseMaxRetries;
        if (attempt > maxRetries) {
          if (onLog) onLog(getLogStr(uiLang, 'error').replace('{0}', msg), 'warning');
          break;
        }

        // Fall back to provider's stable default model on 404/500
        const defaultModel = PROVIDERS[this.providerId].defaultModelId;
        if (isModelOrServer && activeModel !== defaultModel) {
          if (onLog) {
            onLog(
              getLogStr(uiLang, 'error').replace('{0}', `Model fallback -> ${defaultModel}`),
              'warning'
            );
          }
          activeModel = defaultModel;
          attempt = 0;
          continue;
        }

        if (isQuota) {
          const waitTime = 2000 * Math.pow(2, attempt);
          if (onLog) onLog(getLogStr(uiLang, 'quotaExceeded'), 'warning');
          await new Promise((r) => setTimeout(r, waitTime));
          continue;
        }

        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    return {
      genre_en: 'Literature',
      tone_en: 'Narrative',
      author_style_en: 'Fluid',
      strategy_en: 'Faithful literary prose preserving voice and nuance.',
      genre_translated: uiLang === 'tr' ? 'Edebiyat' : 'Literature',
      tone_translated: uiLang === 'tr' ? 'Anlatı' : 'Narrative',
      author_style_translated: uiLang === 'tr' ? 'Akıcı' : 'Fluid',
      strategy_translated:
        uiLang === 'tr'
          ? 'Yazarın sesini ve edebi akıcılığı koruyan sadık çeviri.'
          : 'Faithful literary prose preserving voice and nuance.',
      literary_fidelity_note:
        uiLang === 'tr'
          ? 'Analiz kotası veya ağ hatası nedeniyle standart edebi strateji kullanılıyor.'
          : 'Using standard literary strategy due to network/quota fallback.',
      register_note: 'Keep consistent natural register matching the narrator and dialogue.',
      detected_creativity_level: 0.3,
      glossary: [],
      isFallback: true,
    };
  }

  private parseStrategyJson(rawText: string): BookStrategy | null {
    let jsonStr = stripMarkdownFences(rawText || '{}');
    const firstBrace = jsonStr.indexOf('{');
    const lastBrace = jsonStr.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      jsonStr = jsonStr.slice(firstBrace, lastBrace + 1);
    }

    const parsed = JSON.parse(jsonStr) as Partial<BookStrategy>;
    if (!parsed || typeof parsed !== 'object') return null;

    const rawGlossary = Array.isArray(parsed.glossary) ? parsed.glossary : [];
    const glossary: GlossaryEntry[] = rawGlossary
      .filter(
        (g): g is GlossaryEntry =>
          Boolean(g) &&
          typeof g.source === 'string' &&
          typeof g.target === 'string' &&
          g.source.trim().length > 0 &&
          g.target.trim().length > 0
      )
      .map((g) => ({
        source: g.source.trim(),
        target: g.target.trim(),
        type: g.type === 'character' || g.type === 'place' || g.type === 'term' ? g.type : 'term',
        note: typeof g.note === 'string' ? g.note.trim() : undefined,
      }));

    const creativity =
      typeof parsed.detected_creativity_level === 'number' && !Number.isNaN(parsed.detected_creativity_level)
        ? Math.max(0.15, Math.min(0.4, parsed.detected_creativity_level))
        : 0.3;

    return {
      genre_en: parsed.genre_en || 'Literature',
      tone_en: parsed.tone_en || 'Narrative',
      author_style_en: parsed.author_style_en || 'Fluid',
      strategy_en: parsed.strategy_en || 'Faithful literary translation',
      genre_translated: parsed.genre_translated || parsed.genre_en || 'Literature',
      tone_translated: parsed.tone_translated || parsed.tone_en || 'Narrative',
      author_style_translated: parsed.author_style_translated || parsed.author_style_en || 'Fluid',
      strategy_translated: parsed.strategy_translated || parsed.strategy_en || 'Faithful literary translation',
      literary_fidelity_note: parsed.literary_fidelity_note || '',
      register_note: parsed.register_note || '',
      detected_creativity_level: creativity,
      glossary,
    };
  }

  async translateMetadata(metadata: BookAnalysisMetadata): Promise<BookAnalysisMetadata> {
    const result = { ...metadata };
    try {
      if (metadata.title && metadata.title !== 'Untitled') {
        result.title = await this.translateSingle(metadata.title);
      }
      if (metadata.description && metadata.description.trim().length > 0) {
        result.description = await this.translateSingle(metadata.description);
      }
    } catch (err) {
      console.warn('Metadata translation skipped:', err);
    }
    return result;
  }

  /**
   * Smart Multi-Segment Batch Translation with:
   * - IndexedDB Translation Memory lookup (zero-cost reuse across retries/sessions)
   * - Read-only sliding context window for narrative & pronoun continuity
   * - Per-segment structural & quality validation
   * - Targeted 3-level escalation repair ONLY for any failed/missing segments
   */
  async translateBatch(
    items: BatchSegmentInput[],
    previousContext: ContextPair[] = [],
    signal?: AbortSignal
  ): Promise<BatchTranslationResult> {
    const translations = new Map<number, string>();
    const uncached: BatchSegmentInput[] = [];
    let cachedCount = 0;
    let repairedCount = 0;
    const failedIndices: number[] = [];

    // 1. Check Translation Memory cache & skip non-translatable items first
    for (const item of items) {
      const trimmed = item.html.trim();
      if (!trimmed || isNonTranslatableHtml(trimmed)) {
        translations.set(item.nodeIndex, item.html);
        continue;
      }

      const cached = await fileStorage.getCachedTranslation(this.buildCacheKey(trimmed));
      if (cached) {
        translations.set(item.nodeIndex, cached);
        cachedCount++;
      } else {
        uncached.push(item);
      }
    }

    if (uncached.length === 0) {
      return { translations, repairedCount, cachedCount, failedIndices };
    }

    // Single oversized node (> 6000 chars) goes straight to safe HTML chunking path
    if (uncached.length === 1 && uncached[0].html.length > this.MAX_SINGLE_CHUNK_LENGTH) {
      const onlyItem = uncached[0];
      const trans = await this.translateSingle(onlyItem.html, false, signal);
      translations.set(onlyItem.nodeIndex, trans);
      return { translations, repairedCount, cachedCount, failedIndices };
    }

    // 2. Call provider once for the whole Smart Batch
    const batchPrompt = formatBatchUserPrompt(uncached, previousContext);
    const sysInstruction = getSystemInstruction(
      this.sourceLanguage,
      this.targetLanguage,
      this.bookStrategy,
      0,
      true
    );

    const rawBatchResponse = await this.callProviderWithRetry(
      {
        systemInstruction: sysInstruction,
        prompt: batchPrompt,
        temperature: this.temperature,
        signal,
        timeoutMs: 90_000,
      },
      signal
    );

    const parsedMap = parseBatchResponse(
      rawBatchResponse,
      uncached.map((u) => u.nodeIndex)
    );

    // 3. Validate each returned segment; queue only missing/invalid segments for targeted repair
    const needsRepair: BatchSegmentInput[] = [];

    for (const item of uncached) {
      const candidate = parsedMap.get(item.nodeIndex);
      if (!candidate) {
        needsRepair.push(item);
        continue;
      }

      const check = validateTranslatedSegment(
        item.html,
        candidate,
        this.sourceLanguage,
        this.targetLanguage
      );

      if (check.valid) {
        translations.set(item.nodeIndex, candidate);
        await fileStorage.setCachedTranslation(this.buildCacheKey(item.html), candidate);
      } else {
        needsRepair.push(item);
      }
    }

    // 4. Targeted escalation repair ONLY for segments that failed batch validation (repairLevel 1 -> 2)
    for (const badItem of needsRepair) {
      if (signal?.aborted) {
        throw new AIProviderError(this.providerId, 'ABORTED', 'Stopped.', { retryable: false });
      }
      if (!this.isPaidTier) {
        await new Promise((r) => setTimeout(r, this.REQUEST_DELAY_MS));
      }
      try {
        const repaired = await this.translateSingle(badItem.html, true, signal);
        translations.set(badItem.nodeIndex, repaired);
        repairedCount++;
      } catch (err) {
        if (err instanceof AIProviderError && (err.code === 'QUOTA_EXCEEDED' || err.code === 'AUTH_ERROR' || err.code === 'ABORTED' || err.code === 'CORS_OR_NETWORK')) {
          throw err;
        }
        // Preserve original if emergency repair also fails so book remains readable
        translations.set(badItem.nodeIndex, badItem.html);
        failedIndices.push(badItem.nodeIndex);
      }
    }

    return { translations, repairedCount, cachedCount, failedIndices };
  }

  /**
   * Translates a single HTML snippet with automatic HTML-safe chunking and full 3-level repair escalation
   * (Level 0 Literary Voice -> Level 1 Strict Repair -> Level 2 Literal Emergency Mode).
   */
  async translateSingle(
    htmlSnippet: string,
    forceRepairMode: boolean = false,
    signal?: AbortSignal
  ): Promise<string> {
    const trimmed = htmlSnippet.trim();
    if (!trimmed || isNonTranslatableHtml(trimmed)) return htmlSnippet;

    const cacheKey = this.buildCacheKey(trimmed);
    if (!forceRepairMode) {
      const cached = await fileStorage.getCachedTranslation(cacheKey);
      if (cached) return cached;
    }

    const chunks = chunkHtmlContent(trimmed, this.MAX_SINGLE_CHUNK_LENGTH);
    let finalTranslation = '';

    if (this.isPaidTier && chunks.length > 1) {
      const results = await Promise.all(
        chunks.map(async (chunk) => {
          if (isNonTranslatableHtml(chunk)) return chunk;
          return this.translateSingleChunkWithEscalation(chunk, forceRepairMode, signal);
        })
      );
      finalTranslation = results.join('');
    } else {
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (isNonTranslatableHtml(chunk)) {
          finalTranslation += chunk;
          continue;
        }
        if (i > 0 && !this.isPaidTier) {
          await new Promise((r) => setTimeout(r, this.REQUEST_DELAY_MS));
        }
        finalTranslation += await this.translateSingleChunkWithEscalation(chunk, forceRepairMode, signal);
      }
    }

    if (finalTranslation && finalTranslation !== trimmed) {
      await fileStorage.setCachedTranslation(cacheKey, finalTranslation);
    }

    return finalTranslation || htmlSnippet;
  }

  private async translateSingleChunkWithEscalation(
    chunk: string,
    startAtRepairLevel1: boolean,
    signal?: AbortSignal
  ): Promise<string> {
    const levels = startAtRepairLevel1 ? [1, 2] : [0, 1, 2];

    for (let idx = 0; idx < levels.length; idx++) {
      const repairLevel = levels[idx];
      const temp = repairLevel === 0 ? this.temperature : repairLevel === 1 ? 0.2 : 0.1;

      const sysInstruction = getSystemInstruction(
        this.sourceLanguage,
        this.targetLanguage,
        this.bookStrategy,
        repairLevel,
        false
      );

      const raw = await this.callProviderWithRetry(
        {
          systemInstruction: sysInstruction,
          prompt: chunk,
          temperature: temp,
          signal,
          timeoutMs: 75_000,
        },
        signal
      );

      const translated = stripMarkdownFences(raw);
      const check = validateTranslatedSegment(
        chunk,
        translated,
        this.sourceLanguage,
        this.targetLanguage
      );

      if (check.valid) {
        return translated;
      }

      // If final emergency level (2) produced non-empty output, return it rather than throwing away a partial repair
      if (repairLevel === 2 && translated.length > 0) {
        return translated;
      }
    }

    return chunk;
  }

  private async callProviderWithRetry(
    req: Parameters<AIProviderClient['generate']>[0],
    signal?: AbortSignal
  ): Promise<string> {
    const maxRetries = this.isPaidTier ? 4 : 2;
    let attempt = 0;

    while (attempt <= maxRetries) {
      if (signal?.aborted) {
        throw new AIProviderError(this.providerId, 'ABORTED', 'Stopped.', { retryable: false });
      }

      try {
        const client = this.getClient();
        const res = await client.generate(req);
        this.recordUsage(res.usage);
        return res.text;
      } catch (err: unknown) {
        const pErr = err instanceof AIProviderError ? err : null;
        if (
          pErr &&
          (pErr.code === 'AUTH_ERROR' ||
            pErr.code === 'ABORTED' ||
            pErr.code === 'CORS_OR_NETWORK' ||
            pErr.code === 'MODEL_NOT_FOUND')
        ) {
          throw pErr;
        }

        attempt++;

        if (pErr?.code === 'QUOTA_EXCEEDED') {
          if (attempt > maxRetries) {
            throw pErr;
          }
          const delay = this.isPaidTier ? Math.min(2000 * Math.pow(1.7, attempt), 12_000) : 10_000;
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }

        if (attempt > maxRetries) {
          throw err;
        }

        const backoff = Math.min(1200 * Math.pow(1.6, attempt), 8000);
        await new Promise((r) => setTimeout(r, backoff));
      }
    }

    throw new AIProviderError(this.providerId, 'UNKNOWN', 'Exceeded maximum retry attempts.');
  }
}
