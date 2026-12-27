import JSZip from 'jszip';
import {
  BookStats,
  BookStrategy,
  ChapterInfo,
  LANG_LABEL_TO_CODE,
  LogEntry,
  ResumeInfo,
  TranslationSettings,
  UsageStats,
} from '../design';
import { getProviderApiKey, PROVIDERS } from '../config/providers';
import { STRINGS_LOGS } from '../lang/logs';
import { AIProviderError } from './aiProvider';
import {
  BatchSegmentInput,
  buildSmartBatches,
  ContextPair,
  DEFAULT_SMART_BATCH_MAX_CHARS,
  DEFAULT_SMART_BATCH_MAX_ITEMS,
} from './batcher';
import {
  applyBilingualRendering,
  detectEpub3NavHref,
  extractChapterTitle,
  extractLeafTranslatableNodes,
  extractSampleProse,
  findDublinCoreElement,
  parseXhtmlDocument,
  serializeXhtmlDocument,
  setElementHtmlSafely,
  updateOpfLanguage,
} from './epubDom';
import { LiteraryTranslator } from './translationEngine';
import { calculateDynamicStats } from '../utils/statsCalculator';

export interface TranslationProgress {
  currentFile: number;
  totalFiles: number;
  currentPercent: number;
  status: 'idle' | 'processing' | 'completed' | 'error' | 'analyzing' | 'resuming' | 'waiting' | 'partial' | 'failed';
  logs: LogEntry[];
  etaSeconds?: number;
  strategy?: BookStrategy;
  usage?: UsageStats;
  wordsPerSecond?: number;
  tokensPerSecond?: number;
  totalProcessedWords?: number;
  lastZipPathIndex?: number;
  lastNodeIndex?: number;
  translatedNodes?: Record<string, string[]>;
  totalProcessedSentences?: number;
  waitCountdown?: number;
}

export interface EpubStructure {
  opfPath: string;
  opfFolder: string;
  processList: string[];
  metadata: {
    title: string;
    creator: string;
    description: string;
  };
  ncxPath?: string;
  navPath?: string;
}

function getLogStr(uiLang: string, key: string): string {
  const bundle = STRINGS_LOGS[uiLang] || STRINGS_LOGS.en;
  return bundle[key] || STRINGS_LOGS.en[key] || key;
}

export function countSentences(text: string): number {
  if (!text || !text.trim()) return 0;
  const cleanText = text.replace(/<[^>]*>/g, ' ').trim();
  if (cleanText.length === 0) return 0;
  const matches = cleanText.match(/[.!?。！？]+/g);
  return matches ? matches.length : 1;
}

