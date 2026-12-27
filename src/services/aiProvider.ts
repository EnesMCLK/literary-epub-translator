import { GoogleGenAI } from '@google/genai';
import {
  AIProviderId,
  LLMGenerateRequest,
  LLMGenerateResponse,
} from '../types/ai';
import { PROVIDERS } from '../config/providers';

export type AIErrorCode =
  | 'AUTH_ERROR'
  | 'QUOTA_EXCEEDED'
  | 'CORS_OR_NETWORK'
  | 'TIMEOUT'
  | 'MODEL_NOT_FOUND'
  | 'BAD_REQUEST'
  | 'SERVER_ERROR'
  | 'ABORTED'
  | 'UNKNOWN';

export class AIProviderError extends Error {
  readonly code: AIErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly providerId: AIProviderId;

  constructor(
    providerId: AIProviderId,
    code: AIErrorCode,
    message: string,
    options?: { status?: number; retryable?: boolean }
  ) {
    super(message);
    this.name = 'AIProviderError';
    this.providerId = providerId;
    this.code = code;
    this.status = options?.status;
    this.retryable = options?.retryable ?? (
      code === 'QUOTA_EXCEEDED' || code === 'TIMEOUT' || code === 'SERVER_ERROR'
    );
  }
}

export interface AIProviderClientConfig {
  providerId: AIProviderId;
  apiKey: string;
  modelId: string;
  baseUrl?: string;
}

export interface AIProviderClient {
  readonly providerId: AIProviderId;
  readonly modelId: string;
  generate(req: LLMGenerateRequest): Promise<LLMGenerateResponse>;
}

function isLocalhostUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(url.trim());
}

function normalizeBaseUrl(rawUrl: string, fallback: string): string {
  const chosen = (rawUrl || fallback).trim().replace(/\/+$/, '');
  return chosen;
}

function classifyHttpError(
  providerId: AIProviderId,
  status: number,
  bodyText: string
): AIProviderError {
  const lower = bodyText.toLowerCase();

  if (status === 401 || status === 403 || lower.includes('invalid api key') || lower.includes('authentication')) {
    if (lower.includes('cors')) {
      return new AIProviderError(
        providerId,
        'CORS_OR_NETWORK',
        `CORS blocked by ${PROVIDERS[providerId].name} organization policy. Configure a Custom Base URL / proxy in Settings.`,
        { status, retryable: false }
      );
    }
    return new AIProviderError(
      providerId,
      'AUTH_ERROR',
      `API_KEY_INVALID: ${PROVIDERS[providerId].name} rejected the API key (HTTP ${status}).`,
      { status, retryable: false }
    );
  }

  if (status === 429 || lower.includes('rate limit') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new AIProviderError(
      providerId,
      'QUOTA_EXCEEDED',
      `API_QUOTA_EXCEEDED (HTTP ${status}): ${bodyText.slice(0, 240)}`,
      { status, retryable: true }
    );
  }

  if (status === 404 || lower.includes('model_not_found') || lower.includes('does not exist')) {
    return new AIProviderError(
      providerId,
      'MODEL_NOT_FOUND',
      `Model not found on ${PROVIDERS[providerId].name} (HTTP ${status}): ${bodyText.slice(0, 240)}`,
      { status, retryable: false }
    );
  }

  if (status >= 500) {
    return new AIProviderError(
      providerId,
      'SERVER_ERROR',
      `${PROVIDERS[providerId].name} server error (HTTP ${status}): ${bodyText.slice(0, 240)}`,
      { status, retryable: true }
    );
  }

  return new AIProviderError(
    providerId,
    'BAD_REQUEST',
    `${PROVIDERS[providerId].name} request error (HTTP ${status}): ${bodyText.slice(0, 240)}`,
    { status, retryable: false }
  );
}

