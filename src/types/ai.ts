export type UILanguage =
  | 'tr' | 'en' | 'fr' | 'de' | 'es' | 'it' | 'ru' | 'zh'
  | 'ja' | 'ko' | 'ar' | 'pt' | 'nl' | 'pl' | 'hi' | 'vi';

export type AIProviderId =
  | 'google'
  | 'gemma'
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'qwen';

export type AIProtocol = 'gemini-sdk' | 'openai-compat' | 'anthropic';

export interface AIModelConfig {
  id: string;
  providerId: AIProviderId;
  name: string;
  descriptionKey: string;
  fallbackDesc: string;
  inputPricePerM: number;
  outputPricePerM: number;
  rpmPaid: number;
  tpmPaid: number;
  rpmFree?: number;
  tpmFree?: number;
  freeTierAvailable: boolean;
  recommended?: boolean;
  recommendedFree?: boolean;
  contextWindow: number;
  supportsStructuredJson?: boolean;
}

export interface ProviderMeta {
  id: AIProviderId;
  name: string;
  shortName: string;
  tagline: string;
  apiKeyUrl: string;
  apiKeyPlaceholder: string;
  defaultBaseUrl: string;
  supportsFreeTier: boolean;
  supportsCustomBaseUrl: boolean;
  corsNoteKey: string;
  accentClass: string;
  protocol: AIProtocol;
  defaultModelId: string;
}

export interface ProviderUserConfig {
  apiKey: string;
  modelId: string;
  customModelId?: string;
  baseUrl?: string;
  isPaidTier: boolean;
  isKeyVerified?: boolean;
}

export type ProviderConfigsMap = Record<AIProviderId, ProviderUserConfig>;

export interface GlossaryEntry {
  source: string;
  target: string;
  type: 'character' | 'place' | 'term';
  note?: string;
}

export interface BookStrategy {
  genre_en: string;
  tone_en: string;
  author_style_en: string;
  strategy_en: string;
  genre_translated: string;
  tone_translated: string;
  author_style_translated: string;
  strategy_translated: string;
  literary_fidelity_note: string;
  register_note?: string;
  detected_creativity_level: number;
  glossary: GlossaryEntry[];
  isFallback?: boolean;
}

export interface ChapterInfo {
  index: number;
  path: string;
  title: string;
  wordCount: number;
  segmentCount: number;
  sentenceCount: number;
}

export interface BookStats {
  totalChars: number;
  totalWords: number;
  totalSentences: number;
  estimatedTokens: number;
  estimatedSegments: number;
  estimatedChunks: number; // Smart Batches (actual API calls)
  estimatedDurationFree: number;
  estimatedDurationFreeMax?: number;
  estimatedDurationPro: number;
  fileSentenceCounts?: number[];
  chapters?: ChapterInfo[];
  estimatedCost?: number;
}

export interface TranslationSettings {
  providerId: AIProviderId;
  modelId: string;
  customModelId?: string;
  baseUrl?: string;
  temperature: number;
  targetTags: string[];
  sourceLanguage: string;
  targetLanguage: string;
  uiLang: UILanguage;
  hasPaidKey?: boolean;
  isPaidTier?: boolean;
  bilingualMode?: boolean;
  smartBatchMaxChars?: number;
  selectedChapterPaths?: string[];
}

export interface ResumeInfo {
  sessionId?: string;
  filename: string;
  zipPathIndex: number;
  nodeIndex: number;
  translatedNodes: Record<string, string[]>;
  settings: TranslationSettings;
  totalProcessedSentences?: number;
  isErrorStop?: boolean;
}

export interface LogEntry {
  timestamp: string;
  text: string;
  type?: 'info' | 'success' | 'warning' | 'error' | 'live';
}

export interface HistoryItem {
  id: string;
  timestamp: string;
  filename: string;
  sourceLang: string;
  targetLang: string;
  providerId?: AIProviderId;
  modelId: string;
  wordCount?: number;
  status: 'completed' | 'partial' | 'failed';
  settingsSnapshot: TranslationSettings;
  strategySnapshot?: BookStrategy;
  statsSnapshot?: BookStats;
  errorMessage?: string;
  hasSavedFile?: boolean;
  hasResultFile?: boolean;
}

export interface UsageStats {
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  cachedTokens?: number;
}

export interface LLMGenerateRequest {
  systemInstruction?: string;
  prompt: string;
  temperature?: number;
  jsonMode?: boolean;
  jsonSchema?: Record<string, unknown>;
  maxOutputTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LLMGenerateResponse {
  text: string;
  usage: UsageStats;
}
