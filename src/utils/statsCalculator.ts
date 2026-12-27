import { AIProviderId, BookStats } from '../types/ai';
import { findModelConfig, PROVIDERS } from '../config/providers';

export interface DynamicStats {
  dynamicEstimatedTokens: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  dynamicDurationFree: number;
  dynamicDurationPro: number;
  dynamicDurationFreeMax: number;
  duration: number;
  dynamicCost: number;
  isFastTier: boolean;
  isFreePricing: boolean;
  durationDisplay: string;
  costDisplay: string;
  batchesCount: number;
  segmentsCount: number;
}

export const formatDuration = (minutes: number): string => {
  const safeMin = Math.max(1, Math.round(minutes));
  if (safeMin < 60) return `${safeMin}m`;
  const h = Math.floor(safeMin / 60);
  const m = safeMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
};

function getTargetLanguageTokenRatio(targetLang: string | undefined): number {
  const normalized = (targetLang || '').toLowerCase();
  if (normalized === 'tr' || normalized === 'turkish') return 2.3;
  if (normalized === 'en' || normalized === 'english') return 1.35;
  if (['fr', 'french', 'de', 'german', 'es', 'spanish', 'it', 'italian', 'pt', 'portuguese', 'nl', 'dutch', 'pl', 'polish'].includes(normalized)) {
    return 1.55;
  }
  if (['ru', 'russian', 'ar', 'arabic', 'hi', 'hindi', 'vi', 'vietnamese'].includes(normalized)) {
    return 2.0;
  }
  if (['zh', 'chinese', 'ja', 'japanese', 'ko', 'korean'].includes(normalized)) {
    return 2.4;
  }
  return 1.8;
}

export function calculateDynamicStats(
  stats: BookStats | null,
  targetLang: string | undefined,
  modelId: string | undefined,
  hasKey: boolean,
  isPaidTier: boolean,
  freeCostText: string = 'FREE',
  providerId: AIProviderId = 'google'
): DynamicStats | null {
  if (!stats) return null;

  const provider = PROVIDERS[providerId];
  const modelCfg = findModelConfig(modelId, providerId);

  const langRatio = getTargetLanguageTokenRatio(targetLang);
  const batchesCount = Math.max(1, stats.estimatedChunks);
  const segmentsCount = Math.max(batchesCount, stats.estimatedSegments || stats.estimatedChunks);

  // System prompt + glossary + XML batch wrapper per Smart Batch (~650 tokens)
  const systemTokensPerBatch = 650;
  const contentInputTokens = Math.ceil(stats.totalWords * 1.45);
  const estimatedInputTokens = contentInputTokens + batchesCount * systemTokensPerBatch;
  const estimatedOutputTokens = Math.ceil(stats.totalWords * langRatio);
  const dynamicEstimatedTokens = estimatedInputTokens + estimatedOutputTokens;

  const rpmPaid = modelCfg?.rpmPaid ?? 180;
  const tpmPaid = modelCfg?.tpmPaid ?? 2_000_000;
  const rpmFree = modelCfg?.rpmFree ?? 15;
  const tpmFree = modelCfg?.tpmFree ?? 1_000_000;

  const inputPricePerM = modelCfg?.inputPricePerM ?? 0.30;
  const outputPricePerM = modelCfg?.outputPricePerM ?? 2.50;

  // Smart Batching dramatically cuts RPM bottlenecks!
  // Estimate ~4-6s wall latency per paid batch at concurrency 4, or RPM/TPM cap
  const durationFreeByRPM = Math.ceil(batchesCount / rpmFree);
  const durationFreeByTPM = Math.ceil(dynamicEstimatedTokens / tpmFree);
  const dynamicDurationFree = Math.max(1, durationFreeByRPM, durationFreeByTPM);
  const dynamicDurationFreeMax = Math.max(dynamicDurationFree, Math.ceil((batchesCount * 16) / 60));

  const effectivePaidRpm = Math.min(rpmPaid, 45); // Realistic wall-clock throughput with concurrency 4
  const durationProByRPM = Math.ceil(batchesCount / effectivePaidRpm);
  const durationProByTPM = Math.ceil(dynamicEstimatedTokens / tpmPaid);
  const dynamicDurationPro = Math.max(1, durationProByRPM, durationProByTPM);

  const supportsFree = provider.supportsFreeTier && (modelCfg?.freeTierAvailable ?? false);
  const isFastTier = !supportsFree || (hasKey && isPaidTier);
  const isFreePricing = supportsFree && !isPaidTier;

  const duration = isFastTier ? dynamicDurationPro : dynamicDurationFree;
  const durationDisplay = `~${formatDuration(duration)}`;

  // Anthropic prompt caching discounts repeated system instruction by ~80% on input overhead
  const effectiveInputTokens =
    providerId === 'anthropic'
      ? contentInputTokens + Math.ceil(batchesCount * systemTokensPerBatch * 0.2)
      : estimatedInputTokens;

  const dynamicCost =
    (effectiveInputTokens / 1_000_000) * inputPricePerM +
    (estimatedOutputTokens / 1_000_000) * outputPricePerM;

  const costDisplay = isFreePricing
    ? freeCostText
    : dynamicCost < 0.01
      ? `<$0.01`
      : `$${dynamicCost.toFixed(3)}`;

  return {
    dynamicEstimatedTokens,
    estimatedInputTokens,
    estimatedOutputTokens,
    dynamicDurationFree,
    dynamicDurationPro,
    dynamicDurationFreeMax,
    duration,
    dynamicCost,
    isFastTier,
    isFreePricing,
    durationDisplay,
    costDisplay,
    batchesCount,
    segmentsCount,
  };
}