export function resolveRelativePath(basePath: string, relativePath: string): string {
  if (!basePath) return relativePath.replace(/^\/+/, '');
  const stack = basePath.split('/').filter(Boolean);
  const parts = relativePath.split('/');
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

export async function parseEpubStructure(epubZip: JSZip, uiLang: string = 'en'): Promise<EpubStructure> {
  const parser = new DOMParser();

  // 1. Detect OPF rootfile from META-INF/container.xml
  const containerXml = await epubZip.file('META-INF/container.xml')?.async('string');
  if (!containerXml) {
    throw new Error(getLogStr(uiLang, 'error_container_xml_missing') || 'META-INF/container.xml not found. Invalid EPUB.');
  }

  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  if (containerDoc.querySelector('parsererror')) {
    throw new Error(getLogStr(uiLang, 'error_container_xml_parse') || 'Failed to parse container.xml.');
  }

  const rootfile = containerDoc.querySelector('rootfile');
  const opfPath = rootfile?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error(getLogStr(uiLang, 'error_opf_path_missing') || 'OPF path not found in container.xml.');
  }

  // 2. Parse OPF Manifest & Spine
  const opfContent = await epubZip.file(opfPath)?.async('string');
  if (!opfContent) {
    const msg = getLogStr(uiLang, 'error_opf_file_missing') || 'OPF file not found: {0}';
    throw new Error(msg.replace('{0}', opfPath));
  }

  const opfDoc = parser.parseFromString(opfContent, 'application/xml');
  if (opfDoc.querySelector('parsererror')) {
    throw new Error(getLogStr(uiLang, 'error_opf_parse') || 'Failed to parse OPF file.');
  }

  const opfFolder = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/')) : '';

  const metadata = {
    title: findDublinCoreElement(opfDoc, 'title')?.textContent?.trim() || 'Untitled',
    creator: findDublinCoreElement(opfDoc, 'creator')?.textContent?.trim() || 'Unknown',
    description: findDublinCoreElement(opfDoc, 'description')?.textContent?.trim() || '',
  };

  const manifestItems = Array.from(opfDoc.querySelectorAll('manifest > item'));
  const idToHref: Record<string, string> = {};
  manifestItems.forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      idToHref[id] = href;
    }
  });

  // 3. Spine reading order
  const spineItems = Array.from(opfDoc.querySelectorAll('spine > itemref'));
  if (spineItems.length === 0) {
    throw new Error(getLogStr(uiLang, 'error_spine_missing') || 'No reading order (spine) found in OPF.');
  }

  // EPUB 2 NCX TOC
  const tocId = opfDoc.querySelector('spine')?.getAttribute('toc');
  let ncxPath: string | undefined;
  if (tocId && idToHref[tocId]) {
    const resolvedNcx = resolveRelativePath(opfFolder, decodeURIComponent(idToHref[tocId]));
    if (epubZip.file(resolvedNcx)) {
      ncxPath = resolvedNcx;
    }
  }

  // EPUB 3 Navigation Document TOC (<item properties="nav">)
  let navPath: string | undefined;
  const navHref = detectEpub3NavHref(opfDoc);
  if (navHref) {
    const resolvedNav = resolveRelativePath(opfFolder, decodeURIComponent(navHref));
    if (epubZip.file(resolvedNav)) {
      navPath = resolvedNav;
    }
  }

  // 4. Resolve spine paths
  const processList = spineItems
    .map((item) => {
      const idref = item.getAttribute('idref');
      if (!idref) return null;
      const href = idToHref[idref];
      if (!href) return null;
      return resolveRelativePath(opfFolder, decodeURIComponent(href));
    })
    .filter((p): p is string => p !== null && epubZip.file(p) !== null);

  if (processList.length === 0) {
    throw new Error(getLogStr(uiLang, 'error_no_html_files') || 'No valid HTML/XHTML files found to process.');
  }

  return {
    opfPath,
    opfFolder,
    processList,
    metadata,
    ncxPath,
    navPath,
  };
}

/**
 * Calculates accurate book metrics using the Leaf-Node DOM selector and Smart Batching packer.
 * Eliminates double-counting of nested containers and provides chapter-level breakdown.
 */
