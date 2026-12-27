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

function extractGoogleApiErrorDetails(err: unknown): { status?: number; message: string; reason?: string } {
  if (!err || typeof err !== 'object') {
    return { message: String(err) };
  }
  const e = err as {
    statusCode?: number;
    status?: number;
    body?: string;
    message?: string;
    error?: unknown;
  };
  const status = typeof e.statusCode === 'number' ? e.statusCode : typeof e.status === 'number' ? e.status : undefined;

  // @google/genai >= 3.x wraps HTTP errors in Speakeasy APIError with raw JSON in `body`
  // and a useless generic `message` ("400 API error occurred: {\"httpMeta\":...}")
  if (typeof e.body === 'string' && e.body.trim()) {
    try {
      const parsed = JSON.parse(e.body) as unknown;
      const errObj = Array.isArray(parsed)
        ? (parsed[0] as { error?: { message?: string; status?: string; details?: Array<{ reason?: string }> } })?.error
        : (parsed as { error?: { message?: string; status?: string; details?: Array<{ reason?: string }> } })?.error;
      if (errObj?.message) {
        const reason = errObj.details?.find((d) => d?.reason)?.reason || errObj.status;
        return { status, message: errObj.message, reason };
      }
      return { status, message: e.body.slice(0, 300) };
    } catch {
      return { status, message: e.body.slice(0, 300) };
    }
  }

  return { status, message: e.message || String(err) };
}

