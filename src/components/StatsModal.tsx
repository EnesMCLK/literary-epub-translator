import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AIProviderId,
  BookStats,
  BookStrategy,
  getModelsForProvider,
  GlossaryEntry,
  isModelLocked,
  PROVIDERS,
  ProviderUserConfig,
  UILanguage,
} from '../design';
import {
  BarChart3, Clock, Check, X, AlertCircle, BookOpen,
  AlignLeft, Gauge, Zap, BrainCircuit, RefreshCw, MessageSquare,
  Plus, Trash2, ListChecks, Layers, Sparkles
} from 'lucide-react';
import { STRINGS_UI } from '../lang/ui';
import { calculateDynamicStats, formatDuration } from '../utils/statsCalculator';

interface StatsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  stats: BookStats | null;
  strategy?: BookStrategy;
  uiLang: UILanguage;
  targetLang?: string;
  providerId: AIProviderId;
  providerConfig: ProviderUserConfig;
  modelId: string;
  customModelId?: string;
  hasActiveKey: boolean;
  isPaidTier: boolean;
  bilingualMode: boolean;
  onToggleBilingual: (val: boolean) => void;
  selectedChapterPaths: string[];
  onChangeSelectedChapters: (paths: string[]) => void;
  onModelChange: (modelId: string) => void;
  onUpdateGlossary: (glossary: GlossaryEntry[]) => void;
  onRegenerateAnalysis: (feedback: string) => void;
  isAnalyzing: boolean;
}