export async function calculateEpubStats(
  file: File,
  targetTags: string[],
  settings?: Partial<TranslationSettings>
): Promise<BookStats> {
  const epubBuffer = await file.arrayBuffer();
  const epubZip = await new JSZip().loadAsync(epubBuffer);

  const { processList } = await parseEpubStructure(epubZip, settings?.uiLang || 'en');
  const maxChars = settings?.smartBatchMaxChars || DEFAULT_SMART_BATCH_MAX_CHARS;

  let totalChars = 0;
  let totalWords = 0;
  let totalSentences = 0;
  let totalLeafSegments = 0;
  let totalSmartBatches = 0;
  const fileSentenceCounts: number[] = [];
  const chapters: ChapterInfo[] = [];

  for (let i = 0; i < processList.length; i++) {
    const path = processList[i];
    const content = await epubZip.file(path)?.async('string');
    if (!content) {
      fileSentenceCounts.push(0);
      continue;
    }

    const parsed = parseXhtmlDocument(content);
    const leafNodes = extractLeafTranslatableNodes(parsed.doc, targetTags, parsed.isXml);
    const title = extractChapterTitle(parsed.doc, path);

    let fileWords = 0;
    let fileSentences = 0;
    const segmentInputs: BatchSegmentInput[] = [];

    leafNodes.forEach((node, idx) => {
      const html = node.innerHTML.trim();
      const plain = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!plain) return;

      totalChars += plain.length;
      const words = plain.split(/\s+/).filter(Boolean).length;
      fileWords += words;

      const sents = countSentences(plain);
      fileSentences += sents;

      segmentInputs.push({ nodeIndex: idx, html, sentences: sents });
    });

    const batches = buildSmartBatches(segmentInputs, maxChars, DEFAULT_SMART_BATCH_MAX_ITEMS);

    totalWords += fileWords;
    totalSentences += fileSentences;
    totalLeafSegments += segmentInputs.length;
    totalSmartBatches += batches.length;
    fileSentenceCounts.push(fileSentences);

    chapters.push({
      index: i,
      path,
      title,
      wordCount: fileWords,
      segmentCount: segmentInputs.length,
      sentenceCount: fileSentences,
    });

    if (i % 10 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const baseStats: BookStats = {
    totalChars,
    totalWords,
    totalSentences,
    estimatedTokens: Math.ceil(totalChars / 3.5),
    estimatedSegments: totalLeafSegments,
    estimatedChunks: Math.max(1, totalSmartBatches),
    estimatedDurationFree: 1,
    estimatedDurationFreeMax: 1,
    estimatedDurationPro: 1,
    fileSentenceCounts,
    chapters,
  };

  const dyn = calculateDynamicStats(
    baseStats,
    settings?.targetLanguage,
    settings?.customModelId || settings?.modelId,
    Boolean(settings?.hasPaidKey),
    Boolean(settings?.isPaidTier),
    'FREE',
    settings?.providerId || 'google'
  );

  if (dyn) {
    baseStats.estimatedTokens = dyn.dynamicEstimatedTokens;
    baseStats.estimatedDurationFree = dyn.dynamicDurationFree;
    baseStats.estimatedDurationFreeMax = dyn.dynamicDurationFreeMax;
    baseStats.estimatedDurationPro = dyn.dynamicDurationPro;
    baseStats.estimatedCost = dyn.dynamicCost;
  }

  return baseStats;
}

/**
 * Extracts real prose excerpts + metadata and runs AI Literary Analysis + Glossary generation.
 */
export async function analyzeEpubOnly(
  file: File,
  settings: TranslationSettings,
  feedback?: string,
  onLog?: (msg: string, type: 'info' | 'warning' | 'error' | 'success') => void
): Promise<BookStrategy> {
  const translator = new LiteraryTranslator({
    providerId: settings.providerId,
    modelId: settings.modelId,
    customModelId: settings.customModelId,
    apiKey: getProviderApiKey(settings.providerId),
    baseUrl: settings.baseUrl,
    temperature: settings.temperature,
    sourceLanguage: settings.sourceLanguage,
    targetLanguage: settings.targetLanguage,
    isPaidTier: settings.isPaidTier,
  });

  const epubBuffer = await file.arrayBuffer();
  const epubZip = await new JSZip().loadAsync(epubBuffer);

  const { metadata, processList } = await parseEpubStructure(epubZip, settings.uiLang);
  const sampleText = await extractSampleProse(epubZip, processList, settings.targetTags, 3500);

  return translator.analyzeBook(metadata, sampleText, settings.uiLang, feedback, onLog);
}

/**
 * Translates an EPUB end-to-end with:
 * - Leaf-block DOM selection (zero detached nodes, zero double translation)
 * - Smart Multi-Segment Batching + Sliding Context Window (10x-15x faster, 70-85% fewer prompt tokens)
 * - Strict XHTML parsing/serialization + EPUB 2 NCX & EPUB 3 Nav TOC + <dc:language> update
 * - Optional Bilingual (dual-language) EPUB layout & chapter subset selection
 * - IndexedDB Translation Memory & resumable checkpointing
 */
export async function processEpub(
  file: File,
  settings: TranslationSettings,
  onProgress: (progress: TranslationProgress) => void,
  signal: AbortSignal,
  resumeFrom?: ResumeInfo,
  precomputedStrategy?: BookStrategy,
  precomputedStats?: BookStats,
  translatorOverride?: LiteraryTranslator
): Promise<{ epubBlob: Blob }> {
  const ui = settings.uiLang;
  const providerMeta = PROVIDERS[settings.providerId];
  const isFreeTier = providerMeta.supportsFreeTier && !settings.isPaidTier;

  const translator =
    translatorOverride ||
    new LiteraryTranslator({
      providerId: settings.providerId,
      modelId: settings.modelId,
      customModelId: settings.customModelId,
      apiKey: getProviderApiKey(settings.providerId),
      baseUrl: settings.baseUrl,
      temperature: settings.temperature,
      sourceLanguage: settings.sourceLanguage,
      targetLanguage: settings.targetLanguage,
      isPaidTier: !isFreeTier,
    });

  const epubBuffer = await file.arrayBuffer();
  const epubZip = await new JSZip().loadAsync(epubBuffer);

  let totalWords = 0;
  let processedFilesCount = resumeFrom ? resumeFrom.zipPathIndex : 0;
  let accumulatedSentences = resumeFrom?.totalProcessedSentences ?? 0;

  let processList: string[] = [];
  const translatedNodes: Record<string, string[]> = resumeFrom
    ? Object.fromEntries(
        Object.entries(resumeFrom.translatedNodes).map(([k, v]) => [k, [...v]])
      )
    : {};
  let strategy: BookStrategy | undefined = precomputedStrategy;

  const cumulativeLogs: LogEntry[] = [
    { timestamp: new Date().toLocaleTimeString(), text: getLogStr(ui, 'analyzing'), type: 'info' },
  ];

  const selectedSet =
    settings.selectedChapterPaths && settings.selectedChapterPaths.length > 0
      ? new Set(settings.selectedChapterPaths)
      : null;

  const totalBookSentences = selectedSet && precomputedStats?.chapters
    ? precomputedStats.chapters
        .filter((c) => selectedSet.has(c.path))
        .reduce((sum, c) => sum + c.sentenceCount, 0)
    : precomputedStats?.totalSentences || 0;

  let totalWaitTimeMs = 0;
  const startTime = Date.now();
  let consecutiveQuotaErrors = 0;

  const triggerProgress = (updates: Partial<TranslationProgress>) => {
    let percent = 0;
    if (totalBookSentences > 0) {
      percent = Math.min(99, Math.round((accumulatedSentences / totalBookSentences) * 100));
    } else {
      percent = processList.length > 0 ? Math.round((processedFilesCount / processList.length) * 100) : 0;
    }

    onProgress({
      currentFile: processedFilesCount,
      totalFiles: processList.length || 0,
      currentPercent: percent,
      status: updates.status || 'processing',
      logs: [...cumulativeLogs],
      strategy,
      usage: translator.getUsage(),
      totalProcessedWords: totalWords,
      translatedNodes,
      totalProcessedSentences: accumulatedSentences,
      ...updates,
    });
  };

  const addLog = (text: string, type: LogEntry['type'] = 'info') => {
    cumulativeLogs.push({ timestamp: new Date().toLocaleTimeString(), text, type });
    if (cumulativeLogs.length > 60) cumulativeLogs.shift();
    triggerProgress({});
  };

  let minInterval = isFreeTier ? 4500 : 0;
  let currentConcurrency = isFreeTier ? 1 : 4;

  if (isFreeTier) {
    addLog(getLogStr(ui, 'freeTierActive'), 'warning');
  }

  const epubStructure = await parseEpubStructure(epubZip, ui);
  const fullSpine = epubStructure.processList;
  processList = selectedSet ? fullSpine.filter((p) => selectedSet.has(p)) : fullSpine;

  // --- LITERARY STRATEGY & GLOSSARY ---
  if (!strategy) {
    triggerProgress({ status: 'analyzing' });
    try {
      const sampleText = await extractSampleProse(epubZip, fullSpine, settings.targetTags, 3500);
      strategy = await translator.analyzeBook(epubStructure.metadata, sampleText, ui, undefined, (m, t) => addLog(m, t));
    } catch (err: unknown) {
      if (err instanceof AIProviderError && (err.code === 'AUTH_ERROR' || err.code === 'CORS_OR_NETWORK')) {
        throw err;
      }
      strategy = {
        genre_en: 'Literature',
        tone_en: 'Narrative',
        author_style_en: 'Fluid',
        strategy_en: 'Faithful literary prose',
        genre_translated: ui === 'tr' ? 'Edebiyat' : 'Literature',
        tone_translated: ui === 'tr' ? 'Anlatı' : 'Narrative',
        author_style_translated: ui === 'tr' ? 'Akıcı' : 'Fluid',
        strategy_translated: ui === 'tr' ? 'Sadık edebi çeviri' : 'Faithful literary prose',
        literary_fidelity_note: 'Emergency fallback',
        detected_creativity_level: 0.3,
        glossary: [],
        isFallback: true,
      };
    }
  } else {
    addLog(getLogStr(ui, 'preComputed'), 'success');
  }

  translator.setStrategy(strategy);

  const parser = new DOMParser();

  // --- METADATA & TOC TRANSLATION (OPF + EPUB 2 NCX + EPUB 3 NAV) ---
  if (!resumeFrom) {
    addLog(getLogStr(ui, 'translatingMetadata'), 'info');
    try {
      const translatedMeta = await translator.translateMetadata(epubStructure.metadata);
      const opfContent = await epubZip.file(epubStructure.opfPath)?.async('string');
      if (opfContent) {
        const opfDoc = parser.parseFromString(opfContent, 'application/xml');
        const titleNode = findDublinCoreElement(opfDoc, 'title');
        if (titleNode && translatedMeta.title) {
          titleNode.textContent = translatedMeta.title;
        }
        const descNode = findDublinCoreElement(opfDoc, 'description');
        if (descNode && translatedMeta.description) {
          descNode.textContent = translatedMeta.description;
        }
        const targetCode = LANG_LABEL_TO_CODE[settings.targetLanguage.toLowerCase()];
        if (targetCode) {
          updateOpfLanguage(opfDoc, targetCode);
        }
        epubZip.file(epubStructure.opfPath, new XMLSerializer().serializeToString(opfDoc));
      }

      // Translate EPUB 2 NCX Table of Contents in a single Smart Batch!
      if (epubStructure.ncxPath) {
        const ncxContent = await epubZip.file(epubStructure.ncxPath)?.async('string');
        if (ncxContent) {
          const ncxDoc = parser.parseFromString(ncxContent, 'application/xml');
          const textNodes = Array.from(ncxDoc.querySelectorAll('navLabel > text')).filter(
            (n) => Boolean(n.textContent?.trim())
          );
          if (textNodes.length > 0) {
            const navItems: BatchSegmentInput[] = textNodes.map((n, idx) => ({
              nodeIndex: idx,
              html: n.textContent!.trim(),
              sentences: 1,
            }));
            const navBatches = buildSmartBatches(navItems, 3000, 30);
            for (const b of navBatches) {
              if (signal.aborted) throw new Error('Stopped.');
              const res = await translator.translateBatch(b.items, [], signal);
              for (const item of b.items) {
                const tr = res.translations.get(item.nodeIndex);
                if (tr) textNodes[item.nodeIndex].textContent = tr.replace(/<[^>]*>/g, '').trim();
              }
            }
            epubZip.file(epubStructure.ncxPath, new XMLSerializer().serializeToString(ncxDoc));
          }
        }
      }

      // Translate EPUB 3 Nav TOC (<nav epub:type="toc">) if NOT already in processList
      if (epubStructure.navPath && !processList.includes(epubStructure.navPath)) {
        const navContent = await epubZip.file(epubStructure.navPath)?.async('string');
        if (navContent) {
          const parsedNav = parseXhtmlDocument(navContent);
          const linkNodes = Array.from(parsedNav.doc.querySelectorAll('nav a, nav span, h1, h2')).filter(
            (el) => el.children.length === 0 && Boolean(el.textContent?.trim())
          );
          if (linkNodes.length > 0) {
            const navItems: BatchSegmentInput[] = linkNodes.map((n, idx) => ({
              nodeIndex: idx,
              html: n.textContent!.trim(),
              sentences: 1,
            }));
            const navBatches = buildSmartBatches(navItems, 3000, 30);
            for (const b of navBatches) {
              if (signal.aborted) throw new Error('Stopped.');
              const res = await translator.translateBatch(b.items, [], signal);
              for (const item of b.items) {
                const tr = res.translations.get(item.nodeIndex);
                if (tr) linkNodes[item.nodeIndex].textContent = tr.replace(/<[^>]*>/g, '').trim();
              }
            }
            epubZip.file(epubStructure.navPath, serializeXhtmlDocument(parsedNav));
          }
        }
      }
    } catch (err) {
      if (err instanceof AIProviderError && (err.code === 'AUTH_ERROR' || err.code === 'CORS_OR_NETWORK' || err.code === 'ABORTED')) {
        throw err;
      }
      console.warn('Non-fatal metadata/TOC translation warning:', err);
    }
  }

  // --- RESTORATION PHASE FOR RESUMED SESSIONS ---
  if (resumeFrom && Object.keys(translatedNodes).length > 0) {
    addLog(getLogStr(ui, 'restoringContent'), 'info');
    for (const path of Object.keys(translatedNodes)) {
      const content = await epubZip.file(path)?.async('string');
      if (!content) continue;

      const parsed = parseXhtmlDocument(content);
      const leafNodes = extractLeafTranslatableNodes(parsed.doc, settings.targetTags, parsed.isXml);
      const fileTranslations = translatedNodes[path];
      let modified = false;

      fileTranslations.forEach((trans, idx) => {
        if (trans && leafNodes[idx]) {
          const origHtml = leafNodes[idx].innerHTML.trim();
          if (settings.bilingualMode) {
            applyBilingualRendering(parsed.doc, leafNodes[idx], origHtml, trans, parsed.isXml);
          } else {
            setElementHtmlSafely(parsed.doc, leafNodes[idx], trans, parsed.isXml);
          }
          modified = true;
        }
      });

      if (modified) {
        epubZip.file(path, serializeXhtmlDocument(parsed));
      }
    }
  }

  addLog(getLogStr(ui, 'found').replace('{0}', processList.length.toString()), 'success');

  const recentSpeeds: { sentences: number; timeMs: number }[] = [];
  const MAX_RECENT_SPEEDS = 20;
  const maxBatchChars = settings.smartBatchMaxChars || DEFAULT_SMART_BATCH_MAX_CHARS;

  // --- MAIN CHAPTER TRANSLATION LOOP (SMART BATCHING + SLIDING CONTEXT) ---
  for (let zipIdx = processedFilesCount; zipIdx < processList.length; zipIdx++) {
    const path = processList[zipIdx];
    if (signal.aborted) throw new Error('Stopped.');

    const content = await epubZip.file(path)?.async('string');
    if (!content) {
      processedFilesCount++;
      continue;
    }

    const parsed = parseXhtmlDocument(content);
    const leafNodes = extractLeafTranslatableNodes(parsed.doc, settings.targetTags, parsed.isXml);

    if (leafNodes.length > 0) {
      addLog(getLogStr(ui, 'processingFile').replace('{0}', path.split('/').pop() || path), 'info');
      if (!translatedNodes[path]) translatedNodes[path] = [];

      const startNodeIdx = resumeFrom && zipIdx === resumeFrom.zipPathIndex ? resumeFrom.nodeIndex : 0;

      // Build list of segments from startNodeIdx onward that aren't already in translatedNodes[path]
      const pendingSegments: BatchSegmentInput[] = [];
      for (let nodeIdx = startNodeIdx; nodeIdx < leafNodes.length; nodeIdx++) {
        const original = leafNodes[nodeIdx].innerHTML.trim();
        if (!original) continue;
        if (translatedNodes[path][nodeIdx]) {
          // Already restored during Restoration Phase
          continue;
        }
        pendingSegments.push({
          nodeIndex: nodeIdx,
          html: original,
          sentences: countSentences(original),
        });
      }

      const smartBatches = buildSmartBatches(pendingSegments, maxBatchChars, DEFAULT_SMART_BATCH_MAX_ITEMS);
      let slidingContext: ContextPair[] = [];

      let bIdx = 0;
      while (bIdx < smartBatches.length) {
        if (signal.aborted) throw new Error('Stopped.');

        const stepStart = Date.now();
        const waveEnd = Math.min(bIdx + currentConcurrency, smartBatches.length);
        const waveBatches = smartBatches.slice(bIdx, waveEnd);

        let waveSentences = 0;
        let hasQuotaError = false;

        // Provide read-only sliding context from the end of the previous wave
        const contextSnapshot = [...slidingContext];

        const waveResults = await Promise.all(
          waveBatches.map(async (batch) => {
            try {
              const res = await translator.translateBatch(batch.items, contextSnapshot, signal);
              return { batch, res, error: null as unknown };
            } catch (err: unknown) {
              return { batch, res: null, error: err };
            }
          })
        );

        let highestCompletedNodeIdx = startNodeIdx;
        const nextContextPairs: ContextPair[] = [];

        for (const outcome of waveResults) {
          if (outcome.error) {
            const err = outcome.error;
            if (err instanceof AIProviderError) {
              if (err.code === 'ABORTED') throw new Error('Stopped.');
              if (err.code === 'AUTH_ERROR' || err.code === 'CORS_OR_NETWORK') throw err;
              if (err.code === 'QUOTA_EXCEEDED') {
                hasQuotaError = true;
                continue;
              }
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            if (errMsg === 'Stopped.') throw new Error('Stopped.');
            if (errMsg.includes('429') || errMsg.includes('API_QUOTA_EXCEEDED')) {
              hasQuotaError = true;
              continue;
            }
            addLog(getLogStr(ui, 'error').replace('{0}', errMsg), 'error');
            continue;
          }

          if (!outcome.res) continue;

          if (outcome.res.repairedCount > 0) {
            addLog(getLogStr(ui, 'repairing'), 'warning');
          }

          for (const item of outcome.batch.items) {
            if (translatedNodes[path][item.nodeIndex]) {
              // Already applied on an earlier partial wave before quota retry
              continue;
            }
            const trans = outcome.res.translations.get(item.nodeIndex);
            const targetEl = leafNodes[item.nodeIndex];
            if (trans && targetEl) {
              if (settings.bilingualMode) {
                applyBilingualRendering(parsed.doc, targetEl, item.html, trans, parsed.isXml);
              } else {
                setElementHtmlSafely(parsed.doc, targetEl, trans, parsed.isXml);
              }
              translatedNodes[path][item.nodeIndex] = trans;
              totalWords += (targetEl.textContent || '').split(/\s+/).filter(Boolean).length;
              nextContextPairs.push({ source: item.html, target: trans });
            }
            waveSentences += item.sentences;
            if (item.nodeIndex > highestCompletedNodeIdx) {
              highestCompletedNodeIdx = item.nodeIndex;
            }
          }
        }

        if (nextContextPairs.length > 0) {
          slidingContext = nextContextPairs.slice(-2);
        }

        if (hasQuotaError) {
          consecutiveQuotaErrors++;
          if (consecutiveQuotaErrors >= (isFreeTier ? 3 : 8)) {
            const stopMsg = getLogStr(ui, 'quotaExhaustedStop');
            throw new Error(`QUOTA_EXHAUSTED_STOP|${stopMsg}`);
          }

          const waitSeconds = 65;
          addLog(getLogStr(ui, 'quotaExceeded'), 'warning');

          if (!isFreeTier) {
            if (currentConcurrency > 1) {
              currentConcurrency -= 1;
              addLog(getLogStr(ui, 'rateLimitReducingConcurrency').replace('{0}', currentConcurrency.toString()), 'warning');
            } else {
              addLog(getLogStr(ui, 'rateLimitWaiting'), 'warning');
            }
          } else if (currentConcurrency > 1 || minInterval < 4500) {
            addLog(getLogStr(ui, 'autoDowngradingFreeTier'), 'warning');
            currentConcurrency = 1;
            minInterval = 4500;
          }

          for (let sec = waitSeconds; sec > 0; sec--) {
            if (signal.aborted) throw new Error('Stopped.');

            const activeSeconds = Math.max(1, (Date.now() - startTime - totalWaitTimeMs) / 1000);
            const wps = totalWords / activeSeconds;
            const tps = translator.getUsage().totalTokens / activeSeconds;

            triggerProgress({
              status: 'waiting',
              waitCountdown: sec,
              etaSeconds: sec,
              wordsPerSecond: wps,
              tokensPerSecond: tps,
            });

            await new Promise((r) => setTimeout(r, 1000));
            totalWaitTimeMs += 1000;
          }

          // Re-run current wave index safely (already-completed items are skipped via translatedNodes + TM cache)
          continue;
        } else {
          consecutiveQuotaErrors = 0;
        }

        accumulatedSentences += waveSentences;

        const elapsed = Date.now() - stepStart;
        if (minInterval > 0) {
          const delay = Math.max(0, minInterval - elapsed);
          if (delay > 0) {
            await new Promise((r) => setTimeout(r, delay));
          }
        }

        const activeSeconds = Math.max(0.1, (Date.now() - startTime - totalWaitTimeMs) / 1000);
        const wps = totalWords / activeSeconds;
        const tps = translator.getUsage().totalTokens / activeSeconds;

        if (waveSentences > 0) {
          recentSpeeds.push({ sentences: waveSentences, timeMs: Date.now() - stepStart });
          if (recentSpeeds.length > MAX_RECENT_SPEEDS) recentSpeeds.shift();
        }

        let eta = 0;
        if (totalBookSentences > 0) {
          const remainingSentences = Math.max(0, totalBookSentences - accumulatedSentences);
          if (recentSpeeds.length >= 3) {
            const sumSents = recentSpeeds.reduce((s, r) => s + r.sentences, 0);
            const sumTime = recentSpeeds.reduce((s, r) => s + r.timeMs, 0);
            const avgMsPerSentence = sumTime / Math.max(1, sumSents);
            eta = Math.max(0, Math.round((remainingSentences * avgMsPerSentence) / 1000));
          } else {
            const doneNow = Math.max(1, accumulatedSentences - (resumeFrom?.totalProcessedSentences || 0));
            eta = Math.max(0, Math.round((remainingSentences * activeSeconds) / doneNow));
          }
        }

        triggerProgress({
          wordsPerSecond: wps,
          tokensPerSecond: tps,
          etaSeconds: eta,
          lastZipPathIndex: zipIdx,
          lastNodeIndex: highestCompletedNodeIdx + 1,
          status: 'processing',
          waitCountdown: undefined,
        });

        bIdx = waveEnd;
      }

      // Serialize modified chapter cleanly back into EPUB archive
      epubZip.file(path, serializeXhtmlDocument(parsed));
    }

    processedFilesCount++;
  }

  addLog(getLogStr(ui, 'saving'), 'info');
  await new Promise((resolve) => setTimeout(resolve, 50));

  const epubBlob = await epubZip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });

  addLog(getLogStr(ui, 'finished'), 'success');
  onProgress({
    currentFile: processList.length,
    totalFiles: processList.length,
    currentPercent: 100,
    status: 'completed',
    logs: [...cumulativeLogs],
    strategy,
    usage: translator.getUsage(),
    totalProcessedWords: totalWords,
    totalProcessedSentences: accumulatedSentences,
  });

  return { epubBlob };
}