function createAbortRace(timeoutMs: number, externalSignal?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
  wasTimedOut: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    controller,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Adapter 1: Official @google/genai >= 3.12 Interactions API (Google Gemini & Google AI Studio Gemma)
 */
class GoogleInteractionsAdapter implements AIProviderClient {
  readonly providerId: AIProviderId;
  readonly modelId: string;
  private readonly apiKey: string;

  constructor(config: AIProviderClientConfig) {
    this.providerId = config.providerId;
    this.modelId = config.modelId;
    this.apiKey = config.apiKey;
  }

  async generate(req: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    if (!this.apiKey || this.apiKey === 'AI_BROWSER_PLACEHOLDER_KEY') {
      throw new AIProviderError(this.providerId, 'AUTH_ERROR', 'API_KEY_INVALID: Missing Google API key.', {
        retryable: false,
      });
    }

    const ai = new GoogleGenAI({ apiKey: this.apiKey });
    const timeoutMs = req.timeoutMs ?? 90_000;

    const executeCall = async (foldSystemIntoInput: boolean, disableJsonFormat: boolean) => {
      const generationConfig: Record<string, unknown> = {};
      if (req.temperature !== undefined) {
        generationConfig.temperature = req.temperature;
      }
      if (req.maxOutputTokens !== undefined) {
        generationConfig.max_output_tokens = req.maxOutputTokens;
      }

      const inputContent = foldSystemIntoInput && req.systemInstruction
        ? `${req.systemInstruction}\n\n---\n\n${req.prompt}`
        : req.prompt;

      const params: Parameters<typeof ai.interactions.create>[0] & { stream: false } = {
        model: this.modelId,
        input: inputContent,
        store: false,
        stream: false,
        safety_settings: [
          { type: 'harassment', threshold: 'block_none' },
          { type: 'hate_speech', threshold: 'block_none' },
          { type: 'sexually_explicit', threshold: 'block_none' },
          { type: 'dangerous_content', threshold: 'block_none' },
        ],
      };

      if (!foldSystemIntoInput && req.systemInstruction) {
        params.system_instruction = req.systemInstruction;
      }

      if (Object.keys(generationConfig).length > 0) {
        params.generation_config = generationConfig;
      }

      if (!disableJsonFormat && (req.jsonSchema || req.jsonMode)) {
        params.response_format = {
          type: 'text',
          mime_type: 'application/json',
          ...(req.jsonSchema ? { schema: req.jsonSchema } : {}),
        };
      }

      const timeoutPromise = new Promise<never>((_, reject) => {
        const t = setTimeout(() => {
          reject(new AIProviderError(this.providerId, 'TIMEOUT', 'API_TIMEOUT', { retryable: true }));
        }, timeoutMs);
        if (req.signal) {
          req.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              reject(new AIProviderError(this.providerId, 'ABORTED', 'Stopped.', { retryable: false }));
            },
            { once: true }
          );
        }
      });

      const interaction = await Promise.race([
        ai.interactions.create(params),
        timeoutPromise,
      ]);

      const usage = interaction.usage;
      const promptTokens = usage?.total_input_tokens ?? 0;
      const candidatesTokens = usage?.total_output_tokens ?? 0;
      const totalTokens = usage?.total_tokens ?? (promptTokens + candidatesTokens);
      const cachedTokens = usage?.total_cached_tokens ?? 0;

      return {
        text: interaction.output_text || '',
        usage: {
          promptTokens,
          candidatesTokens,
          totalTokens,
          cachedTokens,
        },
      };
    };

    try {
      return await executeCall(false, false);
    } catch (err: unknown) {
      if (err instanceof AIProviderError) throw err;
      const rawMsg = err instanceof Error ? err.message : String(err);
      const lower = rawMsg.toLowerCase();

      // Gemma models on some tiers reject system_instruction or JSON response_format; retry gracefully by folding
      if (
        (this.providerId === 'gemma' || this.modelId.toLowerCase().includes('gemma')) &&
        (lower.includes('400') || lower.includes('developer instruction') || lower.includes('response_format') || lower.includes('unsupported'))
      ) {
        try {
          return await executeCall(true, true);
        } catch (retryErr: unknown) {
          throw this.normalizeSdkError(retryErr);
        }
      }

      throw this.normalizeSdkError(err);
    }
  }

  private normalizeSdkError(err: unknown): AIProviderError {
    if (err instanceof AIProviderError) return err;
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();

    if (lower.includes('abort') || msg === 'Stopped.') {
      return new AIProviderError(this.providerId, 'ABORTED', 'Stopped.', { retryable: false });
    }
    if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
      return new AIProviderError(this.providerId, 'QUOTA_EXCEEDED', `API_QUOTA_EXCEEDED: ${msg}`, {
        status: 429,
        retryable: true,
      });
    }
    if (lower.includes('401') || lower.includes('403') || lower.includes('api key') || lower.includes('permission_denied')) {
      return new AIProviderError(this.providerId, 'AUTH_ERROR', `API_KEY_INVALID: ${msg}`, {
        status: 403,
        retryable: false,
      });
    }
    if (lower.includes('404') || lower.includes('not found') || lower.includes('unsupported model')) {
      return new AIProviderError(this.providerId, 'MODEL_NOT_FOUND', msg, {
        status: 404,
        retryable: false,
      });
    }
    if (lower.includes('500') || lower.includes('503') || lower.includes('internal') || lower.includes('unavailable')) {
      return new AIProviderError(this.providerId, 'SERVER_ERROR', msg, {
        status: 500,
        retryable: true,
      });
    }
    if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
      return new AIProviderError(this.providerId, 'CORS_OR_NETWORK', `Network error contacting Google API: ${msg}`, {
        retryable: true,
      });
    }
    return new AIProviderError(this.providerId, 'UNKNOWN', msg, { retryable: false });
  }
}

