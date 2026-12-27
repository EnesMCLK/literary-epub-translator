export * from './types/ai';
export {
  AI_MODELS,
  PROVIDERS,
  PROVIDER_LIST,
  STORAGE_KEY_API,
  STORAGE_KEY_TIER,
  STORAGE_KEY_PROVIDER_CONFIGS,
  STORAGE_KEY_ACTIVE_PROVIDER,
  getModelsForProvider,
  findModelConfig,
  resolveEffectiveModelId,
  getRecommendedPaidModelId,
  isModelLocked,
  loadProviderConfigs,
  saveProviderConfigs,
  getProviderApiKey,
} from './config/providers';

// --- Constants ---

export const AVAILABLE_TAGS = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'blockquote', 'div', 'span', 'em', 'strong',
  'td', 'th', 'caption', 'figcaption', 'aside', 'section', 'article', 'dt', 'dd',
];

export const DEFAULT_TAGS = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'blockquote', 'div', 'td', 'th', 'caption', 'figcaption', 'aside', 'dt', 'dd',
];

export const LANGUAGES_DATA = [
  { code: 'tr', label: 'Türkçe', flag: '🇹🇷' },
  { code: 'en', label: 'English', flag: '🇺🇸' },
  { code: 'fr', label: 'Français', flag: '🇫🇷' },
  { code: 'de', label: 'Deutsch', flag: '🇩🇪' },
  { code: 'es', label: 'Español', flag: '🇪🇸' },
  { code: 'it', label: 'Italiano', flag: '🇮🇹' },
  { code: 'ru', label: 'Русский', flag: '🇷🇺' },
  { code: 'zh', label: '中文', flag: '🇨🇳' },
  { code: 'ja', label: '日本語', flag: '🇯🇵' },
  { code: 'ko', label: '한국어', flag: '🇰🇷' },
  { code: 'ar', label: 'العربية', flag: '🇸🇦' },
  { code: 'pt', label: 'Português', flag: '🇵🇹' },
  { code: 'nl', label: 'Nederlands', flag: '🇳🇱' },
  { code: 'pl', label: 'Polski', flag: '🇵🇱' },
  { code: 'hi', label: 'हिन्दी', flag: '🇮🇳' },
  { code: 'vi', label: 'Tiếng Việt', flag: '🇻🇳' },
] as const;

export const LANG_CODE_TO_LABEL: Record<string, string> = {
  tr: 'Turkish',
  en: 'English',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  ru: 'Russian',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  ar: 'Arabic',
  pt: 'Portuguese',
  nl: 'Dutch',
  pl: 'Polish',
  hi: 'Hindi',
  vi: 'Vietnamese',
};

export const LANG_LABEL_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(LANG_CODE_TO_LABEL).map(([code, label]) => [label.toLowerCase(), code])
);

// --- Global Interface Extension ---
declare global {
  interface Window {
    manualApiKey?: string | null;
    aistudio?: {
      openSelectKey: () => Promise<void>;
      hasSelectedApiKey: () => Promise<boolean>;
    };
  }
}
