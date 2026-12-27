import React, { useState } from 'react';
import {
  Settings, X, LayoutDashboard, Sun, Moon, Globe, Lock, Unlock, Zap,
  Eye, EyeOff, Loader2, ShieldCheck, Sliders, Check, ExternalLink, Trash2,
  Info, Cpu, Link2, ChevronDown, ChevronUp, BookOpen, Layers, AlertTriangle
} from 'lucide-react';
import {
  AIProviderId,
  getModelsForProvider,
  isModelLocked,
  PROVIDER_LIST,
  ProviderConfigsMap,
  PROVIDERS,
  ProviderUserConfig,
  TranslationSettings,
  UILanguage,
} from '../design';

interface SettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  t: Record<string, any>;
  settings: TranslationSettings;
  onUpdateSettings: (newSettings: TranslationSettings) => void;
  isDarkMode: boolean;
  onToggleTheme: () => void;
  uiLang: UILanguage;
  onOpenLangModal: () => void;
  activeProviderId: AIProviderId;
  providerConfigs: ProviderConfigsMap;
  onSelectProvider: (providerId: AIProviderId) => void;
  onUpdateProviderConfig: (providerId: AIProviderId, patch: Partial<ProviderUserConfig>) => void;
  hasActiveKey: boolean;
  isVerifying: boolean;
  verifyFeedback: { ok: boolean; message: string } | null;
  onVerifyKey: () => void;
  onConnectAiStudio: () => void;
  onClearKey: () => void;
}

