import { useState, useRef, useEffect, useId } from 'react';
import {
  Upload, Play, AlertCircle, Loader2, Clock,
  Sparkles, Shield, ChevronDown, RefreshCw, Settings as SettingsIcon,
  BarChart3, Activity, StepForward, BrainCircuit, Check, X, Timer, FileUp
} from 'lucide-react';
import { processEpub, analyzeEpubOnly, calculateEpubStats, TranslationProgress } from './services/epubService';
import { fileStorage } from './services/storageService';
import { AIProviderError, verifyProviderConnection } from './services/aiProvider';
import { ProgressBar } from './components/ProgressBar';
import { LogViewer } from './components/LogViewer';
import { Navigation } from './components/Navigation';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import { DownloadActions } from './components/DownloadActions';
import { StatsModal } from './components/StatsModal';
import { OnboardingTour } from './components/OnboardingTour';
import { calculateDynamicStats } from './utils/statsCalculator';
import {
  AIProviderId,
  BookStats,
  DEFAULT_TAGS,
  findModelConfig,
  getProviderApiKey,
  getRecommendedPaidModelId,
  GlossaryEntry,
  HistoryItem,
  isModelLocked,
  LANG_CODE_TO_LABEL,
  LANGUAGES_DATA,
  loadProviderConfigs,
  ProviderConfigsMap,
  PROVIDERS,
  ProviderUserConfig,
  resolveEffectiveModelId,
  ResumeInfo,
  saveProviderConfigs,
  STORAGE_KEY_ACTIVE_PROVIDER,
  TranslationSettings,
  UILanguage,
} from './design';
import { STRINGS_UI } from './lang/ui';
import { STRINGS_LOGS } from './lang/logs';

const STORAGE_KEY_HISTORY = 'lit-trans-history';
const STORAGE_KEY_RESUME = 'lit-trans-resume-v2';
const STORAGE_KEY_TOUR = 'lit-trans-tour-seen';
const STORAGE_KEY_THEME = 'lit-trans-theme';

