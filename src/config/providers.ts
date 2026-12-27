import { AIModelConfig, AIProviderId, ProviderConfigsMap, ProviderMeta, ProviderUserConfig } from '../types/ai';

export const STORAGE_KEY_PROVIDER_CONFIGS = 'lit-trans-provider-configs-v2';
export const STORAGE_KEY_ACTIVE_PROVIDER = 'lit-trans-active-provider-v2';
// Legacy keys preserved for seamless migration
export const STORAGE_KEY_API = 'lit-trans-api-key';
export const STORAGE_KEY_TIER = 'lit-trans-api-tier';

export const PROVIDERS: Record<AIProviderId, ProviderMeta> = {
  google: {
    id: 'google',
    name: 'Google Gemini',
    shortName: 'Gemini',
    tagline: 'Gemini Helium & Gemini 4',
    apiKeyUrl: 'https://aistudio.google.com/app/apikey',
    apiKeyPlaceholder: 'AIzaSy...',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    supportsFreeTier: true,
    supportsCustomBaseUrl: false,
    corsNoteKey: 'corsNoteGoogle',
    accentClass: 'indigo',
    protocol: 'gemini-sdk',
    defaultModelId: 'gemini-helium',
  },
  gemma: {
    id: 'gemma',
    name: 'Google Gemma',
    shortName: 'Gemma',
    tagline: 'Gemma 4 (AI Studio / Local)',
    apiKeyUrl: 'https://aistudio.google.com/app/apikey',
    apiKeyPlaceholder: 'AIzaSy... (or local/OpenRouter key)',
    defaultBaseUrl: '',
    supportsFreeTier: true,
    supportsCustomBaseUrl: true,
    corsNoteKey: 'corsNoteGemma',
    accentClass: 'teal',
    protocol: 'gemini-sdk',
    defaultModelId: 'gemma-4-31b-it',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    shortName: 'ChatGPT',
    tagline: 'GPT-6 Series',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    apiKeyPlaceholder: 'sk-...',
    defaultBaseUrl: 'https://api.openai.com/v1',
    supportsFreeTier: false,
    supportsCustomBaseUrl: true,
    corsNoteKey: 'corsNoteOpenAI',
    accentClass: 'emerald',
    protocol: 'openai-compat',
    defaultModelId: 'gpt-6-luna',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    tagline: 'Claude 5.6 Sonnet, Opus & Haiku',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    apiKeyPlaceholder: 'sk-ant-...',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    supportsFreeTier: false,
    supportsCustomBaseUrl: true,
    corsNoteKey: 'corsNoteAnthropic',
    accentClass: 'amber',
    protocol: 'anthropic',
    defaultModelId: 'claude-haiku-5-5',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    tagline: 'DeepSeek Flash & V4 Pro',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    apiKeyPlaceholder: 'sk-...',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    supportsFreeTier: false,
    supportsCustomBaseUrl: true,
    corsNoteKey: 'corsNoteOpenAICompat',
    accentClass: 'sky',
    protocol: 'openai-compat',
    defaultModelId: 'deepseek-flash',
  },
  qwen: {
    id: 'qwen',
    name: 'Qwen (Alibaba Cloud)',
    shortName: 'Qwen',
    tagline: 'Qwen 3.8 Flash, 3.5 Plus & 3.7 Max',
    apiKeyUrl: 'https://modelstudio.console.alibabacloud.com/',
    apiKeyPlaceholder: 'sk-...',
    defaultBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    supportsFreeTier: false,
    supportsCustomBaseUrl: true,
    corsNoteKey: 'corsNoteQwen',
    accentClass: 'violet',
    protocol: 'openai-compat',
    defaultModelId: 'qwen3.5-plus',
  },
};

export const PROVIDER_LIST: ProviderMeta[] = [
  PROVIDERS.google,
  PROVIDERS.openai,
  PROVIDERS.anthropic,
  PROVIDERS.deepseek,
  PROVIDERS.qwen,
  PROVIDERS.gemma,
];