const PROVIDER_BADGE_COLORS: Record<AIProviderId, string> = {
  google: 'bg-indigo-500',
  openai: 'bg-emerald-500',
  anthropic: 'bg-amber-500',
  deepseek: 'bg-sky-500',
  qwen: 'bg-violet-500',
  gemma: 'bg-teal-500',
};

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  isOpen,
  onClose,
  t,
  settings,
  onUpdateSettings,
  isDarkMode,
  onToggleTheme,
  uiLang,
  onOpenLangModal,
  activeProviderId,
  providerConfigs,
  onSelectProvider,
  onUpdateProviderConfig,
  hasActiveKey,
  isVerifying,
  verifyFeedback,
  onVerifyKey,
  onConnectAiStudio,
  onClearKey,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const providerMeta = PROVIDERS[activeProviderId];
  const activeConfig = providerConfigs[activeProviderId];
  const providerModels = getModelsForProvider(activeProviderId);
  const isKeyVerified = Boolean(activeConfig.isKeyVerified);
  const isPaidTier = providerMeta.supportsFreeTier ? Boolean(activeConfig.isPaidTier && isKeyVerified) : isKeyVerified;
  const hasKeySaved = isKeyVerified;
  const hasAiStudioBridge = typeof window !== 'undefined' && Boolean(window.aistudio);
  const batchChars = settings.smartBatchMaxChars || 3800;

  return (
    <aside
      aria-label={t.settingsTitle}
      className={`fixed top-0 right-0 h-full w-[22rem] max-w-[92vw] bg-white dark:bg-slate-900 z-[80] shadow-2xl transition-transform duration-300 transform border-l border-slate-200 dark:border-slate-800 ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}
    >
      <div className="flex flex-col h-full">
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center">
          <h3 className="text-xs font-black tracking-widest text-indigo-600 dark:text-indigo-400 uppercase flex items-center gap-2">
            <Settings size={16} /> {t.settingsTitle}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-7 custom-scrollbar">
          {/* Interface Settings */}
          <div className="space-y-3">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <LayoutDashboard size={12} /> {t.interfaceSettings}
            </label>
            <div className="bg-slate-50 dark:bg-slate-800/40 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase">{t.themeMode}</span>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="flex items-center gap-2 px-3.5 py-2 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm text-indigo-600 dark:text-indigo-400 transition-all hover:scale-105 active:scale-95"
                >
                  {isDarkMode ? <Sun size={14} /> : <Moon size={14} />}
                  <span className="text-[10px] font-black uppercase">{isDarkMode ? t.themeLight : t.themeDark}</span>
                </button>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase">{t.appLanguage}</span>
                <button
                  type="button"
                  onClick={onOpenLangModal}
                  className="flex items-center gap-2 px-3.5 py-2 bg-indigo-600 text-white rounded-xl shadow-sm transition-all hover:bg-indigo-700 active:scale-95"
                >
                  <Globe size={14} />
                  <span className="text-[10px] font-black uppercase">{uiLang.toUpperCase()}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Multi-Provider Selector */}
          <div className="space-y-3">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <Cpu size={12} /> {t.providerLabel || 'AI Provider'}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PROVIDER_LIST.map((provider) => {
                const isSelected = provider.id === activeProviderId;
                const pCfg = providerConfigs[provider.id];
                const isVerified = Boolean(
                  pCfg.isKeyVerified ||
                    (provider.id === 'gemma' && !pCfg.baseUrl?.trim() && providerConfigs.google.isKeyVerified)
                );
                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => onSelectProvider(provider.id)}
                    className={`p-3 rounded-2xl border-2 text-left transition-all relative ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/40 shadow-sm'
                        : 'border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 hover:border-slate-200 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${PROVIDER_BADGE_COLORS[provider.id]}`} />
                        <span
                          className={`text-[11px] font-black truncate ${
                            isSelected ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {provider.shortName}
                        </span>
                      </span>
                      {isVerified && (
                        <span
                          className="w-4 h-4 rounded-full bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400 flex items-center justify-center shrink-0"
                          title="API Key Verified"
                        >
                          <Check size={10} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <span className="block mt-1 text-[8px] font-semibold text-slate-400 truncate">
                      {provider.tagline}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* API Key Configuration for Active Provider */}
          <div className="space-y-3">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <svg
                viewBox="0 0 24 24"
                width="13"
                height="13"
                fill="currentColor"
                aria-hidden="true"
                className="shrink-0"
              >
                <path
                  fillRule="evenodd"
                  d="M8,9 C8,5.13400675 11.1340068,2 15,2 C18.8659932,2 22,5.13400675 22,9 C22,12.8659932 18.8659932,16 15,16 L13,16 L13,18 L11,18 L11,20 L9,20 L9,22 L2,22 L2,16.5857864 L8.14800517,10.4377813 C8.0499525,9.96846804 8,9.48730703 8,9 Z M11,14 L15,14 C17.7614237,14 20,11.7614237 20,9 C20,6.23857625 17.7614237,4 15,4 C12.2385763,4 10,6.23857625 10,9 C10,9.49863276 10.0726899,9.98638049 10.2140786,10.4528677 L10.3878889,11.0263246 L4,17.4142136 L4,20 L7,20 L7,18 L9,18 L9,16 L11,16 L11,14 Z M15,11 C13.8954305,11 13,10.1045695 13,9 C13,7.8954305 13.8954305,7 15,7 C16.1045695,7 17,7.8954305 17,9 C17,10.1045695 16.1045695,11 15,11 Z"
                />
              </svg>
              {providerMeta.name} — {t.apiStatus}
            </label>
            <div
              className={`p-4 rounded-3xl border-2 transition-all duration-300 shadow-sm space-y-3.5 ${
                hasActiveKey
                  ? 'bg-indigo-50/40 dark:bg-indigo-950/30 border-indigo-500/40'
                  : 'bg-white dark:bg-slate-800/60 border-slate-100 dark:border-slate-700/50'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-2.5 h-2.5 rounded-full ${
                      isKeyVerified
                        ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.5)]'
                        : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]'
                    }`}
                  />
                  <span
                    className={`text-[10px] font-black uppercase tracking-wider ${
                      isKeyVerified ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {isKeyVerified
                      ? (isPaidTier ? t.paidMode : t.tierFree || 'Free Tier')
                      : hasActiveKey
                        ? (t.verifyToUnlock || 'Verification Required')
                        : t.freeMode}
                  </span>
                </div>
                <div className="p-1.5 bg-slate-50 dark:bg-slate-900 rounded-lg">
                  {isKeyVerified ? (
                    <Unlock size={13} className="text-indigo-500" />
                  ) : (
                    <Lock size={13} className="text-slate-400" />
                  )}
                </div>
              </div>

              {(activeProviderId === 'google' || activeProviderId === 'gemma') && hasAiStudioBridge && (
                <button
                  type="button"
                  onClick={onConnectAiStudio}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black text-[10px] uppercase transition-all shadow-md"
                >
                  <Zap size={13} fill="currentColor" /> {t.connectAiStudio}
                </button>
              )}

              <div className="space-y-2.5">
                <div className="flex justify-between items-center px-0.5">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider">
                    {t.manualKeyLabel}
                  </label>
                  <a
                    href={providerMeta.apiKeyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[9px] font-bold text-indigo-500 hover:text-indigo-600 flex items-center gap-1 hover:underline"
                  >
                    {t.getApiKeyLink} <ExternalLink size={10} />
                  </a>
                </div>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={activeConfig.apiKey}
                    onChange={(e) => onUpdateProviderConfig(activeProviderId, { apiKey: e.target.value })}
                    placeholder={providerMeta.apiKeyPlaceholder}
                    className={`w-full bg-slate-50 dark:bg-slate-900/80 border-2 rounded-2xl py-3 pl-3.5 pr-11 text-[12px] font-mono outline-none focus:ring-4 transition-all ${
                      hasKeySaved
                        ? 'border-green-500/30 focus:border-green-500 focus:ring-green-500/10 text-green-700 dark:text-green-300'
                        : 'border-slate-100 dark:border-slate-700 focus:border-indigo-500 focus:ring-indigo-500/10 text-slate-700 dark:text-slate-200'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-500 p-1"
                  >
                    {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={onVerifyKey}
                    disabled={isVerifying || (!activeConfig.apiKey.trim() && !activeConfig.baseUrl?.trim() && !hasActiveKey)}
                    className={`flex-1 py-3 text-white rounded-2xl font-black text-[10px] uppercase flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-40 transition-all shadow ${
                      hasKeySaved
                        ? 'bg-green-600 hover:bg-green-700'
                        : 'bg-slate-900 dark:bg-indigo-600 hover:bg-black dark:hover:bg-indigo-500'
                    }`}
                  >
                    {isVerifying ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <ShieldCheck size={14} />
                    )}
                    {isVerifying ? t.checkKey : t.verifyBtn}
                  </button>
                  {(activeConfig.apiKey || hasActiveKey) && (
                    <button
                      type="button"
                      onClick={onClearKey}
                      className="px-3.5 py-3 bg-red-50 dark:bg-red-900/20 hover:bg-red-100 dark:hover:bg-red-900/40 text-red-600 dark:text-red-400 rounded-2xl transition-all"
                      title={t.removeKey}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>

                {verifyFeedback && (
                  <div
                    className={`p-2.5 rounded-xl text-[10px] font-bold flex items-start gap-2 ${
                      verifyFeedback.ok
                        ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200/60 dark:border-green-800/40'
                        : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border border-red-200/60 dark:border-red-800/40'
                    }`}
                  >
                    {verifyFeedback.ok ? (
                      <Check size={13} className="shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    )}
                    <span className="leading-snug break-words">{verifyFeedback.message}</span>
                  </div>
                )}

                {/* Free vs Paid Tier Toggle for Google & Gemma */}
                {providerMeta.supportsFreeTier && hasActiveKey && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 group relative">
                      <span className="text-[9px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                        {t.tierToggleLabel || 'API Key Type'}
                      </span>
                      <Info size={11} className="text-slate-400 cursor-help" />
                      <div className="absolute left-0 top-full mt-1.5 w-56 p-2.5 bg-slate-900 text-white text-[9px] rounded-xl shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50 pointer-events-none">
                        {t.tierWarningDesc}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className={`text-[9px] font-bold ${!isPaidTier ? 'text-amber-500' : 'text-slate-400'}`}>
                        {t.tierFree || 'Free Tier'}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isPaidTier}
                        disabled={!isKeyVerified}
                        title={!isKeyVerified ? (t.verifyBeforePaidTier || 'Verify your API key first') : undefined}
                        onClick={() => onUpdateProviderConfig(activeProviderId, { isPaidTier: !isPaidTier })}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                          isPaidTier ? 'bg-indigo-500' : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                            isPaidTier ? 'translate-x-5' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <span className={`text-[9px] font-bold ${isPaidTier ? 'text-indigo-500' : 'text-slate-400'}`}>
                        {t.tierPaid || 'Paid Tier'}
                      </span>
                    </div>
                    {!isKeyVerified && (
                      <p className="text-[9px] text-amber-600 dark:text-amber-400 leading-snug">
                        {t.verifyBeforePaidTier}
                      </p>
                    )}
                  </div>
                )}

                {/* Provider CORS / Endpoint Hint */}
                <p className="text-[9px] text-slate-500 dark:text-slate-400 leading-relaxed px-0.5">
                  {t[providerMeta.corsNoteKey]}
                </p>
              </div>
            </div>
          </div>

          {/* Model Selection */}
          <div className="space-y-3">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <Sliders size={12} /> {t.modelLabel}
            </label>
            <div className="grid grid-cols-1 gap-2">
              {providerModels.map((m) => {
                const locked = isModelLocked(m, activeConfig);
                const isSelected = !locked && !activeConfig.customModelId?.trim() && activeConfig.modelId === m.id;
                const isRecommended = isPaidTier ? m.recommended : m.recommendedFree;
                const desc = t[m.descriptionKey] || m.fallbackDesc;
                const priceTag =
                  providerMeta.supportsFreeTier && !isPaidTier && m.freeTierAvailable
                    ? t.freeCost || 'FREE'
                    : `$${m.inputPricePerM}/$${m.outputPricePerM}`;
                const lockLabel = !isKeyVerified
                  ? t.verifyToUnlock || 'Verification Required'
                  : t.tierPaid || 'Paid Tier';

                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={locked}
                    onClick={() => onUpdateProviderConfig(activeProviderId, { modelId: m.id, customModelId: '' })}
                    className={`p-3.5 rounded-2xl border-2 text-left transition-all relative overflow-hidden ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-50/30 dark:bg-indigo-900/15'
                        : isRecommended && !locked
                          ? 'border-emerald-500/40 hover:border-emerald-500 bg-emerald-50/10 dark:bg-emerald-900/10'
                          : 'border-slate-100 dark:border-slate-800 hover:border-slate-200 dark:hover:border-slate-700'
                    }`}
                  >
                    {locked && (
                      <div className="absolute inset-0 bg-white/70 dark:bg-slate-900/80 flex items-center justify-center backdrop-blur-[1.5px]">
                        <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100/95 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700 text-[9px] font-black uppercase text-slate-500 dark:text-slate-300 shadow-sm">
                          <Lock size={11} /> {lockLabel}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center flex-wrap gap-1.5">
                          <span
                            className={`text-[11px] font-black ${
                              isSelected ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {m.name}
                          </span>
                          {isRecommended && !locked && (
                            <span className="text-[8px] font-black bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5 rounded uppercase">
                              {t.recommended || 'Recommended'}
                            </span>
                          )}
                        </div>
                        <span className="block mt-1 text-[9px] font-medium text-slate-400 leading-snug">{desc}</span>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-[8px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                          {priceTag}
                        </span>
                        {isSelected && <Check size={12} className="text-indigo-500" />}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Translation Engine Options: Bilingual Mode & Smart Batch Size */}
          <div className="space-y-3">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <Layers size={12} /> {t.batchSizeLabel || 'Smart Batching & Output'}
            </label>
            <div className="bg-slate-50 dark:bg-slate-800/40 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-4">
              {/* Bilingual Toggle */}
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <span className="text-[10px] font-black text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <BookOpen size={12} className="text-indigo-500" />
                    {t.bilingualModeLabel || 'Bilingual EPUB'}
                  </span>
                  <p className="text-[9px] text-slate-400 leading-snug">
                    {t.bilingualModeDesc}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(settings.bilingualMode)}
                  onClick={() => onUpdateSettings({ ...settings, bilingualMode: !settings.bilingualMode })}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors mt-0.5 ${
                    settings.bilingualMode ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                      settings.bilingualMode ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Batch Size Selector */}
              <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">
                  {t.batchSizeLabel || 'Smart Batch Size'}
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { value: 2000, label: t.batchCompact || '2K' },
                    { value: 3800, label: t.batchBalanced || '3.8K' },
                    { value: 6000, label: t.batchLarge || '6K' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onUpdateSettings({ ...settings, smartBatchMaxChars: opt.value })}
                      className={`py-2 px-1.5 rounded-xl text-[9px] font-black transition-all border ${
                        batchChars === opt.value
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:border-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Collapsible Advanced: Custom Model ID & Custom Base URL / Proxy */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="w-full flex items-center justify-between py-2 text-[10px] font-black text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 uppercase tracking-widest"
            >
              <span className="flex items-center gap-1.5">
                <Link2 size={12} /> {t.advancedEndpoint || 'Advanced: Custom Model & Base URL'}
              </span>
              {showAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 p-3.5 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-100 dark:border-slate-700/50">
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">
                    {t.customModelLabel || 'Custom Model ID (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={activeConfig.customModelId || ''}
                    disabled={!providerMeta.supportsFreeTier && !isKeyVerified}
                    onChange={(e) => onUpdateProviderConfig(activeProviderId, { customModelId: e.target.value })}
                    placeholder={
                      !providerMeta.supportsFreeTier && !isKeyVerified
                        ? t.verifyToUnlock || 'Verification Required'
                        : t.customModelPlaceholder || 'e.g. gpt-4o, gemma3:27b'
                    }
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-[11px] font-mono outline-none focus:border-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                {providerMeta.supportsCustomBaseUrl && (
                  <div className="space-y-1.5">
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">
                      Base URL / Proxy
                    </label>
                    <input
                      type="url"
                      value={activeConfig.baseUrl || ''}
                      onChange={(e) => onUpdateProviderConfig(activeProviderId, { baseUrl: e.target.value })}
                      placeholder={providerMeta.defaultBaseUrl || 'http://localhost:11434/v1'}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-[11px] font-mono outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
};