/**
 * Adapter 2: OpenAI-Compatible Chat Completions API
 * Powers OpenAI (ChatGPT), DeepSeek, Qwen (Alibaba Cloud Model Studio), and Custom/Local Gemma (Ollama, LM Studio, OpenRouter).
 */
class OpenAICompatibleAdapter implements AIProviderClient {
  readonly providerId: AIProviderId;
  readonly modelId: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: AIProviderClientConfig) {
    this.providerId = config.providerId;
    this.modelId = config.modelId;
    this.apiKey = config.apiKey;
    const defaultBase = PROVIDERS[config.providerId].defaultBaseUrl || 'http://localhost:11434/v1';
    this.baseUrl = normalizeBaseUrl(config.baseUrl || '', defaultBase);
  }

  async generate(req: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    if (!this.apiKey && !isLocalhostUrl(this.baseUrl)) {
      throw new AIProviderError(
        this.providerId,
        'AUTH_ERROR',
        `API_KEY_INVALID: Missing ${PROVIDERS[this.providerId].name} API key.`,
        { retryable: false }
      );
    }

    const endpoint = this.baseUrl.endsWith('/chat/completions')
      ? this.baseUrl
      : `${this.baseUrl}/chat/completions`;

    const doFetch = async (includeTemperature: boolean, includeResponseFormat: boolean) => {
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (req.systemInstruction) {
        messages.push({ role: 'system', content: req.systemInstruction });
      }
      messages.push({ role: 'user', content: req.prompt });

      const body: Record<string, unknown> = {
        model: this.modelId,
        messages,
      };
      if (includeTemperature && req.temperature !== undefined) {
        body.temperature = req.temperature;
      }
      if (includeResponseFormat && req.jsonMode) {
        body.response_format = { type: 'json_object' };
      }
      if (req.maxOutputTokens !== undefined) {
        body.max_tokens = req.maxOutputTokens;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }

      const { controller, cleanup, wasTimedOut } = createAbortRace(req.timeoutMs ?? 90_000, req.signal);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!res.ok) {
          const text = await res.text().catch(() => res.statusText);
          throw classifyHttpError(this.providerId, res.status, text);
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
          };
        };

        const text = data.choices?.[0]?.message?.content ?? '';
        const promptTokens = data.usage?.prompt_tokens ?? 0;
        const candidatesTokens = data.usage?.completion_tokens ?? 0;
        const totalTokens = data.usage?.total_tokens ?? (promptTokens + candidatesTokens);
        const cachedTokens = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;

        return {
          text,
          usage: { promptTokens, candidatesTokens, totalTokens, cachedTokens },
        };
      } catch (err: unknown) {
        if (err instanceof AIProviderError) throw err;
        if (wasTimedOut()) {
          throw new AIProviderError(this.providerId, 'TIMEOUT', 'API_TIMEOUT', { retryable: true });
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw new AIProviderError(this.providerId, 'ABORTED', 'Stopped.', { retryable: false });
        }
        // Browser fetch throws TypeError on CORS block or offline network
        throw new AIProviderError(
          this.providerId,
          'CORS_OR_NETWORK',
          `CORS_BLOCKED: Direct browser request to ${PROVIDERS[this.providerId].name} (${endpoint}) failed. This provider may block browser CORS origins — configure a CORS-enabled Custom Base URL / Proxy (e.g., OpenRouter, Cloudflare Worker, or local gateway) in Settings.`,
          { retryable: false }
        );
      } finally {
        cleanup();
      }
    };

    try {
      return await doFetch(true, Boolean(req.jsonMode));
    } catch (err: unknown) {
      // Reasoning models (e.g. certain GPT/DeepSeek variants) reject explicit temperature or response_format with 400
      if (err instanceof AIProviderError && err.code === 'BAD_REQUEST') {
        const lower = err.message.toLowerCase();
        if (lower.includes('temperature') || lower.includes('response_format')) {
          return await doFetch(false, false);
        }
      }
      throw err;
    }
  }
}

/**
 * Adapter 3: Anthropic Messages API (Claude 5.6 Sonnet, Opus, Haiku)
 * Includes required direct-browser CORS header and Ephemeral Prompt Caching on system instructions!
 */