export const AI_MODELS: AIModelConfig[] = [
  // --- Google Gemini (Current generation, non-deprecated) ---
  {
    id: 'gemini-helium',
    providerId: 'google',
    name: 'Gemini Helium',
    descriptionKey: 'modelDescGeminiHelium',
    fallbackDesc: 'Fast, token-efficient default for fluent literary translation',
    inputPricePerM: 0.30,
    outputPricePerM: 2.50,
    rpmPaid: 300,
    tpmPaid: 4_000_000,
    rpmFree: 15,
    tpmFree: 1_000_000,
    freeTierAvailable: true,
    recommended: true,
    recommendedFree: true,
    contextWindow: 1_048_576,
    supportsStructuredJson: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    providerId: 'google',
    name: 'Gemini 3.5 Flash-Lite',
    descriptionKey: 'modelDescGemini35Lite',
    fallbackDesc: 'High-volume, fast & budget-friendly translation model',
    inputPricePerM: 0.30,
    outputPricePerM: 2.50,
    rpmPaid: 360,
    tpmPaid: 4_000_000,
    rpmFree: 15,
    tpmFree: 1_000_000,
    freeTierAvailable: true,
    contextWindow: 1_048_576,
    supportsStructuredJson: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    providerId: 'google',
    name: 'Gemini 3.1 Flash-Lite',
    descriptionKey: 'modelDescGemini31Lite',
    fallbackDesc: 'Lowest-cost Gemini model (scheduled shutdown: May 7, 2027)',
    inputPricePerM: 0.25,
    outputPricePerM: 1.50,
    rpmPaid: 360,
    tpmPaid: 4_000_000,
    rpmFree: 15,
    tpmFree: 1_000_000,
    freeTierAvailable: true,
    contextWindow: 1_048_576,
    supportsStructuredJson: true,
  },
  {
    id: 'gemini-4-neon',
    providerId: 'google',
    name: 'Gemini 4 Neon',
    descriptionKey: 'modelDescGemini4Neon',
    fallbackDesc: 'Frontier literary intelligence with fast completion',
    inputPricePerM: 3.00,
    outputPricePerM: 15.00,
    rpmPaid: 120,
    tpmPaid: 2_000_000,
    freeTierAvailable: false,
    contextWindow: 1_048_576,
    supportsStructuredJson: true,
  },
  {
    id: 'gemini-4-carbon',
    providerId: 'google',
    name: 'Gemini 4 Carbon',
    descriptionKey: 'modelDescGemini4Carbon',
    fallbackDesc: 'Deepest reasoning for classical, poetic & complex literature',
    inputPricePerM: 4.00,
    outputPricePerM: 20.00,
    rpmPaid: 60,
    tpmPaid: 2_000_000,
    freeTierAvailable: false,
    contextWindow: 1_048_576,
    supportsStructuredJson: true,
  },

  // --- Google Gemma (Open Weights via Google AI Studio or OpenAI-compatible local/gateway) ---
  {
    id: 'gemma-4-31b-it',
    providerId: 'gemma',
    name: 'Gemma 4 31B',
    descriptionKey: 'modelDescGemma431b',
    fallbackDesc: 'Dense 31B open-weights model with rich multilingual prose',
    inputPricePerM: 0.15,
    outputPricePerM: 0.45,
    rpmPaid: 120,
    tpmPaid: 2_000_000,
    rpmFree: 15,
    tpmFree: 500_000,
    freeTierAvailable: true,
    recommended: true,
    recommendedFree: true,
    contextWindow: 128_000,
    supportsStructuredJson: true,
  },
  {
    id: 'gemma-4-26b-a4b-it',
    providerId: 'gemma',
    name: 'Gemma 4 26B MoE',
    descriptionKey: 'modelDescGemma426b',
    fallbackDesc: 'Fast 26B MoE (4B active) open model for rapid book translation',
    inputPricePerM: 0.08,
    outputPricePerM: 0.25,
    rpmPaid: 180,
    tpmPaid: 2_000_000,
    rpmFree: 15,
    tpmFree: 500_000,
    freeTierAvailable: true,
    contextWindow: 128_000,
    supportsStructuredJson: true,
  },

  // --- OpenAI (ChatGPT) ---
  {
    id: 'gpt-6-luna',
    providerId: 'openai',
    name: 'GPT-6 Luna',
    descriptionKey: 'modelDescGpt6Luna',
    fallbackDesc: 'Ultra-economical high-volume GPT-6 model',
    inputPricePerM: 0.10,
    outputPricePerM: 0.40,
    rpmPaid: 300,
    tpmPaid: 2_000_000,
    freeTierAvailable: false,
    recommended: true,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },
  {
    id: 'gpt-6.2-sol',
    providerId: 'openai',
    name: 'GPT-6.2 Sol',
    descriptionKey: 'modelDescGpt62Sol',
    fallbackDesc: 'Balanced literary nuance, idiom accuracy & speed',
    inputPricePerM: 2.00,
    outputPricePerM: 8.00,
    rpmPaid: 150,
    tpmPaid: 1_000_000,
    freeTierAvailable: false,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },
  {
    id: 'gpt-6.3-astra',
    providerId: 'openai',
    name: 'GPT-6.3 Astra',
    descriptionKey: 'modelDescGpt63Astra',
    fallbackDesc: 'OpenAI flagship for demanding literary & academic works',
    inputPricePerM: 8.00,
    outputPricePerM: 40.00,
    rpmPaid: 60,
    tpmPaid: 500_000,
    freeTierAvailable: false,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },

  // --- Anthropic Claude ---
  {
    id: 'claude-haiku-5-5',
    providerId: 'anthropic',
    name: 'Claude Haiku 5.5',
    descriptionKey: 'modelDescClaudeHaiku',
    fallbackDesc: 'Lightning-fast & ultra-affordable Claude translation model',
    inputPricePerM: 0.10,
    outputPricePerM: 0.50,
    rpmPaid: 240,
    tpmPaid: 2_000_000,
    freeTierAvailable: false,
    recommended: true,
    contextWindow: 200_000,
    supportsStructuredJson: false,
  },
  {
    id: 'claude-sonnet-5-6',
    providerId: 'anthropic',
    name: 'Claude Sonnet 5.6',
    descriptionKey: 'modelDescClaudeSonnet',
    fallbackDesc: 'Renowned for natural, expressive literary prose & prompt caching',
    inputPricePerM: 2.00,
    outputPricePerM: 10.00,
    rpmPaid: 120,
    tpmPaid: 1_000_000,
    freeTierAvailable: false,
    contextWindow: 200_000,
    supportsStructuredJson: false,
  },
  {
    id: 'claude-opus-5-6',
    providerId: 'anthropic',
    name: 'Claude Opus 5.6',
    descriptionKey: 'modelDescClaudeOpus',
    fallbackDesc: 'Top-tier literary artistry for masterpieces & nuanced fiction',
    inputPricePerM: 4.00,
    outputPricePerM: 20.00,
    rpmPaid: 60,
    tpmPaid: 500_000,
    freeTierAvailable: false,
    contextWindow: 200_000,
    supportsStructuredJson: false,
  },

  // --- DeepSeek ---
  {
    id: 'deepseek-flash',
    providerId: 'deepseek',
    name: 'DeepSeek Flash',
    descriptionKey: 'modelDescDeepSeekFlash',
    fallbackDesc: 'Ultra-low-cost, fast multilingual literary translation',
    inputPricePerM: 0.14,
    outputPricePerM: 0.28,
    rpmPaid: 240,
    tpmPaid: 2_000_000,
    freeTierAvailable: false,
    recommended: true,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },
  {
    id: 'deepseek-v4-pro',
    providerId: 'deepseek',
    name: 'DeepSeek V4 Pro',
    descriptionKey: 'modelDescDeepSeekPro',
    fallbackDesc: 'High-nuance literary & long-context reasoning model',
    inputPricePerM: 0.55,
    outputPricePerM: 2.19,
    rpmPaid: 120,
    tpmPaid: 1_000_000,
    freeTierAvailable: false,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },

  // --- Qwen (Alibaba Cloud Model Studio / DashScope) ---
  {
    id: 'qwen3.5-plus',
    providerId: 'qwen',
    name: 'Qwen 3.5 Plus',
    descriptionKey: 'modelDescQwenPlus',
    fallbackDesc: 'Balanced multilingual quality & cost across Asian and European languages',
    inputPricePerM: 0.40,
    outputPricePerM: 1.20,
    rpmPaid: 200,
    tpmPaid: 2_000_000,
    freeTierAvailable: false,
    recommended: true,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },
  {
    id: 'qwen3.8-flash',
    providerId: 'qwen',
    name: 'Qwen 3.8 Flash',
    descriptionKey: 'modelDescQwenFlash',
    fallbackDesc: 'Ultra-fast & economical Qwen translation tier',
    inputPricePerM: 0.10,
    outputPricePerM: 0.40,
    rpmPaid: 300,
    tpmPaid: 3_000_000,
    freeTierAvailable: false,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },
  {
    id: 'qwen3.7-max',
    providerId: 'qwen',
    name: 'Qwen 3.7 Max',
    descriptionKey: 'modelDescQwenMax',
    fallbackDesc: 'Flagship Qwen model for literary fidelity & complex texts',
    inputPricePerM: 1.50,
    outputPricePerM: 4.50,
    rpmPaid: 100,
    tpmPaid: 1_000_000,
    freeTierAvailable: false,
    contextWindow: 1_000_000,
    supportsStructuredJson: true,
  },
];