export const StatsModal: React.FC<StatsModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  stats,
  strategy,
  uiLang,
  targetLang,
  providerId,
  providerConfig,
  modelId,
  customModelId,
  hasActiveKey,
  isPaidTier,
  bilingualMode,
  onToggleBilingual,
  selectedChapterPaths,
  onChangeSelectedChapters,
  onModelChange,
  onUpdateGlossary,
  onRegenerateAnalysis,
  isAnalyzing,
}) => {
  const [activeTab, setActiveTab] = useState<'analysis' | 'stats' | 'chapters'>('analysis');
  const [feedback, setFeedback] = useState('');
  const [newSource, setNewSource] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newType, setNewType] = useState<GlossaryEntry['type']>('character');

  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  // Sync native <dialog> modal state per Modern Web Guidance
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && stats) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, stats]);

  // Progressive light-dismiss fallback for browsers lacking <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && !isAnalyzing) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [isAnalyzing]);

  if (!isOpen || !stats) return null;

  const t = STRINGS_UI[uiLang] || STRINGS_UI.en;
  const fmt = (n: number) => n.toLocaleString(uiLang === 'tr' ? 'tr-TR' : 'en-US');

  const effectiveModelId = customModelId?.trim() || modelId;
  const providerMeta = PROVIDERS[providerId];
  const providerModels = getModelsForProvider(providerId);

  const dynamicStats = calculateDynamicStats(
    stats,
    targetLang,
    effectiveModelId,
    hasActiveKey,
    isPaidTier,
    t.freeCost || 'FREE',
    providerId
  );

  if (!dynamicStats) return null;

  const {
    dynamicEstimatedTokens,
    dynamicDurationFree,
    dynamicDurationFreeMax,
    isFastTier,
    isFreePricing,
    durationDisplay,
    costDisplay,
    batchesCount,
    segmentsCount,
  } = dynamicStats;

  const isHighLoad = !isFastTier && dynamicDurationFree > 15;
  const chapters = stats.chapters || [];
  const allPaths = chapters.map((c) => c.path);
  const effectiveSelectedSet =
    selectedChapterPaths.length > 0 ? new Set(selectedChapterPaths) : new Set(allPaths);

  const handleToggleChapter = (path: string) => {
    const next = new Set(effectiveSelectedSet);
    if (next.has(path)) {
      if (next.size > 1) next.delete(path);
    } else {
      next.add(path);
    }
    onChangeSelectedChapters(Array.from(next));
  };

  const handleAddGlossaryEntry = () => {
    if (!newSource.trim() || !newTarget.trim()) return;
    const current = strategy?.glossary || [];
    onUpdateGlossary([
      ...current,
      { source: newSource.trim(), target: newTarget.trim(), type: newType },
    ]);
    setNewSource('');
    setNewTarget('');
  };

  const handleRemoveGlossaryEntry = (idx: number) => {
    const current = strategy?.glossary || [];
    onUpdateGlossary(current.filter((_, i) => i !== idx));
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        if (isAnalyzing) {
          e.preventDefault();
        }
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        if (!isAnalyzing) onClose();
      }}
      className="open:flex flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-[95vw] md:w-full max-w-3xl rounded-[2rem] md:rounded-[2.5rem] border border-slate-200 dark:border-slate-800 shadow-[0_40px_120px_rgba(0,0,0,0.5)] relative overflow-hidden max-h-[90vh] p-0 m-auto backdrop:bg-slate-950/80 backdrop:backdrop-blur-xl animate-fade-scale"
    >
      <h1 id={headingId} className="sr-only">
        {t.statsTitle || 'Analysis & Statistics'}
      </h1>

      {/* Header with 3 Tabs */}
      <div className="flex flex-col md:flex-row justify-between items-center p-5 md:p-7 pb-0 shrink-0 relative z-10 gap-3">
        <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl w-full md:w-auto overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('analysis')}
            className={`flex-1 md:flex-none px-3.5 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === 'analysis'
                ? 'bg-white dark:bg-slate-700 shadow-md text-indigo-600 dark:text-indigo-400'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <BrainCircuit size={14} /> {t.statsTabAnalysis || 'AI STRATEGY'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stats')}
            className={`flex-1 md:flex-none px-3.5 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === 'stats'
                ? 'bg-white dark:bg-slate-700 shadow-md text-indigo-600 dark:text-indigo-400'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <BarChart3 size={14} /> {t.statsTabStats || 'STATISTICS'}
          </button>
          {chapters.length > 1 && (
            <button
              type="button"
              onClick={() => setActiveTab('chapters')}
              className={`flex-1 md:flex-none px-3.5 md:px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeTab === 'chapters'
                  ? 'bg-white dark:bg-slate-700 shadow-md text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              <ListChecks size={14} /> {t.statsTabChapters || 'CHAPTERS'} ({effectiveSelectedSet.size})
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isAnalyzing}
          aria-label="Close modal"
          className="p-2 md:p-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-2xl transition-all text-slate-400 absolute top-4 right-4 md:static"
        >
          <X size={20} />
        </button>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-5 md:p-7 pt-5 relative z-10 min-h-0">
        {activeTab === 'analysis' && (
          <div className="space-y-5 flex flex-col">
            {strategy ? (
              <div className="space-y-4">
                {strategy.isFallback && (
                  <div className="p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/50 rounded-xl flex items-center gap-3">
                    <div className="p-1.5 bg-amber-100 dark:bg-amber-800 rounded-lg text-amber-600 dark:text-amber-400">
                      <AlertCircle size={16} />
                    </div>
                    <div className="flex-1">
                      <p className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
                        {t.analysisQuotaExceededTitle}
                      </p>
                      <p className="text-[10px] text-amber-600/80 dark:text-amber-400/80">
                        {t.analysisQuotaExceededDesc}
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-1">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">
                      {t.analysisGenre}
                    </span>
                    <p className="font-bold text-sm text-slate-800 dark:text-slate-200">{strategy.genre_translated}</p>
                  </div>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-1">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">
                      {t.analysisTone}
                    </span>
                    <p className="font-bold text-sm text-slate-800 dark:text-slate-200">{strategy.tone_translated}</p>
                  </div>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-1">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">
                      {t.analysisStyle}
                    </span>
                    <p className="font-bold text-sm text-slate-800 dark:text-slate-200">
                      {strategy.author_style_translated}
                    </p>
                  </div>
                  <div className="col-span-1 md:col-span-3 p-4 bg-indigo-50 dark:bg-indigo-900/10 rounded-2xl border border-indigo-100 dark:border-indigo-500/20 space-y-1.5">
                    <span className="text-[9px] font-black text-indigo-400 uppercase tracking-widest block">
                      {t.analysisStrategy}
                    </span>
                    <p className="text-xs md:text-sm font-medium text-indigo-900 dark:text-indigo-100 leading-relaxed italic serif">
                      "{strategy.strategy_translated}"
                    </p>
                    {strategy.register_note && (
                      <p className="text-[10px] text-indigo-700/75 dark:text-indigo-300/75 pt-1">
                        <strong className="uppercase">{t.registerNoteLabel || 'Register'}:</strong> {strategy.register_note}
                      </p>
                    )}
                  </div>
                </div>

                {/* Interactive Glossary Editor */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                      <Sparkles size={12} className="text-indigo-500" />
                      {t.glossaryTitle || 'Character & Term Glossary'} ({strategy.glossary?.length || 0})
                    </span>
                  </div>

                  {strategy.glossary && strategy.glossary.length > 0 ? (
                    <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto custom-scrollbar pr-1">
                      {strategy.glossary.map((entry, idx) => (
                        <div
                          key={`${entry.source}-${idx}`}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px]"
                        >
                          <span className="font-bold text-slate-700 dark:text-slate-200">{entry.source}</span>
                          <span className="text-indigo-500 font-black">→</span>
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">{entry.target}</span>
                          <span className="text-[8px] uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-400">
                            {entry.type}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveGlossaryEntry(idx)}
                            aria-label={`Remove ${entry.source}`}
                            className="text-slate-400 hover:text-red-500 ml-0.5"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 italic">{t.glossaryEmpty}</p>
                  )}

                  {/* Add Custom Glossary Entry */}
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <input
                      type="text"
                      value={newSource}
                      onChange={(e) => setNewSource(e.target.value)}
                      placeholder={t.glossarySourcePlaceholder || 'Source term'}
                      className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none focus:border-indigo-500"
                    />
                    <input
                      type="text"
                      value={newTarget}
                      onChange={(e) => setNewTarget(e.target.value)}
                      placeholder={t.glossaryTargetPlaceholder || 'Target rendering'}
                      className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none focus:border-indigo-500"
                    />
                    <select
                      value={newType}
                      onChange={(e) => setNewType(e.target.value as GlossaryEntry['type'])}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold outline-none"
                    >
                      <option value="character">character</option>
                      <option value="place">place</option>
                      <option value="term">term</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleAddGlossaryEntry}
                      disabled={!newSource.trim() || !newTarget.trim()}
                      className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-40"
                    >
                      <Plus size={13} /> {t.glossaryAdd || 'Add'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center text-slate-400 italic">{t.noAnalysisData}</div>
            )}

            {/* Feedback & Regenerate */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <MessageSquare size={12} /> {t.feedbackLabel}
              </label>
              <div className="flex flex-col md:flex-row gap-2">
                <input
                  type="text"
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder={t.feedbackPlaceholder}
                  className="flex-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm focus:border-indigo-500 outline-none"
                  disabled={isAnalyzing}
                />
                <button
                  type="button"
                  onClick={() => onRegenerateAnalysis(feedback)}
                  disabled={isAnalyzing}
                  className="bg-slate-900 dark:bg-indigo-600 text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase hover:bg-black dark:hover:bg-indigo-500 transition-all flex items-center justify-center gap-2 disabled:opacity-50 shrink-0"
                >
                  <RefreshCw size={14} className={isAnalyzing ? 'animate-spin' : ''} />
                  {t.regenerateBtn}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'stats' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center gap-1 text-center">
                <BookOpen size={17} className="text-slate-400 mb-0.5" />
                <span className="text-base md:text-lg font-black text-slate-700 dark:text-slate-200">
                  {fmt(stats.totalWords)}
                </span>
                <span className="text-[8px] md:text-[9px] font-black uppercase text-slate-400 tracking-wider">
                  {t.statWords}
                </span>
              </div>
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center gap-1 text-center">
                <AlignLeft size={17} className="text-slate-400 mb-0.5" />
                <span className="text-base md:text-lg font-black text-slate-700 dark:text-slate-200">
                  {fmt(stats.totalChars)}
                </span>
                <span className="text-[8px] md:text-[9px] font-black uppercase text-slate-400 tracking-wider">
                  {t.statChars}
                </span>
              </div>
              <div className="p-3.5 bg-indigo-50/50 dark:bg-indigo-900/15 rounded-2xl border border-indigo-100 dark:border-indigo-800/30 flex flex-col items-center justify-center gap-1 text-center">
                <Layers size={17} className="text-indigo-500 mb-0.5" />
                <span className="text-base md:text-lg font-black text-indigo-700 dark:text-indigo-300">
                  {fmt(batchesCount)}
                </span>
                <span className="text-[8px] font-bold text-indigo-500/80 -mt-1">
                  ({fmt(segmentsCount)} {t.leafSegments || 'segments'})
                </span>
                <span className="text-[8px] md:text-[9px] font-black uppercase text-indigo-400 tracking-wider">
                  {t.smartBatches || 'Smart Batches'}
                </span>
              </div>
              <div
                className={`p-3.5 rounded-2xl border flex flex-col items-center justify-center gap-1 text-center ${
                  isFastTier
                    ? 'bg-green-50 dark:bg-green-900/10 border-green-200 dark:border-green-800/30'
                    : 'bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-800/30'
                }`}
              >
                <Clock size={17} className={isFastTier ? 'text-green-500 mb-0.5' : 'text-amber-500 mb-0.5'} />
                <span
                  className={`text-base md:text-lg font-black ${
                    isFastTier ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {durationDisplay}
                </span>
                {!isFastTier && dynamicDurationFreeMax && (
                  <span className="text-[8px] font-bold text-amber-500/80 -mt-1">
                    {t.statDurationMaxLabel || 'max'} ~{formatDuration(dynamicDurationFreeMax)}
                  </span>
                )}
                <span
                  className={`text-[8px] md:text-[9px] font-black uppercase tracking-wider ${
                    isFastTier ? 'text-green-500/70' : 'text-amber-500/70'
                  }`}
                >
                  {t.statDuration}
                </span>
              </div>
            </div>

            {/* Provider / Model & Cost Card */}
            <div className="p-4 md:p-5 rounded-2xl bg-indigo-50 dark:bg-indigo-900/10 border border-indigo-200 dark:border-indigo-700/30 flex flex-col md:flex-row gap-4 items-center justify-between">
              <div className="flex items-center gap-3 w-full md:w-auto">
                <div className="p-2.5 bg-indigo-100 dark:bg-indigo-900/30 rounded-xl text-indigo-600">
                  <Zap size={20} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center flex-wrap gap-2">
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-indigo-600 text-white">
                      {providerMeta.shortName}
                    </span>
                    {!customModelId?.trim() ? (
                      <select
                        value={modelId}
                        onChange={(e) => onModelChange(e.target.value)}
                        className="bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-700/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold rounded-lg px-2 py-1 outline-none"
                      >
                        {providerModels.map((m) => (
                          <option
                            key={m.id}
                            value={m.id}
                            disabled={isModelLocked(m, providerConfig)}
                          >
                            {m.name} {isModelLocked(m, providerConfig) ? '🔒' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-xs font-mono font-bold text-indigo-700 dark:text-indigo-300">
                        {customModelId}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-indigo-200/60 dark:bg-indigo-800/60 text-[9px] font-black text-indigo-700 dark:text-indigo-300">
                      {isFreePricing ? t.freeCost || 'FREE' : 'PRO'}
                    </span>
                  </div>
                  <p className="text-xs text-indigo-800/80 dark:text-indigo-200/70 mt-1.5">
                    {t.estimatedTokens}: <strong>{fmt(dynamicEstimatedTokens)}</strong>
                  </p>
                  {providerId === 'anthropic' && (
                    <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                      ⚡ {t.promptCachingActive}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-right w-full md:w-auto flex flex-row md:flex-col justify-between md:justify-end items-center md:items-end">
                <span className="text-[9px] font-black uppercase text-indigo-500/70 tracking-wider md:hidden">
                  {t.estimatedCost}
                </span>
                <div>
                  <span className="text-2xl font-black text-indigo-700 dark:text-indigo-400">{costDisplay}</span>
                  <span className="hidden md:block text-[9px] font-black uppercase text-indigo-500/70 tracking-wider">
                    {t.estimatedCost}
                  </span>
                </div>
              </div>
            </div>

            {/* Bilingual Mode Quick Toggle */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-4">
              <div>
                <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Gauge size={14} className="text-indigo-500" /> {t.bilingualModeLabel || 'Bilingual EPUB'}
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{t.bilingualModeDesc}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={bilingualMode}
                onClick={() => onToggleBilingual(!bilingualMode)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  bilingualMode ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    bilingualMode ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {isHighLoad && (
              <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-700/30 flex gap-3 items-start">
                <AlertCircle size={18} className="text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="font-bold text-amber-700 dark:text-amber-400 text-xs uppercase">{t.statHighLoadTitle}</h4>
                  <p className="text-xs text-amber-800/80 dark:text-amber-200/70 leading-relaxed">{t.statHighLoadDesc}</p>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'chapters' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                {(t.chaptersSelectedCount || '{0} / {1} chapters selected')
                  .replace('{0}', effectiveSelectedSet.size.toString())
                  .replace('{1}', chapters.length.toString())}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onChangeSelectedChapters([])}
                  className="px-3 py-1.5 rounded-lg text-[10px] font-black uppercase bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300"
                >
                  {t.selectAllChapters || 'Select All'}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSelectedChapters(chapters.length > 0 ? [chapters[0].path] : [])}
                  className="px-3 py-1.5 rounded-lg text-[10px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-500"
                >
                  {t.deselectAllChapters || 'First Only'}
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-72 overflow-y-auto custom-scrollbar pr-1">
              {chapters.map((ch) => {
                const checked = effectiveSelectedSet.has(ch.path);
                return (
                  <label
                    key={ch.path}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                      checked
                        ? 'border-indigo-300 dark:border-indigo-700/60 bg-indigo-50/40 dark:bg-indigo-950/30'
                        : 'border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 opacity-60'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleChapter(ch.path)}
                        className="w-4 h-4 rounded accent-indigo-600 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">{ch.title}</p>
                        <p className="text-[10px] text-slate-400 font-mono truncate">{ch.path}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 text-[10px] font-mono text-slate-500">
                      <span className="font-bold">{fmt(ch.wordCount)}</span> w · {ch.segmentCount} seg
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="p-4 md:p-6 border-t border-slate-100 dark:border-slate-800 relative z-10 flex gap-3 shrink-0">
        <button
          type="button"
          onClick={onClose}
          disabled={isAnalyzing}
          className="flex-1 py-3 md:py-3.5 rounded-2xl font-black text-[10px] md:text-xs uppercase bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
        >
          {t.statCancel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={isAnalyzing}
          className="flex-1 py-3 md:py-3.5 rounded-2xl font-black text-[10px] md:text-xs uppercase bg-indigo-600 text-white hover:bg-indigo-700 shadow-lg shadow-indigo-500/30 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <span className="truncate">{t.statProceed}</span> <Check size={16} className="shrink-0" />
        </button>
      </div>
    </dialog>
  );
};