function formatDurationSeconds(seconds?: number): string {
  if (seconds === undefined || seconds < 0) return '--';
  if (seconds === 0) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

const COUNTRY_TO_LANG: Record<string, UILanguage> = {
  TR: 'tr', US: 'en', GB: 'en', AU: 'en', CA: 'en',
  FR: 'fr', DE: 'de', AT: 'de', CH: 'de',
  ES: 'es', MX: 'es', AR: 'es',
  IT: 'it', RU: 'ru', CN: 'zh', TW: 'zh',
  JP: 'ja', KR: 'ko', SA: 'ar', AE: 'ar', EG: 'ar',
  PT: 'pt', BR: 'pt', NL: 'nl', PL: 'pl',
  IN: 'hi', VN: 'vi',
};

export default function App() {
  const [uiLang, setUiLang] = useState<UILanguage>('en');

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    const savedTheme = localStorage.getItem(STORAGE_KEY_THEME);
    if (savedTheme) return savedTheme === 'dark';
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  });

  const [isLangModalOpen, setIsLangModalOpen] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);

  // Multi-Provider Configuration State
  const [activeProviderId, setActiveProviderId] = useState<AIProviderId>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_ACTIVE_PROVIDER) as AIProviderId | null;
    return saved && PROVIDERS[saved] ? saved : 'google';
  });
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigsMap>(() => loadProviderConfigs());
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const [isLeftDrawerOpen, setIsLeftDrawerOpen] = useState(false);
  const [isRightDrawerOpen, setIsRightDrawerOpen] = useState(false);
  const [resumeData, setResumeData] = useState<ResumeInfo | null>(null);
  const [isLegalExpanded, setIsLegalExpanded] = useState(false);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [expectedFilename, setExpectedFilename] = useState<string | null>(null);
  const [isRestoringFile, setIsRestoringFile] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [bookStats, setBookStats] = useState<BookStats | null>(null);
  const [isStatsModalOpen, setIsStatsModalOpen] = useState(false);

  const t = STRINGS_UI[uiLang] || STRINGS_UI.en;

  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);

  const activeConfig = providerConfigs[activeProviderId];
  const activeProviderMeta = PROVIDERS[activeProviderId];
  const activeEffectiveKey = getProviderApiKey(activeProviderId, providerConfigs);
  const isLocalEndpoint = Boolean(
    activeConfig.baseUrl && /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(activeConfig.baseUrl.trim())
  );
  const hasActiveKey = Boolean(activeEffectiveKey || isLocalEndpoint);
  const activeIsKeyVerified = Boolean(activeConfig.isKeyVerified);
  const activeIsPaidTier = activeProviderMeta.supportsFreeTier
    ? Boolean(activeConfig.isPaidTier && activeIsKeyVerified)
    : activeIsKeyVerified;
  const activeEffectiveModelId = resolveEffectiveModelId(
    activeProviderId,
    activeConfig.modelId,
    activeConfig.customModelId
  );

  const [settings, setSettings] = useState<TranslationSettings>({
    providerId: activeProviderId,
    modelId: activeConfig.modelId,
    customModelId: activeConfig.customModelId,
    baseUrl: activeConfig.baseUrl,
    temperature: 0.3,
    targetTags: DEFAULT_TAGS,
    sourceLanguage: 'Automatic',
    targetLanguage: LANG_CODE_TO_LABEL.en,
    uiLang: 'en',
    hasPaidKey: hasActiveKey,
    isPaidTier: activeIsPaidTier,
    bilingualMode: false,
    smartBatchMaxChars: 3800,
    selectedChapterPaths: [],
  });

  const [progress, setProgress] = useState<TranslationProgress>({
    currentFile: 0,
    totalFiles: 0,
    currentPercent: 0,
    status: 'idle',
    logs: [],
    wordsPerSecond: 0,
    tokensPerSecond: 0,
    totalProcessedWords: 0,
  });

  const progressRef = useRef<TranslationProgress | null>(null);
  const lastSaveTimeRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const langDialogRef = useRef<HTMLDialogElement>(null);
  const langHeadingId = useId();

  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; message: string; openSettings?: boolean } | null>(null);

  // Sync active provider settings into unified TranslationSettings
  useEffect(() => {
    setSettings((prev) => ({
      ...prev,
      providerId: activeProviderId,
      modelId: activeConfig.modelId,
      customModelId: activeConfig.customModelId,
      baseUrl: activeConfig.baseUrl,
      hasPaidKey: hasActiveKey,
      isPaidTier: activeIsPaidTier,
    }));
  }, [
    activeProviderId,
    activeConfig.modelId,
    activeConfig.customModelId,
    activeConfig.baseUrl,
    hasActiveKey,
    activeIsPaidTier,
  ]);

  useEffect(() => {
    const targetLabel = LANG_CODE_TO_LABEL[uiLang] || 'Turkish';
    setSettings((prev) => ({ ...prev, uiLang, targetLanguage: targetLabel }));
    document.documentElement.lang = uiLang;
  }, [uiLang]);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'light');
    }
  }, [isDarkMode]);

  // React to OS color-scheme changes if user has not explicitly locked a preference (Modern Web Guidance)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => {
      if (!localStorage.getItem(STORAGE_KEY_THEME)) {
        setIsDarkMode(e.matches);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Native <dialog> sync for language picker modal
  useEffect(() => {
    const dialog = langDialogRef.current;
    if (!dialog) return;
    if (isLangModalOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isLangModalOpen]);

  const detectLanguageFromIP = async (): Promise<UILanguage | null> => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1500);
      const response = await fetch('https://ipapi.co/json/', { signal: controller.signal });
      clearTimeout(timeoutId);
      const data = (await response.json()) as { country_code?: string };
      if (data.country_code && COUNTRY_TO_LANG[data.country_code]) {
        return COUNTRY_TO_LANG[data.country_code];
      }
    } catch {
      // Ignore network/IP detection failures
    }
    return null;
  };

  useEffect(() => {
    const initializeApp = async () => {
      try {
        let langToUse: UILanguage = 'en';
        let storedLang: UILanguage | null = null;
        try {
          storedLang = localStorage.getItem('lit-trans-ui-lang') as UILanguage | null;
        } catch {
          // ignore
        }

        if (storedLang && STRINGS_UI[storedLang]) {
          langToUse = storedLang;
        } else {
          const ipLang = await detectLanguageFromIP();
          if (ipLang) {
            langToUse = ipLang;
          } else {
            const browserLang = (navigator.language || 'en').split('-')[0] as UILanguage;
            if (STRINGS_UI[browserLang]) langToUse = browserLang;
          }
        }
        setUiLang(langToUse);

        try {
          const savedHistory = localStorage.getItem(STORAGE_KEY_HISTORY);
          if (savedHistory) {
            setHistory(JSON.parse(savedHistory) as HistoryItem[]);
          }
        } catch {
          localStorage.removeItem(STORAGE_KEY_HISTORY);
        }

        try {
          const savedResume = localStorage.getItem(STORAGE_KEY_RESUME);
          if (savedResume) {
            setResumeData(JSON.parse(savedResume) as ResumeInfo);
          }
        } catch {
          // ignore
        }

        try {
          const tourSeen = localStorage.getItem(STORAGE_KEY_TOUR);
          if (!tourSeen) {
            setTimeout(() => setIsTourOpen(true), 800);
          }
        } catch {
          // ignore
        }

        fileStorage.init().catch(console.error);
      } catch (err) {
        console.error('Initialization error:', err);
      } finally {
        setIsInitializing(false);
      }
    };

    void initializeApp();
  }, []);

  const handleSelectProvider = (providerId: AIProviderId) => {
    setActiveProviderId(providerId);
    setVerifyFeedback(null);
    try {
      localStorage.setItem(STORAGE_KEY_ACTIVE_PROVIDER, providerId);
    } catch {
      // ignore
    }
  };

  const handleUpdateProviderConfig = (providerId: AIProviderId, patch: Partial<ProviderUserConfig>) => {
    setVerifyFeedback(null);
    setProviderConfigs((prev) => {
      const current = prev[providerId];
      const next: ProviderUserConfig = {
        ...current,
        ...patch,
      };

      // Reset verification status whenever credentials or endpoint URL change
      if (
        (patch.apiKey !== undefined && patch.apiKey !== current.apiKey) ||
        (patch.baseUrl !== undefined && patch.baseUrl !== current.baseUrl)
      ) {
        next.isKeyVerified = false;
        if (PROVIDERS[providerId].supportsFreeTier) {
          next.isPaidTier = false;
          const curModel = findModelConfig(next.modelId, providerId);
          if (curModel && !curModel.freeTierAvailable) {
            next.modelId = PROVIDERS[providerId].defaultModelId;
          }
        }
      }

      // Enabling Paid Tier on a verified key auto-selects the most sensible/affordable paid model
      if (patch.isPaidTier === true && next.isKeyVerified) {
        next.modelId = getRecommendedPaidModelId(providerId);
        next.customModelId = '';
      }

      // Switching back to Free Tier on dual-tier providers snaps away from paid-only models
      if (patch.isPaidTier === false && PROVIDERS[providerId].supportsFreeTier) {
        const curModel = findModelConfig(next.modelId, providerId);
        if (curModel && !curModel.freeTierAvailable) {
          next.modelId = PROVIDERS[providerId].defaultModelId;
        }
      }

      const updated: ProviderConfigsMap = {
        ...prev,
        [providerId]: next,
      };

      saveProviderConfigs(updated);
      return updated;
    });
  };

  const handleVerifyKey = async () => {
    setIsVerifying(true);
    setVerifyFeedback(null);

    try {
      // Use the provider's most sensible recommended model for verification ping
      const recommendedPaidId = getRecommendedPaidModelId(activeProviderId);
      const pingModelId = activeConfig.customModelId?.trim() || recommendedPaidId;

      const result = await verifyProviderConnection({
        providerId: activeProviderId,
        apiKey: activeEffectiveKey,
        modelId: pingModelId,
        baseUrl: activeConfig.baseUrl,
      });

      if (result.ok) {
        const isPaidProvider = !activeProviderMeta.supportsFreeTier;
        const willBePaid = isPaidProvider || activeConfig.isPaidTier;

        setProviderConfigs((prev) => {
          const cur = prev[activeProviderId];
          const updatedCfg: ProviderUserConfig = {
            ...cur,
            isKeyVerified: true,
            isPaidTier: isPaidProvider ? true : cur.isPaidTier,
            // Auto-select the most sensible & cost-effective model when activating a paid API key
            modelId: willBePaid && !cur.customModelId?.trim() ? recommendedPaidId : cur.modelId,
          };
          const updatedMap: ProviderConfigsMap = { ...prev, [activeProviderId]: updatedCfg };
          saveProviderConfigs(updatedMap);
          return updatedMap;
        });

        const selectedName =
          findModelConfig(recommendedPaidId, activeProviderId)?.name || recommendedPaidId;
        setVerifyFeedback({
          ok: true,
          message: willBePaid
            ? (t.autoSelectedPaidModel || 'Optimal paid model auto-selected: {0}').replace('{0}', selectedName)
            : t.verifySuccess || 'Connection verified!',
        });
      } else {
        handleUpdateProviderConfig(activeProviderId, { isKeyVerified: false });
        setVerifyFeedback({
          ok: false,
          message: result.message || t.verifyingError || 'Verification failed.',
        });
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const handleClearKey = () => {
    handleUpdateProviderConfig(activeProviderId, {
      apiKey: '',
      isKeyVerified: false,
      isPaidTier: false,
      modelId: PROVIDERS[activeProviderId].defaultModelId,
      customModelId: '',
    });
    if (activeProviderId === 'google') {
      window.manualApiKey = null;
    }
  };

  const handleConnectAiStudio = async () => {
    if (!window.aistudio) return;
    try {
      await window.aistudio.openSelectKey();
      if (await window.aistudio.hasSelectedApiKey()) {
        await handleVerifyKey();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleClearHistory = async () => {
    setHistory([]);
    localStorage.removeItem(STORAGE_KEY_HISTORY);
    await fileStorage.clearAll();
  };

  const handleClearTranslationCache = async () => {
    await fileStorage.clearTranslationCache();
  };

  const handleAnalyzeAndStats = async () => {
    if (!file) return;
    const selectedModelCfg = findModelConfig(activeConfig.modelId, activeProviderId);
    const activeModelLocked = selectedModelCfg ? isModelLocked(selectedModelCfg, activeConfig) : !activeIsKeyVerified;
    if (!hasActiveKey || activeModelLocked) {
      setIsRightDrawerOpen(true);
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setProgress((prev) => ({ ...prev, logs: [], strategy: undefined }));
    setBookStats(null);

    try {
      const effectiveSettings: TranslationSettings = {
        ...settings,
        providerId: activeProviderId,
        modelId: activeConfig.modelId,
        customModelId: activeConfig.customModelId,
        baseUrl: activeConfig.baseUrl,
        uiLang,
        hasPaidKey: hasActiveKey,
        isPaidTier: activeIsPaidTier,
      };

      const [strategy, stats] = await Promise.all([
        analyzeEpubOnly(file, effectiveSettings, undefined, (msg, type) => {
          setProgress((prev) => ({
            ...prev,
            logs: [...prev.logs, { timestamp: new Date().toLocaleTimeString(), text: msg, type }],
          }));
        }),
        calculateEpubStats(file, effectiveSettings.targetTags, effectiveSettings),
      ]);

      setProgress((prev) => ({ ...prev, strategy }));
      setBookStats(stats);
      setSettings((s) => ({
        ...s,
        temperature: strategy.detected_creativity_level || s.temperature,
        selectedChapterPaths: [],
      }));
      setIsStatsModalOpen(true);
    } catch (err: unknown) {
      console.error('Analysis Error:', err);
      const isSettingsIssue =
        err instanceof AIProviderError && (err.code === 'AUTH_ERROR' || err.code === 'CORS_OR_NETWORK');
      const msg = err instanceof Error ? err.message : 'Analysis failed due to an unknown error.';
      setError({ title: t.error, message: msg, openSettings: isSettingsIssue });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReAnalyzeWithFeedback = async (feedback: string) => {
    if (!file) return;
    setIsAnalyzing(true);
    try {
      const strategy = await analyzeEpubOnly(
        file,
        {
          ...settings,
          providerId: activeProviderId,
          modelId: activeConfig.modelId,
          customModelId: activeConfig.customModelId,
          baseUrl: activeConfig.baseUrl,
          uiLang,
          hasPaidKey: hasActiveKey,
          isPaidTier: activeIsPaidTier,
        },
        feedback,
        (msg, type) => {
          setProgress((prev) => ({
            ...prev,
            logs: [...prev.logs, { timestamp: new Date().toLocaleTimeString(), text: msg, type }],
          }));
        }
      );
      setProgress((prev) => ({ ...prev, strategy }));
      if (strategy.detected_creativity_level) {
        setSettings((s) => ({ ...s, temperature: strategy.detected_creativity_level }));
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Re-analysis failed';
      setError({ title: t.error, message: msg });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleUpdateGlossary = (glossary: GlossaryEntry[]) => {
    setProgress((prev) => {
      if (!prev.strategy) return prev;
      return {
        ...prev,
        strategy: {
          ...prev.strategy,
          glossary,
        },
      };
    });
  };

  const addToHistory = (item: HistoryItem) => {
    try {
      const rawHistory = localStorage.getItem(STORAGE_KEY_HISTORY);
      const currentHistory: HistoryItem[] = rawHistory ? (JSON.parse(rawHistory) as HistoryItem[]) : [];
      const filtered = currentHistory.filter((h) => h.id !== item.id);
      const updatedHistory = [item, ...filtered].slice(0, 20);
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(updatedHistory));
      setHistory(updatedHistory);
    } catch (e) {
      console.error('Failed to save history', e);
    }
  };

  const startTranslation = async (isResuming = false) => {
    if (!file) return;
    const selectedModelCfg = findModelConfig(activeConfig.modelId, activeProviderId);
    const activeModelLocked = selectedModelCfg ? isModelLocked(selectedModelCfg, activeConfig) : !activeIsKeyVerified;
    if (!hasActiveKey || activeModelLocked) {
      setIsRightDrawerOpen(true);
      return;
    }

    setIsProcessing(true);
    setError(null);
    setDownloadUrl(null);
    setIsStatsModalOpen(false);
    setExpectedFilename(null);

    const sessionId = isResuming && resumeData?.sessionId ? resumeData.sessionId : Date.now().toString();

    try {
      await fileStorage.saveFile(sessionId, file);
    } catch (e) {
      console.warn('Failed to cache source file:', e);
    }

    abortControllerRef.current = new AbortController();
    progressRef.current = null;
    const readProgressRef = (): TranslationProgress | null => progressRef.current;

    const effectiveSettings: TranslationSettings =
      isResuming && resumeData
        ? {
            ...resumeData.settings,
            providerId: resumeData.settings.providerId || activeProviderId,
            hasPaidKey: hasActiveKey,
            isPaidTier: activeIsPaidTier,
          }
        : {
            ...settings,
            providerId: activeProviderId,
            modelId: activeConfig.modelId,
            customModelId: activeConfig.customModelId,
            baseUrl: activeConfig.baseUrl,
            uiLang,
            hasPaidKey: hasActiveKey,
            isPaidTier: activeIsPaidTier,
          };

    try {
      const { epubBlob } = await processEpub(
        file,
        effectiveSettings,
        (p) => {
          progressRef.current = p;
          setProgress((prev) => {
            if (p.strategy && !prev.strategy) {
              setSettings((s) => ({ ...s, temperature: p.strategy!.detected_creativity_level }));
            }
            return { ...p, logs: p.logs.length > 0 ? p.logs : prev.logs };
          });

          const now = Date.now();
          if (
            p.lastZipPathIndex !== undefined &&
            p.lastNodeIndex !== undefined &&
            p.translatedNodes &&
            now - lastSaveTimeRef.current > 5000
          ) {
            lastSaveTimeRef.current = now;
            const res: ResumeInfo = {
              sessionId,
              filename: file.name,
              zipPathIndex: p.lastZipPathIndex,
              nodeIndex: p.lastNodeIndex,
              translatedNodes: p.translatedNodes,
              settings: effectiveSettings,
              totalProcessedSentences: p.totalProcessedSentences,
              isErrorStop: false,
            };
            try {
              localStorage.setItem(STORAGE_KEY_RESUME, JSON.stringify(res));
            } catch {
              // Ignore localStorage quota; IndexedDB persists full resume on stop/error
            }
          }
        },
        abortControllerRef.current.signal,
        isResuming ? resumeData || undefined : undefined,
        progress.strategy,
        bookStats || undefined
      );

      const resultUrl = URL.createObjectURL(epubBlob);
      setDownloadUrl(resultUrl);

      try {
        await fileStorage.saveFile(`${sessionId}_result`, epubBlob);
        await fileStorage.deleteFile(`${sessionId}_resume`);
      } catch (e) {
        console.warn('Failed to save result file:', e);
      }

      const finalProgress = readProgressRef();
      const successItem: HistoryItem = {
        id: sessionId,
        filename: file.name,
        sourceLang: effectiveSettings.sourceLanguage,
        targetLang: effectiveSettings.targetLanguage,
        providerId: effectiveSettings.providerId,
        modelId: effectiveSettings.customModelId?.trim() || effectiveSettings.modelId,
        timestamp: new Date().toLocaleString(),
        status: 'completed',
        settingsSnapshot: { ...effectiveSettings },
        strategySnapshot: finalProgress?.strategy ?? progress.strategy,
        statsSnapshot: bookStats || undefined,
        wordCount: finalProgress?.totalProcessedWords || 0,
        hasSavedFile: true,
        hasResultFile: true,
      };
      addToHistory(successItem);

      localStorage.removeItem(STORAGE_KEY_RESUME);
      setResumeData(null);
    } catch (err: unknown) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      const isAborted = errObj.name === 'AbortError' || errObj.message === 'Stopped.';
      const status: 'partial' | 'failed' = isAborted ? 'partial' : 'failed';
      let errorMsg = isAborted ? 'Stopped by user' : errObj.message || 'Unknown error';

      if (errorMsg.includes('QUOTA_EXHAUSTED_STOP')) {
        const msgParts = errorMsg.split('|');
        errorMsg = msgParts[1] || msgParts[0];
      }

      setProgress((prev) => ({
        ...prev,
        status,
        logs: [
          ...prev.logs,
          {
            timestamp: new Date().toLocaleTimeString(),
            text: isAborted ? `[${t.stopBtn}]` : errorMsg,
            type: isAborted ? 'warning' : 'error',
          },
        ],
      }));

      const latestProgress = readProgressRef();
      if (latestProgress?.translatedNodes) {
        const fullResumeState: ResumeInfo = {
          sessionId,
          filename: file.name,
          zipPathIndex: latestProgress.lastZipPathIndex ?? 0,
          nodeIndex: latestProgress.lastNodeIndex ?? 0,
          translatedNodes: latestProgress.translatedNodes,
          settings: effectiveSettings,
          totalProcessedSentences: latestProgress.totalProcessedSentences,
          isErrorStop: !isAborted,
        };
        try {
          const resumeBlob = new Blob([JSON.stringify(fullResumeState)], { type: 'application/json' });
          await fileStorage.saveFile(`${sessionId}_resume`, resumeBlob);
          setResumeData(fullResumeState);
          localStorage.setItem(STORAGE_KEY_RESUME, JSON.stringify(fullResumeState));
        } catch (e) {
          console.error('Failed to save resume data', e);
        }
      }

      const historyItem: HistoryItem = {
        id: sessionId,
        filename: file.name,
        sourceLang: effectiveSettings.sourceLanguage,
        targetLang: effectiveSettings.targetLanguage,
        providerId: effectiveSettings.providerId,
        modelId: effectiveSettings.customModelId?.trim() || effectiveSettings.modelId,
        timestamp: new Date().toLocaleString(),
        status,
        settingsSnapshot: { ...effectiveSettings },
        strategySnapshot: latestProgress?.strategy ?? progress.strategy,
        statsSnapshot: bookStats || undefined,
        errorMessage: errorMsg,
        wordCount: latestProgress?.totalProcessedWords || 0,
        hasSavedFile: true,
      };
      addToHistory(historyItem);

      if (!isAborted) {
        const isSettingsIssue =
          err instanceof AIProviderError && (err.code === 'AUTH_ERROR' || err.code === 'CORS_OR_NETWORK');
        if (errObj.message.includes('QUOTA_EXHAUSTED_STOP')) {
          setError({ title: t.error, message: errorMsg });
        } else if (errObj.message.includes('429') || errObj.message.toLowerCase().includes('quota')) {
          setError({ title: t.error, message: t.quotaError });
        } else {
          setError({ title: t.error, message: errorMsg, openSettings: isSettingsIssue });
        }
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleMainAction = () => {
    if (!progress.strategy) {
      void handleAnalyzeAndStats();
    } else {
      setIsStatsModalOpen(true);
    }
  };

  const onRestoreHistoryItem = async (item: HistoryItem) => {
    const restoredProvider: AIProviderId = item.providerId || item.settingsSnapshot.providerId || 'google';
    handleSelectProvider(restoredProvider);
    setSettings({
      ...item.settingsSnapshot,
      providerId: restoredProvider,
    });
    setIsLeftDrawerOpen(false);

    if (item.strategySnapshot) {
      setProgress((prev) => ({ ...prev, strategy: item.strategySnapshot }));
    }
    if (item.statsSnapshot) {
      setBookStats(item.statsSnapshot);
    }

    setIsRestoringFile(true);
    setDownloadUrl(null);
    setFile(null);
    setResumeData(null);

    try {
      const blob = await fileStorage.getFile(item.id);
      if (blob) {
        const fileObj = new File([blob], item.filename, { type: blob.type });
        setFile(fileObj);
        setExpectedFilename(null);

        if (item.status === 'partial' || item.status === 'failed') {
          try {
            const resumeBlob = await fileStorage.getFile(`${item.id}_resume`);
            if (resumeBlob) {
              const text = await resumeBlob.text();
              const parsedResume = JSON.parse(text) as ResumeInfo;
              setResumeData(parsedResume);

              if (item.statsSnapshot && parsedResume.totalProcessedSentences) {
                const percent = Math.min(
                  99,
                  Math.round((parsedResume.totalProcessedSentences / Math.max(1, item.statsSnapshot.totalSentences)) * 100)
                );
                const logText = (STRINGS_LOGS[uiLang]?.progressRestored || STRINGS_LOGS.en.progressRestored).replace(
                  '{0}',
                  percent.toString()
                );
                setProgress((prev) => ({
                  ...prev,
                  currentPercent: percent,
                  status: 'resuming',
                  logs: [{ timestamp: new Date().toLocaleTimeString(), text: logText, type: 'info' }],
                }));
              }
            }
          } catch (e) {
            console.warn('Could not load resume data', e);
          }
        }

        if (item.status === 'completed' && item.hasResultFile) {
          try {
            const resultBlob = await fileStorage.getFile(`${item.id}_result`);
            if (resultBlob) {
              const resultUrl = URL.createObjectURL(resultBlob);
              setDownloadUrl(resultUrl);
              setProgress((prev) => ({
                ...prev,
                status: 'completed',
                currentPercent: 100,
                logs: [{ timestamp: new Date().toLocaleTimeString(), text: 'Translation restored from memory.', type: 'success' }],
              }));
            }
          } catch (resErr) {
            console.warn('Could not restore result file:', resErr);
          }
        }
      } else {
        setExpectedFilename(item.filename);
      }
    } catch (e) {
      console.error('Storage restore error', e);
      setExpectedFilename(item.filename);
    } finally {
      setIsRestoringFile(false);
    }
  };

  const handleFileSelect = (f: File) => {
    setFile(f);
    setDownloadUrl(null);
    setIsRestoringFile(false);

    if (!(expectedFilename && f.name === expectedFilename)) {
      setProgress((p) => ({ ...p, strategy: undefined }));
      setBookStats(null);
      setExpectedFilename(null);
      setResumeData(null);
      setSettings((s) => ({ ...s, selectedChapterPaths: [] }));
    }
  };

  const canResume = Boolean(resumeData && file && resumeData.filename === file.name && !isProcessing && !downloadUrl);
  const isWaiting = progress.status === 'waiting';

  if (isInitializing) {
    return (
      <div className="h-screen flex items-center justify-center dark:bg-slate-950">
        <Loader2 className="animate-spin text-indigo-500" size={40} />
      </div>
    );
  }

  const activeModelDisplay =
    activeConfig.customModelId?.trim() ||
    findModelConfig(activeConfig.modelId, activeProviderId)?.name ||
    activeEffectiveModelId;

  const dynamicStats = calculateDynamicStats(
    bookStats,
    settings.targetLanguage,
    activeEffectiveModelId,
    hasActiveKey,
    activeIsPaidTier,
    t.freeCost || 'FREE',
    activeProviderId
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans transition-all duration-300 flex flex-col relative overflow-hidden">
      {(isLeftDrawerOpen || isRightDrawerOpen) && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[70] transition-opacity"
          onClick={() => {
            setIsLeftDrawerOpen(false);
            setIsRightDrawerOpen(false);
          }}
        />
      )}

      <OnboardingTour
        isOpen={isTourOpen}
        onClose={() => {
          setIsTourOpen(false);
          localStorage.setItem(STORAGE_KEY_TOUR, 'seen');
        }}
        t={t}
      />

      <StatsModal
        isOpen={isStatsModalOpen}
        onClose={() => setIsStatsModalOpen(false)}
        onConfirm={() => void startTranslation(canResume)}
        stats={bookStats}
        strategy={progress.strategy}
        uiLang={uiLang}
        targetLang={settings.targetLanguage}
        providerId={activeProviderId}
        providerConfig={activeConfig}
        modelId={activeConfig.modelId}
        customModelId={activeConfig.customModelId}
        hasActiveKey={hasActiveKey}
        isPaidTier={activeIsPaidTier}
        bilingualMode={Boolean(settings.bilingualMode)}
        onToggleBilingual={(val) => setSettings((s) => ({ ...s, bilingualMode: val }))}
        selectedChapterPaths={settings.selectedChapterPaths || []}
        onChangeSelectedChapters={(paths) => setSettings((s) => ({ ...s, selectedChapterPaths: paths }))}
        onModelChange={(newModelId) => handleUpdateProviderConfig(activeProviderId, { modelId: newModelId, customModelId: '' })}
        onUpdateGlossary={handleUpdateGlossary}
        onRegenerateAnalysis={(fb) => void handleReAnalyzeWithFeedback(fb)}
        isAnalyzing={isAnalyzing}
      />

      <HistoryDrawer
        isOpen={isLeftDrawerOpen}
        onClose={() => setIsLeftDrawerOpen(false)}
        history={history}
        onClearHistory={() => void handleClearHistory()}
        onClearTranslationCache={() => void handleClearTranslationCache()}
        onRestoreSettings={(item) => void onRestoreHistoryItem(item)}
        t={t}
      />

      <SettingsDrawer
        isOpen={isRightDrawerOpen}
        onClose={() => setIsRightDrawerOpen(false)}
        t={t}
        settings={settings}
        onUpdateSettings={setSettings}
        isDarkMode={isDarkMode}
        onToggleTheme={() => setIsDarkMode(!isDarkMode)}
        uiLang={uiLang}
        onOpenLangModal={() => setIsLangModalOpen(true)}
        activeProviderId={activeProviderId}
        providerConfigs={providerConfigs}
        onSelectProvider={handleSelectProvider}
        onUpdateProviderConfig={handleUpdateProviderConfig}
        hasActiveKey={hasActiveKey}
        isVerifying={isVerifying}
        verifyFeedback={verifyFeedback}
        onVerifyKey={() => void handleVerifyKey()}
        onConnectAiStudio={() => void handleConnectAiStudio()}
        onClearKey={handleClearKey}
      />

      <Navigation
        onOpenLeftDrawer={() => setIsLeftDrawerOpen(true)}
        onOpenRightDrawer={() => setIsRightDrawerOpen(true)}
        onOpenTour={() => setIsTourOpen(true)}
        title={t.title}
        description={t.description}
        tourTooltip={t.tourTooltip}
        githubTooltip={t.githubTooltip}
      />

      {/* Main Content Info Bar */}
      <div className="w-full fixed top-16 md:top-20 left-0 right-0 z-40 bg-white/70 dark:bg-slate-950/70 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 md:px-8 py-2 md:py-3.5 flex items-center justify-center">
        <div className="w-full max-w-6xl flex flex-col md:flex-row items-stretch md:items-center justify-between gap-1.5 md:gap-6">
          <div className="flex items-center justify-between md:justify-start gap-3 md:gap-4 overflow-hidden">
            <button
              type="button"
              onClick={() => setIsRightDrawerOpen(true)}
              className="flex items-center gap-1.5 md:gap-2 shrink-0 hover:opacity-80 transition-opacity"
            >
              <div
                className={`w-2 md:w-2.5 h-2 md:h-2.5 rounded-full ${
                  hasActiveKey
                    ? activeIsPaidTier
                      ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.4)]'
                      : 'bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.4)]'
                    : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.4)]'
                }`}
              />
              <span className="text-[8px] md:text-[10px] font-black text-slate-600 dark:text-slate-300 uppercase tracking-widest whitespace-nowrap">
                {activeProviderMeta.shortName} · {activeModelDisplay}
                <span className="opacity-60 ml-1">
                  ({hasActiveKey ? (activeIsPaidTier ? t.tierPaid || 'PRO' : t.tierFree || 'FREE') : t.freeMode})
                </span>
              </span>
            </button>
            <div className="hidden md:block h-3 md:h-4 w-px bg-slate-200 dark:bg-slate-800 shrink-0" />
            <div className="flex items-center gap-1.5 md:gap-2 min-w-0">
              <BarChart3 size={12} className="text-indigo-500 md:w-3.5 md:h-3.5 shrink-0" />
              <span className="text-[8px] md:text-[9px] font-black text-slate-400 uppercase shrink-0">
                {t.tokens}:
              </span>
              <span className="text-[10px] md:text-xs font-black italic whitespace-nowrap truncate">
                {progress.usage?.totalTokens.toLocaleString() || 0}
                {(isProcessing || isWaiting) && progress.tokensPerSecond ? (
                  <span className="text-slate-400 font-medium text-[8px] md:text-[10px] ml-1">
                    ({progress.tokensPerSecond.toFixed(1)} tok/s)
                  </span>
                ) : null}
              </span>
            </div>
          </div>
          <div className="flex items-center justify-between md:justify-end gap-3 md:gap-6 overflow-hidden">
            <div className="flex items-center gap-1.5 md:gap-2 min-w-0">
              {isWaiting ? (
                <Timer size={12} className="text-amber-500 animate-pulse md:w-3.5 md:h-3.5 shrink-0" />
              ) : (
                <Activity size={12} className="text-blue-500 md:w-3.5 md:h-3.5 shrink-0" />
              )}
              <span
                className={`text-[8px] md:text-[9px] font-black uppercase ${
                  isWaiting ? 'text-amber-500' : 'text-slate-400'
                } shrink-0`}
              >
                {t.speed}:
              </span>
              <span
                className={`text-[10px] md:text-xs font-black italic whitespace-nowrap truncate ${
                  isWaiting ? 'text-amber-600 dark:text-amber-400' : ''
                }`}
              >
                {isProcessing || isWaiting
                  ? `${(progress.wordsPerSecond || 0).toFixed(1)} ${t.wordsPerSec || 'w/s'}`
                  : '--'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 md:gap-2 min-w-0">
              <Clock size={12} className="text-amber-500 md:w-3.5 md:h-3.5 shrink-0" />
              <span
                className={`text-[8px] md:text-[9px] font-black uppercase ${
                  isWaiting ? 'text-amber-500' : 'text-slate-400'
                } shrink-0`}
              >
                {isWaiting ? `${t.waiting || 'WAITING'} (${progress.waitCountdown}s)` : t.eta}:
              </span>
              <span
                className={`text-[10px] md:text-xs font-black italic whitespace-nowrap truncate ${
                  isWaiting ? 'text-amber-600 dark:text-amber-400' : ''
                }`}
              >
                {isProcessing || isWaiting ? formatDurationSeconds(progress.etaSeconds) : '--'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <main className="flex-1 pt-36 md:pt-36 flex flex-col items-center">
        <div className="w-full max-w-5xl px-6 py-6 md:py-12 space-y-8 md:space-y-12 flex flex-col items-center">
          <section className="w-full bg-white dark:bg-slate-900 rounded-[2rem] md:rounded-[3rem] border border-slate-200 dark:border-slate-800 p-6 md:p-12 space-y-8 md:space-y-10 shadow-xl">
            <div className="space-y-4">
              <label className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-[0.2em] pl-2">
                {t.uploadLabel}
              </label>
              <div className="relative group cursor-pointer">
                <input
                  type="file"
                  accept=".epub"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileSelect(f);
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                />
                <div
                  className={`py-12 md:py-16 border-3 border-dashed rounded-[2rem] md:rounded-[2.5rem] flex flex-col items-center justify-center gap-4 transition-all duration-500 shadow-inner ${
                    file
                      ? 'bg-indigo-50/20 dark:bg-indigo-500/10 border-indigo-500 scale-[1.01]'
                      : expectedFilename
                        ? 'bg-amber-50/30 dark:bg-amber-900/10 border-amber-300 dark:border-amber-600/50 animate-pulse'
                        : 'bg-slate-50/50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {isRestoringFile ? (
                    <div className="flex flex-col items-center gap-3">
                      <Loader2 size={32} className="animate-spin text-indigo-500" />
                      <span className="text-sm font-black text-slate-500">Restoring from memory...</span>
                    </div>
                  ) : expectedFilename && !file ? (
                    <>
                      <FileUp size={32} className="text-amber-500" />
                      <div className="flex flex-col items-center">
                        <span className="text-sm md:text-base font-black px-6 text-center leading-tight text-amber-700 dark:text-amber-400">
                          {t.restoreSettings || 'Settings Restored'}
                        </span>
                        <span className="text-xs text-amber-600/70 dark:text-amber-500/70 mt-1">
                          File not in memory. Please re-select: {expectedFilename}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <Upload
                        size={32}
                        className={`transition-colors duration-300 ${
                          file
                            ? 'text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-300 dark:text-slate-600 group-hover:text-indigo-500'
                        }`}
                      />
                      <span
                        className={`text-sm md:text-base font-black px-6 text-center leading-tight transition-colors duration-300 ${
                          file
                            ? 'text-slate-800 dark:text-slate-200'
                            : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600'
                        }`}
                      >
                        {file ? file.name : t.uploadPlaceholder}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
              <div className="space-y-3">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest pl-2">
                  {t.sourceLang}
                </label>
                <select
                  value={settings.sourceLanguage}
                  onChange={(e) => setSettings({ ...settings, sourceLanguage: e.target.value })}
                  className="w-full p-4 md:p-5 rounded-2xl md:rounded-[1.5rem] bg-slate-50 dark:bg-slate-800 border-2 border-slate-100 dark:border-slate-700 font-black text-sm outline-none focus:border-indigo-500 transition-all appearance-none shadow-sm"
                >
                  <option value="Automatic">{t.autoDetect}</option>
                  {Object.values(LANG_CODE_TO_LABEL).map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-3">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest pl-2">
                  {t.targetLang}
                </label>
                <select
                  value={settings.targetLanguage}
                  onChange={(e) => setSettings({ ...settings, targetLanguage: e.target.value })}
                  className="w-full p-4 md:p-5 rounded-2xl md:rounded-[1.5rem] bg-slate-50 dark:bg-slate-800 border-2 border-slate-100 dark:border-slate-700 font-black text-sm outline-none focus:border-indigo-500 transition-all appearance-none shadow-sm"
                >
                  {Object.values(LANG_CODE_TO_LABEL).map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col items-center gap-6">
              {!isProcessing && !downloadUrl && (
                <div className="w-full flex flex-col gap-4">
                  {canResume && resumeData ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void startTranslation(true)}
                        className={`w-full py-5 md:py-7 text-white rounded-2xl md:rounded-[2rem] font-black text-lg md:text-xl shadow-2xl active:scale-95 transition-all flex items-center justify-center gap-3 ${
                          resumeData.isErrorStop
                            ? 'bg-amber-500 hover:bg-amber-600 shadow-amber-500/30'
                            : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/30'
                        }`}
                      >
                        <StepForward size={24} /> {t.resumeBtn} ({progress.currentPercent}%)
                      </button>
                      {resumeData.isErrorStop && (
                        <p className="text-center text-xs font-bold text-amber-600 dark:text-amber-400 mt-1">
                          {t.resumeFeedback}
                        </p>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={handleMainAction}
                      disabled={!file || isAnalyzing}
                      className={`w-full py-5 md:py-7 text-white rounded-2xl md:rounded-[2rem] font-black text-lg md:text-xl shadow-2xl shadow-indigo-500/30 hover:scale-[1.01] active:scale-95 transition-all disabled:opacity-40 flex items-center justify-center gap-3 ${
                        progress.strategy
                          ? 'bg-indigo-600 hover:bg-indigo-700'
                          : 'bg-slate-800 hover:bg-slate-900 dark:bg-indigo-600 dark:hover:bg-indigo-700'
                      }`}
                    >
                      {isAnalyzing ? (
                        <Loader2 className="animate-spin" size={24} />
                      ) : progress.strategy ? (
                        <Play size={24} fill="currentColor" />
                      ) : (
                        <Sparkles size={24} />
                      )}
                      {isAnalyzing ? t.analyzingBtn : progress.strategy ? t.startBtn : t.analyzeBtn}
                    </button>
                  )}
                </div>
              )}

              {isProcessing && (
                <div className="w-full space-y-6 md:space-y-8 py-4">
                  <ProgressBar progress={progress.currentPercent} />
                  <button
                    type="button"
                    onClick={() => abortControllerRef.current?.abort()}
                    className="mx-auto block px-10 md:px-14 py-3 rounded-full border-2 border-red-500/20 text-red-500 font-black text-[10px] uppercase hover:bg-red-50 dark:hover:bg-red-950/20 transition-all tracking-widest"
                  >
                    {t.stopBtn}
                  </button>
                </div>
              )}

              <DownloadActions downloadUrl={downloadUrl} fileName={file?.name || 'book'} t={t} />
            </div>
          </section>

          <div className="w-full grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-10">
            <section className="md:col-span-5 bg-white dark:bg-slate-900 rounded-[2rem] md:rounded-[3rem] border border-slate-200 dark:border-slate-800 p-8 md:p-10 space-y-6 shadow-sm relative overflow-hidden group">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 text-indigo-600 dark:text-indigo-400">
                  <Sparkles size={18} />
                  <h3 className="text-[10px] md:text-[12px] font-black uppercase tracking-[0.2em]">
                    {t.aiAnalysis}
                  </h3>
                </div>
                {file && progress.strategy && !isProcessing && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleAnalyzeAndStats()}
                      disabled={isAnalyzing}
                      className="p-2 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 rounded-xl hover:bg-indigo-100 dark:hover:bg-indigo-900/40 transition-colors"
                      title={t.reAnalyze}
                    >
                      <RefreshCw size={14} className={isAnalyzing ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRightDrawerOpen(true)}
                      className="p-2 bg-slate-50 dark:bg-slate-800 text-slate-500 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                      title={t.changeModel}
                    >
                      <SettingsIcon size={14} />
                    </button>
                  </div>
                )}
              </div>

              <div className="min-h-[120px] md:min-h-[160px] flex flex-col justify-center">
                {progress.strategy ? (
                  <div className="space-y-4 md:space-y-5 animate-fade-scale">
                    <div className="flex flex-wrap gap-2 items-center">
                      <div className="px-4 py-2 bg-indigo-50 dark:bg-indigo-900/30 rounded-xl border border-indigo-100 dark:border-indigo-800/40 shadow-sm">
                        <p className="text-[9px] md:text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-widest">
                          {progress.strategy.genre_translated}
                        </p>
                      </div>
                      <div className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                        <p className="text-[8px] md:text-[9px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest flex items-center gap-1">
                          <BrainCircuit size={10} />
                          {activeProviderMeta.shortName} · {activeModelDisplay}
                        </p>
                      </div>
                    </div>
                    <p className="text-xs md:text-sm italic text-slate-500 dark:text-slate-400 leading-relaxed text-justify serif">
                      "{progress.strategy.strategy_translated}"
                    </p>

                    {dynamicStats && (
                      <div className="grid grid-cols-3 gap-2 mt-4">
                        <div className="bg-slate-50 dark:bg-slate-800/50 p-2 md:p-3 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center">
                          <span className="text-xs md:text-sm font-black text-indigo-600 dark:text-indigo-400">
                            {dynamicStats.batchesCount.toLocaleString(uiLang === 'tr' ? 'tr-TR' : 'en-US')}
                          </span>
                          <span className="text-[7px] md:text-[8px] font-bold uppercase text-slate-400 tracking-wider mt-1">
                            {t.smartBatches || 'BATCHES'}
                          </span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-800/50 p-2 md:p-3 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center">
                          <span className="text-xs md:text-sm font-black text-green-600 dark:text-green-400">
                            {dynamicStats.durationDisplay}
                          </span>
                          <span className="text-[7px] md:text-[8px] font-bold uppercase text-slate-400 tracking-wider mt-1">
                            {t.statDuration}
                          </span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-800/50 p-2 md:p-3 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center">
                          <span className="text-xs md:text-sm font-black text-amber-600 dark:text-amber-400">
                            {dynamicStats.costDisplay}
                          </span>
                          <span className="text-[7px] md:text-[8px] font-bold uppercase text-slate-400 tracking-wider mt-1">
                            {t.estimatedCost}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-4 md:gap-5 opacity-25 py-8 md:py-10">
                    {isAnalyzing ? (
                      <Loader2 size={40} className="animate-spin text-indigo-500" />
                    ) : (
                      <BrainCircuit size={40} className="animate-pulse" />
                    )}
                    <p className="text-[10px] md:text-[11px] font-black uppercase tracking-widest">
                      {isAnalyzing ? t.analyzingBtn : t.preparing}
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className="md:col-span-7 bg-white dark:bg-slate-900 rounded-[2rem] md:rounded-[3rem] border border-slate-200 dark:border-slate-800 p-8 md:p-10 flex flex-col h-full min-h-[300px] md:min-h-[360px] shadow-sm">
              <div className="flex items-center gap-3 text-slate-400 mb-4 md:mb-6 border-b border-slate-50 dark:border-slate-800 pb-4 md:pb-5">
                <Activity size={18} />
                <h3 className="text-[10px] md:text-[12px] font-black uppercase tracking-[0.2em]">
                  {t.systemMonitor}
                </h3>
              </div>
              <div className="flex-1 min-h-0">
                <LogViewer logs={progress.logs} readyText={t.systemLogsReady} />
              </div>
            </section>
          </div>

          <section
            onClick={() => setIsLegalExpanded(!isLegalExpanded)}
            className={`w-full max-w-[680px] bg-white dark:bg-[#1a1405] rounded-[2.5rem] md:rounded-[3rem] border-2 transition-all duration-700 p-5 md:p-8 shadow-[0_10px_40px_-15px_rgba(245,158,11,0.15)] mb-12 relative overflow-hidden cursor-pointer group select-none hover:shadow-[0_15px_50px_-10px_rgba(245,158,11,0.2)] ${
              isLegalExpanded ? 'border-amber-400 ring-4 ring-amber-500/5' : 'border-slate-100 dark:border-amber-900/10'
            }`}
          >
            <div className="absolute -top-6 -right-6 md:-top-10 md:-right-10 pointer-events-none group-hover:scale-110 group-hover:rotate-6 transition-all duration-1000 opacity-20 dark:opacity-[0.08] select-none grayscale sepia">
              <span className="text-[180px] md:text-[240px] leading-none">⚖️</span>
            </div>

            <div className="flex flex-col relative z-10">
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-4">
                  <div
                    className={`w-14 h-14 md:w-16 md:h-16 flex-shrink-0 flex items-center justify-center transition-all duration-500 rounded-2xl md:rounded-[1.4rem] shadow-lg ${
                      isLegalExpanded
                        ? 'bg-amber-500 text-white'
                        : 'bg-amber-100 dark:bg-amber-900/40 text-amber-600'
                    }`}
                  >
                    <Shield size={24} />
                  </div>
                  <h4 className="text-[13px] md:text-[15px] font-black uppercase tracking-[0.12em] text-slate-800 dark:text-amber-100 leading-tight">
                    {t.legalWarningTitle}
                  </h4>
                </div>
                <div
                  className={`p-1.5 transition-all duration-500 ${
                    isLegalExpanded ? 'text-amber-600 rotate-180' : 'text-slate-400 group-hover:text-amber-500'
                  }`}
                >
                  <ChevronDown size={20} strokeWidth={3} />
                </div>
              </div>
              <div className="space-y-3">
                <p
                  className={`text-[11px] md:text-[12px] leading-relaxed font-bold italic transition-all duration-500 text-justify ${
                    isLegalExpanded ? 'text-slate-900 dark:text-amber-50' : 'text-slate-500 dark:text-amber-100/50'
                  }`}
                >
                  {t.legalWarningText}
                </p>
                <div
                  className={`grid grid-cols-1 md:grid-cols-2 gap-3 transition-all duration-700 overflow-hidden ${
                    isLegalExpanded ? 'max-h-[1000px] opacity-100' : 'max-h-0 opacity-0'
                  }`}
                >
                  {t.legalPoints.map((point: string, idx: number) => (
                    <div
                      key={idx}
                      className="flex gap-3 p-3 bg-slate-50/50 dark:bg-amber-950/10 rounded-xl border border-amber-100/50 dark:border-amber-800/20 hover:border-amber-400 transition-all"
                    >
                      <div className="text-amber-500 font-black text-xs pt-0.5">{idx + 1}.</div>
                      <p className="text-[10px] md:text-[11px] leading-snug font-medium text-slate-600 dark:text-amber-100/80 text-justify">
                        {point}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Native <dialog> Language Modal */}
      <dialog
        ref={langDialogRef}
        aria-labelledby={langHeadingId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (langDialogRef.current) langDialogRef.current.returnValue = '';
          setIsLangModalOpen(false);
        }}
        className="open:flex flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-[95vw] max-w-4xl md:w-full rounded-[2rem] md:rounded-[3rem] border border-slate-200 dark:border-slate-800 shadow-[0_40px_120px_rgba(0,0,0,0.5)] animate-fade-scale max-h-[85vh] p-0 m-auto backdrop:bg-slate-950/80 backdrop:backdrop-blur-xl"
      >
        <div className="flex justify-between items-center p-6 md:p-8 pb-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <h1 id={langHeadingId} className="text-lg md:text-2xl font-black tracking-tight text-slate-800 dark:text-slate-100 uppercase">
            {t.selectLang}
          </h1>
          <button
            type="button"
            onClick={() => setIsLangModalOpen(false)}
            aria-label="Close language modal"
            className="p-2 md:p-3 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-2xl transition-all hover:rotate-90 text-slate-400"
          >
            <X size={24} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto min-h-0 p-4 md:p-8 custom-scrollbar">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 md:gap-5 pb-4">
            {LANGUAGES_DATA.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => {
                  setUiLang(l.code as UILanguage);
                  setIsLangModalOpen(false);
                  localStorage.setItem('lit-trans-ui-lang', l.code);
                }}
                className={`group relative p-3 md:p-6 rounded-[1.2rem] md:rounded-[2rem] border-2 flex flex-col items-center justify-center gap-2 md:gap-3 transition-all duration-300 ${
                  uiLang === l.code
                    ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-900/10 shadow-xl shadow-indigo-500/10 scale-[1.02]'
                    : 'border-slate-100 dark:border-slate-800 bg-slate-50/30 dark:bg-slate-900/50 hover:border-slate-200 dark:hover:border-slate-700 hover:scale-[1.01]'
                }`}
              >
                <span className="text-2xl md:text-5xl transition-transform duration-500 group-hover:scale-110 select-none">
                  {l.flag}
                </span>
                <span
                  className={`text-[9px] md:text-[12px] font-black uppercase tracking-widest text-center transition-colors ${
                    uiLang === l.code
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                  }`}
                >
                  {l.label}
                </span>
                {uiLang === l.code && (
                  <div className="absolute top-2 right-2 md:top-3 md:right-3 p-1 bg-indigo-500 rounded-full text-white shadow-lg">
                    <Check size={10} strokeWidth={4} />
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      </dialog>

      {error && (
        <div className="fixed bottom-10 left-1/2 -translate-x-1/2 z-[200] w-full max-w-lg px-6 animate-shake">
          <div className="bg-red-600 text-white p-5 rounded-[1.5rem] shadow-[0_20px_60px_rgba(220,38,38,0.4)] flex items-start gap-4 border border-white/20">
            <div className="p-2.5 bg-white/20 rounded-xl shrink-0">
              <AlertCircle size={20} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="font-black text-xs uppercase tracking-widest">{error.title}</h4>
              <p className="text-[11px] leading-snug opacity-95 mt-1 break-words">{error.message}</p>
              {error.openSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setIsRightDrawerOpen(true);
                  }}
                  className="mt-2.5 px-3 py-1.5 bg-white/20 hover:bg-white/30 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors"
                >
                  {t.openSettingsBtn || 'Open Settings'}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="p-1.5 hover:bg-white/10 rounded-lg transition-colors"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