// Legacy deprecated/sunsetting model IDs mapped smoothly to active current equivalents
const LEGACY_MODEL_REDIRECTS: Record<string, { providerId: AIProviderId; modelId: string }> = {
  'gemini-2.5-flash': { providerId: 'google', modelId: 'gemini-helium' },
  'gemini-2.5-flash-lite': { providerId: 'google', modelId: 'gemini-3.5-flash-lite' },
  'gemini-2.5-pro': { providerId: 'google', modelId: 'gemini-4-neon' },
  'gemini-3.1-flash-lite-preview': { providerId: 'google', modelId: 'gemini-3.5-flash-lite' },
  'gemini-3-flash-preview': { providerId: 'google', modelId: 'gemini-helium' },
  'gemini-3.1-pro-preview': { providerId: 'google', modelId: 'gemini-4-carbon' },
  'gpt-5-mini': { providerId: 'openai', modelId: 'gpt-6-luna' },
  'gpt-4o-mini': { providerId: 'openai', modelId: 'gpt-6-luna' },
};

export function getModelsForProvider(providerId: AIProviderId): AIModelConfig[] {
  return AI_MODELS.filter((m) => m.providerId === providerId);
}

export function findModelConfig(modelId: string | undefined, providerId?: AIProviderId): AIModelConfig | undefined {
  if (!modelId) return undefined;
  const exact = AI_MODELS.find((m) => m.id === modelId && (!providerId || m.providerId === providerId));
  if (exact) return exact;
  const redirect = LEGACY_MODEL_REDIRECTS[modelId];
  if (redirect) {
    return AI_MODELS.find((m) => m.id === redirect.modelId);
  }
  return undefined;
}