function cleanApiKey(raw: string): string {
  return raw.trim().replace(/^['"]|['"]$/g, '').trim();
}

function extractHttpErrorMessage(bodyText: string): string {
  if (!bodyText) return '';
  try {
    const parsed = JSON.parse(bodyText) as unknown;
    const obj = Array.isArray(parsed) ? parsed[0] : parsed;
    if (obj && typeof obj === 'object') {
      const o = obj as { error?: { message?: string } | string; message?: string };
      if (typeof o.error === 'string') return o.error;
      if (o.error && typeof o.error === 'object' && typeof o.error.message === 'string') return o.error.message;
      if (typeof o.message === 'string') return o.message;
    }
  } catch {
    // Plain text error body
  }
  return bodyText.slice(0, 300);
}

function classifyHttpError(
  providerId: AIProviderId,
  status: number,
  bodyText: string
): AIProviderError {
  const cleanMsg = extractHttpErrorMessage(bodyText) || `HTTP ${status}`;
  const lower = `${bodyText} ${cleanMsg}`.toLowerCase();

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('authentication')
  ) {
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
      `${PROVIDERS[providerId].name}: ${cleanMsg}`,
      { status, retryable: false }
    );
  }

  if (status === 429 || lower.includes('rate limit') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new AIProviderError(
      providerId,
      'QUOTA_EXCEEDED',
      `API_QUOTA_EXCEEDED (HTTP ${status}): ${cleanMsg}`,
      { status, retryable: true }
    );
  }

  if (status === 404 || lower.includes('model_not_found') || lower.includes('does not exist')) {
    return new AIProviderError(
      providerId,
      'MODEL_NOT_FOUND',
      `${PROVIDERS[providerId].name} model not found (HTTP ${status}): ${cleanMsg}`,
      { status, retryable: false }
    );
  }

  if (status >= 500) {
    return new AIProviderError(
      providerId,
      'SERVER_ERROR',
      `${PROVIDERS[providerId].name} server error (HTTP ${status}): ${cleanMsg}`,
      { status, retryable: true }
    );
  }

  return new AIProviderError(
    providerId,
    'BAD_REQUEST',
    `${PROVIDERS[providerId].name} (HTTP ${status}): ${cleanMsg}`,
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
    this.apiKey = cleanApiKey(config.apiKey);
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
      if (req.maxOutputTokens !== undefined) {
        generationConfig.max_output_tokens = req.maxOutputTokens;
      }

      const inputContent = foldSystemIntoInput && req.systemInstruction
        ? `${req.systemInstruction}\n\n---\n\n${req.prompt}`
        : req.prompt;

      // Safety thresholds default to Off for Gemini 2.5+ and newer models per official docs.
      // Omitting deprecated temperature and redundant safety_settings prevents spurious HTTP 400 errors.
      const params: Parameters<typeof ai.interactions.create>[0] & { stream: false } = {
        model: this.modelId,
        input: inputContent,
        store: false,
        stream: false,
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
      const details = extractGoogleApiErrorDetails(err);
      const lower = `${details.message} ${details.reason || ''}`.toLowerCase();

      // Gemma models on some tiers reject system_instruction or JSON response_format; retry gracefully by folding
      if (
        (this.providerId === 'gemma' || this.modelId.toLowerCase().includes('gemma')) &&
        (details.status === 400 || lower.includes('developer instruction') || lower.includes('response_format') || lower.includes('unsupported')) &&
        !lower.includes('api_key_invalid') &&
        !lower.includes('api key not valid')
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
    const { status, message, reason } = extractGoogleApiErrorDetails(err);
    const lower = `${message} ${reason || ''}`.toLowerCase();

    if (lower.includes('abort') || message === 'Stopped.') {
      return new AIProviderError(this.providerId, 'ABORTED', 'Stopped.', { retryable: false });
    }
    if (status === 429 || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
      return new AIProviderError(this.providerId, 'QUOTA_EXCEEDED', `API_QUOTA_EXCEEDED: ${message}`, {
        status: 429,
        retryable: true,
      });
    }
    if (
      status === 401 ||
      status === 403 ||
      reason === 'API_KEY_INVALID' ||
      lower.includes('api key not valid') ||
      lower.includes('api_key_invalid') ||
      lower.includes('permission_denied')
    ) {
      return new AIProviderError(this.providerId, 'AUTH_ERROR', message, {
        status: status ?? 400,
        retryable: false,
      });
    }
    if (status === 404 || lower.includes('not found') || lower.includes('unsupported model')) {
      return new AIProviderError(this.providerId, 'MODEL_NOT_FOUND', message, {
        status: 404,
        retryable: false,
      });
    }
    if ((status !== undefined && status >= 500) || lower.includes('internal') || lower.includes('unavailable')) {
      return new AIProviderError(this.providerId, 'SERVER_ERROR', message, {
        status: status ?? 500,
        retryable: true,
      });
    }
    if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
      return new AIProviderError(this.providerId, 'CORS_OR_NETWORK', `Network error contacting Google API: ${message}`, {
        retryable: true,
      });
    }
    return new AIProviderError(this.providerId, status === 400 ? 'BAD_REQUEST' : 'UNKNOWN', message, {
      status,
      retryable: false,
    });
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
    this.apiKey = cleanApiKey(config.apiKey);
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
    this.apiKey = cleanApiKey(config.apiKey);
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
 * Runs a fast, accurate, zero-waste connection verification against the configured provider.
 * - For Google Gemini / Gemma (AI Studio): calls lightweight GET /v1beta/models (0 tokens, works for both Free & Paid keys,
 *   returns exact JSON error message instead of opaque SDK httpMeta wrapper).
 * - For OpenAI-compatible endpoints: probes GET /models first (0 tokens), falling back to a minimal chat ping if unsupported.
 * - For Anthropic: sends a minimal /v1/messages ping with direct-browser CORS header.
 */
export async function verifyProviderConnection(config: AIProviderClientConfig): Promise<{
  ok: boolean;
  errorCode?: AIErrorCode;
  message?: string;
}> {
  const cleanedKey = cleanApiKey(config.apiKey);
  const cleanedBase = (config.baseUrl || '').trim().replace(/\/+$/, '');
  const isGoogleNative =
    (config.providerId === 'google' || (config.providerId === 'gemma' && !cleanedBase));

  // 1. Google AI Studio (Gemini & Gemma): zero-token key validation via GET /v1beta/models
  if (isGoogleNative) {
    if (!cleanedKey || cleanedKey === 'AI_BROWSER_PLACEHOLDER_KEY') {
      return { ok: false, errorCode: 'AUTH_ERROR', message: 'Missing Google API key.' };
    }
    const { controller, cleanup, wasTimedOut } = createAbortRace(15_000);
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=20', {
        method: 'GET',
        headers: { 'x-goog-api-key': cleanedKey },
        signal: controller.signal,
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => res.statusText);
        const classified = classifyHttpError(config.providerId, res.status, bodyText);
        if (classified.code === 'QUOTA_EXCEEDED') {
          return { ok: true, errorCode: classified.code, message: classified.message };
        }
        return { ok: false, errorCode: classified.code, message: classified.message };
      }
      return { ok: true };
    } catch (err: unknown) {
      if (wasTimedOut()) {
        return { ok: false, errorCode: 'TIMEOUT', message: 'Google API verification timed out.' };
      }
      return {
        ok: false,
        errorCode: 'CORS_OR_NETWORK',
        message: `Network error contacting Google API: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      cleanup();
    }
  }

  // 2. OpenAI-compatible providers (OpenAI, DeepSeek, Qwen, custom/local Gemma): zero-token GET /models probe
  const isOpenAICompat =
    config.providerId === 'openai' ||
    config.providerId === 'deepseek' ||
    config.providerId === 'qwen' ||
    (config.providerId === 'gemma' && Boolean(cleanedBase));

  if (isOpenAICompat) {
    const base = cleanedBase || PROVIDERS[config.providerId].defaultBaseUrl;
    if (!cleanedKey && !isLocalhostUrl(base)) {
      return {
        ok: false,
        errorCode: 'AUTH_ERROR',
        message: `Missing ${PROVIDERS[config.providerId].name} API key.`,
      };
    }
    const modelsUrl = base.replace(/\/chat\/completions$/, '') + '/models';
    const headers: Record<string, string> = {};
    if (cleanedKey) headers.Authorization = `Bearer ${cleanedKey}`;

    const { controller, cleanup, wasTimedOut } = createAbortRace(15_000);
    try {
      const res = await fetch(modelsUrl, { method: 'GET', headers, signal: controller.signal });
      if (res.ok) {
        return { ok: true };
      }
      if (res.status !== 404 && res.status !== 405) {
        const bodyText = await res.text().catch(() => res.statusText);
        const classified = classifyHttpError(config.providerId, res.status, bodyText);
        if (classified.code === 'QUOTA_EXCEEDED') {
          return { ok: true, errorCode: classified.code, message: classified.message };
        }
        return { ok: false, errorCode: classified.code, message: classified.message };
      }
    } catch (err: unknown) {
      if (wasTimedOut()) {
        return { ok: false, errorCode: 'TIMEOUT', message: `${PROVIDERS[config.providerId].name} verification timed out.` };
      }
      return {
        ok: false,
        errorCode: 'CORS_OR_NETWORK',
        message: `CORS_BLOCKED: Direct browser request to ${PROVIDERS[config.providerId].name} failed. Configure a CORS-enabled Custom Base URL / Proxy in Settings.`,
      };
    } finally {
      cleanup();
    }
  }

  // 3. Fallback / Anthropic minimal generation ping
  try {
    const client = createAIProviderClient({ ...config, apiKey: cleanedKey, baseUrl: cleanedBase });
    const res = await client.generate({
      prompt: 'OK',
      maxOutputTokens: 8,
      timeoutMs: 20_000,
    });
    return { ok: Boolean(res.text !== undefined) };
  } catch (err: unknown) {
    if (err instanceof AIProviderError) {
      if (err.code === 'QUOTA_EXCEEDED') {
        return { ok: true, errorCode: err.code, message: err.message };
      }
      return { ok: false, errorCode: err.code, message: err.message };
    }
    return { ok: false, errorCode: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) };
  }
}