class AnthropicAdapter implements AIProviderClient {
  readonly providerId: AIProviderId = 'anthropic';
  readonly modelId: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: AIProviderClientConfig) {
    this.modelId = config.modelId;
    this.apiKey = config.apiKey;
    this.baseUrl = normalizeBaseUrl(config.baseUrl || '', PROVIDERS.anthropic.defaultBaseUrl);
  }

  async generate(req: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    if (!this.apiKey) {
      throw new AIProviderError('anthropic', 'AUTH_ERROR', 'API_KEY_INVALID: Missing Anthropic API key.', {
        retryable: false,
      });
    }

    const endpoint = this.baseUrl.endsWith('/messages')
      ? this.baseUrl
      : `${this.baseUrl}/messages`;

    const body: Record<string, unknown> = {
      model: this.modelId,
      max_tokens: req.maxOutputTokens ?? 8192,
      messages: [{ role: 'user', content: req.prompt }],
    };

    if (req.temperature !== undefined) {
      body.temperature = req.temperature;
    }

    if (req.systemInstruction) {
      // Enable Anthropic Ephemeral Prompt Caching for up to 90% savings on repeated literary strategy + glossary!
      body.system = [
        {
          type: 'text',
          text: req.systemInstruction,
          cache_control: { type: 'ephemeral' },
        },
      ];
    }

    const { controller, cleanup, wasTimedOut } = createAbortRace(req.timeoutMs ?? 90_000, req.signal);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        throw classifyHttpError('anthropic', res.status, text);
      }

      const data = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
      };

      const text = (data.content || [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');

      const promptTokens =
        (data.usage?.input_tokens ?? 0) +
        (data.usage?.cache_read_input_tokens ?? 0) +
        (data.usage?.cache_creation_input_tokens ?? 0);
      const candidatesTokens = data.usage?.output_tokens ?? 0;
      const cachedTokens = data.usage?.cache_read_input_tokens ?? 0;

      return {
        text,
        usage: {
          promptTokens,
          candidatesTokens,
          totalTokens: promptTokens + candidatesTokens,
          cachedTokens,
        },
      };
    } catch (err: unknown) {
      if (err instanceof AIProviderError) throw err;
      if (wasTimedOut()) {
        throw new AIProviderError('anthropic', 'TIMEOUT', 'API_TIMEOUT', { retryable: true });
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new AIProviderError('anthropic', 'ABORTED', 'Stopped.', { retryable: false });
      }
      throw new AIProviderError(
        'anthropic',
        'CORS_OR_NETWORK',
        `CORS_BLOCKED: Direct browser request to Anthropic (${endpoint}) failed. Ensure browser access is allowed for your Anthropic organization or set a Custom Base URL / Proxy in Settings.`,
        { retryable: false }
      );
    } finally {
      cleanup();
    }
  }
}

/**
 * Factory creating the right protocol adapter for any of the 6 supported AI providers.
 * Notice: Gemma uses official Google AI Studio Interactions SDK by default,
 * OR automatically switches to OpenAI-compatible HTTP when a Custom Base URL (e.g. Ollama / OpenRouter) is configured.
 */
export function createAIProviderClient(config: AIProviderClientConfig): AIProviderClient {
  const provider = PROVIDERS[config.providerId];
  if (config.providerId === 'gemma' && config.baseUrl?.trim()) {
    return new OpenAICompatibleAdapter(config);
  }
  if (provider.protocol === 'gemini-sdk') {
    return new GoogleInteractionsAdapter(config);
  }
  if (provider.protocol === 'anthropic') {
    return new AnthropicAdapter(config);
  }
  return new OpenAICompatibleAdapter(config);
}

/**
 * Runs a lightweight live connection verification ping against the configured provider and model.
 */
export async function verifyProviderConnection(config: AIProviderClientConfig): Promise<{
  ok: boolean;
  errorCode?: AIErrorCode;
  message?: string;
}> {
  try {
    const client = createAIProviderClient(config);
    const res = await client.generate({
      prompt: 'Reply with OK',
      maxOutputTokens: 16,
      temperature: 0,
      timeoutMs: 20_000,
    });
    return { ok: Boolean(res.text !== undefined) };
  } catch (err: unknown) {
    if (err instanceof AIProviderError) {
      // Rate-limited still proves credentials reached the API validly
      if (err.code === 'QUOTA_EXCEEDED') {
        return { ok: true, errorCode: err.code, message: err.message };
      }
      return { ok: false, errorCode: err.code, message: err.message };
    }
    return { ok: false, errorCode: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) };
  }
}