export function resolveEffectiveModelId(providerId: AIProviderId, modelId?: string, customModelId?: string): string {
  const trimmedCustom = customModelId?.trim();
  if (trimmedCustom) return trimmedCustom;
  if (modelId && LEGACY_MODEL_REDIRECTS[modelId]) {
    const redirect = LEGACY_MODEL_REDIRECTS[modelId];
    if (redirect.providerId === providerId) return redirect.modelId;
  }
  const models = getModelsForProvider(providerId);
  if (modelId && models.some((m) => m.id === modelId)) {
    return modelId;
  }
  return PROVIDERS[providerId].defaultModelId;
}

/**
 * Returns the most sensible, cost-effective, high-quality paid model for a given provider.
 * Automatically selected when a paid API key is verified or Paid Tier is enabled.
 */
export function getRecommendedPaidModelId(providerId: AIProviderId): string {
  const models = getModelsForProvider(providerId);
  const recommended = models.find((m) => m.recommended);
  return recommended?.id || PROVIDERS[providerId].defaultModelId;
}

/**
 * Determines whether a model should be locked in the UI.
 * - Free models (freeTierAvailable === true) are ALWAYS unlocked.
 * - Paid models remain LOCKED until the provider's API key has been verified (isKeyVerified === true)
 *   AND (for dual-tier providers like Google/Gemma) Paid Tier is enabled.
 */
export function isModelLocked(
  model: AIModelConfig,
  config: ProviderUserConfig
): boolean {
  if (model.freeTierAvailable) return false;
  if (!config.isKeyVerified) return true;
  const providerMeta = PROVIDERS[model.providerId];
  if (providerMeta.supportsFreeTier && !config.isPaidTier) return true;
  return false;
}

export function createDefaultProviderConfigs(): ProviderConfigsMap {
  const configs = {} as ProviderConfigsMap;
  for (const p of PROVIDER_LIST) {
    configs[p.id] = {
      apiKey: '',
      modelId: p.defaultModelId,
      customModelId: '',
      baseUrl: '',
      isPaidTier: !p.supportsFreeTier,
      isKeyVerified: false,
    };
  }
  return configs;
}

export function loadProviderConfigs(): ProviderConfigsMap {
  const defaults = createDefaultProviderConfigs();
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROVIDER_CONFIGS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<AIProviderId, Partial<ProviderUserConfig>>>;
      for (const p of PROVIDER_LIST) {
        if (parsed[p.id]) {
          const item = parsed[p.id]!;
          const isKeyVerified = Boolean(item.isKeyVerified && (item.apiKey?.trim() || item.baseUrl?.trim()));
          defaults[p.id] = {
            apiKey: item.apiKey || '',
            modelId: resolveEffectiveModelId(p.id, item.modelId),
            customModelId: item.customModelId || '',
            baseUrl: item.baseUrl || '',
            isPaidTier: p.supportsFreeTier ? Boolean(item.isPaidTier && isKeyVerified) : true,
            isKeyVerified,
          };
        }
      }
    }

    // One-time migration from legacy Google-only keys (requires fresh verification to unlock paid models)
    const legacyKey = localStorage.getItem(STORAGE_KEY_API);
    if (legacyKey && !defaults.google.apiKey) {
      defaults.google.apiKey = legacyKey;
      defaults.google.isPaidTier = false;
      defaults.google.isKeyVerified = false;
    }
  } catch {
    // Ignore storage parse failures
  }
  return defaults;
}

export function saveProviderConfigs(configs: ProviderConfigsMap): void {
  try {
    localStorage.setItem(STORAGE_KEY_PROVIDER_CONFIGS, JSON.stringify(configs));
    // Keep legacy key synced for backwards compatibility
    if (configs.google.apiKey) {
      localStorage.setItem(STORAGE_KEY_API, configs.google.apiKey);
      localStorage.setItem(STORAGE_KEY_TIER, configs.google.isPaidTier ? 'paid' : 'free');
    } else {
      localStorage.removeItem(STORAGE_KEY_API);
    }
  } catch {
    // Ignore quota errors
  }
}

export function getProviderApiKey(providerId: AIProviderId, configs?: ProviderConfigsMap): string {
  const map = configs || loadProviderConfigs();
  const direct = map[providerId]?.apiKey?.trim();
  if (direct) return direct;

  // Gemma via Google AI Studio seamlessly falls back to saved Google API key when no custom Base URL is set
  if (providerId === 'gemma' && !map.gemma?.baseUrl?.trim()) {
    const googleKey = map.google?.apiKey?.trim();
    if (googleKey) return googleKey;
  }

  if (providerId === 'google' || providerId === 'gemma') {
    if (typeof window !== 'undefined' && window.manualApiKey) {
      return window.manualApiKey;
    }
    const viteKey = import.meta.env?.VITE_API_KEY as string | undefined;
    if (viteKey) return viteKey;
  }

  return '';
}
