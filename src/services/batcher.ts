export interface BatchSegmentInput {
  nodeIndex: number;
  html: string;
  sentences: number;
}

export interface SmartBatch {
  items: BatchSegmentInput[];
  totalChars: number;
}

export interface ContextPair {
  source: string;
  target: string;
}

export interface ValidationResult {
  valid: boolean;
  reason?: 'EMPTY_OUTPUT' | 'VERBATIM_COPY' | 'TRUNCATED_OUTPUT' | 'HALLUCINATION_EXPANSION' | 'DROPPED_INLINE_ELEMENTS';
}

export const DEFAULT_SMART_BATCH_MAX_CHARS = 3800;
export const DEFAULT_SMART_BATCH_MAX_ITEMS = 20;

/**
 * Packs consecutive leaf segments into balanced multi-segment batches.
 * Reduces API request count by 10x-20x and slashes repeated system-prompt token cost by 70-85%.
 */
export function buildSmartBatches(
  segments: BatchSegmentInput[],
  maxChars: number = DEFAULT_SMART_BATCH_MAX_CHARS,
  maxItems: number = DEFAULT_SMART_BATCH_MAX_ITEMS
): SmartBatch[] {
  const batches: SmartBatch[] = [];
  let currentItems: BatchSegmentInput[] = [];
  let currentChars = 0;

  for (const seg of segments) {
    const segLen = seg.html.length;

    // Oversized single segment gets its own dedicated batch
    if (segLen >= maxChars) {
      if (currentItems.length > 0) {
        batches.push({ items: currentItems, totalChars: currentChars });
        currentItems = [];
        currentChars = 0;
      }
      batches.push({ items: [seg], totalChars: segLen });
      continue;
    }

    if (
      currentItems.length > 0 &&
      (currentChars + segLen > maxChars || currentItems.length >= maxItems)
    ) {
      batches.push({ items: currentItems, totalChars: currentChars });
      currentItems = [];
      currentChars = 0;
    }

    currentItems.push(seg);
    currentChars += segLen;
  }

  if (currentItems.length > 0) {
    batches.push({ items: currentItems, totalChars: currentChars });
  }

  return batches;
}

/**
 * Formats a multi-segment batch with an optional read-only sliding context window
 * so dialogue flow, pronouns, and literary continuity carry seamlessly across batches.
 */
export function formatBatchUserPrompt(
  items: BatchSegmentInput[],
  previousContext: ContextPair[] = []
): string {
  const parts: string[] = [];

  if (previousContext.length > 0) {
    const ctxLines = previousContext
      .slice(-2)
      .map(
        (pair) =>
          `  <pair>\n    <orig>${stripTagsCompact(pair.source).slice(0, 260)}</orig>\n    <trans>${stripTagsCompact(pair.target).slice(0, 260)}</trans>\n  </pair>`
      )
      .join('\n');
    parts.push(`<previous_context readonly="true">\n${ctxLines}\n</previous_context>`);
  }

  const segLines = items
    .map((item) => `<seg id="${item.nodeIndex}">${item.html}</seg>`)
    .join('\n');
  parts.push(`<segments>\n${segLines}\n</segments>`);

  return parts.join('\n\n');
}

/**
 * Parses <seg id="N">...</seg> responses cleanly back to segment node indices.
 */
export function parseBatchResponse(
  rawText: string,
  expectedIndices: number[]
): Map<number, string> {
  const cleaned = stripMarkdownFences(rawText);
  const result = new Map<number, string>();
  const expectedSet = new Set(expectedIndices);

  const segRegex = /<seg\s+id=["']?(\d+)["']?\s*>([\s\S]*?)<\/seg>/gi;
  let match: RegExpExecArray | null;
  while ((match = segRegex.exec(cleaned)) !== null) {
    const id = parseInt(match[1], 10);
    if (expectedSet.has(id)) {
      result.set(id, match[2].trim());
    }
  }

  // Graceful recovery if a 1-item batch returned clean text without the <seg> wrapper
  if (result.size === 0 && expectedIndices.length === 1 && cleaned.length > 0) {
    const unwrapped = cleaned
      .replace(/^<segments>\s*/i, '')
      .replace(/\s*<\/segments>$/i, '')
      .trim();
    if (unwrapped && !unwrapped.includes('<previous_context')) {
      result.set(expectedIndices[0], unwrapped);
    }
  }

  return result;
}

export function stripMarkdownFences(text: string): string {
  return text
    .trim()
    .replace(/^```(?:xml|html|xhtml|json)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
}

export function stripTagsCompact(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits an oversized single HTML node (> maxChunkLength) at safe block or sentence boundaries
 * without ever slicing through the middle of an HTML tag. Linear O(n) tokenizer.
 */
export function chunkHtmlContent(text: string, maxChunkLength: number = 6000): string[] {
  if (text.length <= maxChunkLength) {
    return [text];
  }

  // Tokenize into complete tags vs pure text runs so tags are NEVER split mid-tag
  const tokens = text.match(/<[^>]+>|[^<]+/g) || [text];
  const atomicPieces: string[] = [];

  for (const token of tokens) {
    if (token.startsWith('<')) {
      atomicPieces.push(token);
    } else {
      // Split pure text runs at sentence boundaries while keeping exact characters
      const sentences = token.match(/[^.!?。！？]+[.!?。！？]*\s*/g) || [token];
      atomicPieces.push(...sentences);
    }
  }

  const chunks: string[] = [];
  let current = '';

  for (const piece of atomicPieces) {
    if (current.length + piece.length > maxChunkLength && current.length > 0) {
      chunks.push(current);
      current = piece;
    } else {
      current += piece;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks.length > 0 ? chunks : [text];
}

function countCriticalTags(html: string): { anchors: number; images: number } {
  const anchors = (html.match(/<a\b[^>]*>/gi) || []).length;
  const images = (html.match(/<img\b[^>]*>/gi) || []).length;
  return { anchors, images };
}

/**
 * Validates a translated segment for quality and structural integrity:
 * - Non-empty
 * - Not an accidental verbatim copy when source & target languages differ
 * - No extreme truncation or hallucination runaway
 * - Preserves critical embedded inline elements (<a>, <img>)
 */
export function validateTranslatedSegment(
  originalHtml: string,
  translatedHtml: string,
  sourceLanguage: string,
  targetLanguage: string
): ValidationResult {
  const cleanOrig = stripTagsCompact(originalHtml);
  const cleanTrans = stripTagsCompact(translatedHtml);

  if (cleanOrig.length > 3 && cleanTrans.length === 0) {
    return { valid: false, reason: 'EMPTY_OUTPUT' };
  }

  const sameLanguage =
    sourceLanguage.toLowerCase() !== 'automatic' &&
    sourceLanguage.toLowerCase() !== 'auto' &&
    sourceLanguage.toLowerCase() === targetLanguage.toLowerCase();

  // Check verbatim copy for substantial prose (> 25 chars and not just a short proper noun/code)
  const isShortRef = /^\d+$/.test(cleanOrig) || (/^[A-Z0-9\s.,-]+$/.test(cleanOrig) && cleanOrig.length < 15);
  if (!sameLanguage && !isShortRef && cleanOrig.length > 25 && cleanOrig.toLowerCase() === cleanTrans.toLowerCase()) {
    return { valid: false, reason: 'VERBATIM_COPY' };
  }

  // Length sanity guards for longer narrative paragraphs (loose enough for CJK <-> European expansion/contraction)
  if (cleanOrig.length > 160 && cleanTrans.length < cleanOrig.length * 0.12) {
    return { valid: false, reason: 'TRUNCATED_OUTPUT' };
  }
  if (cleanOrig.length > 100 && cleanTrans.length > cleanOrig.length * 5.0) {
    return { valid: false, reason: 'HALLUCINATION_EXPANSION' };
  }

  // Verify embedded links/images weren't dropped
  const origTags = countCriticalTags(originalHtml);
  const transTags = countCriticalTags(translatedHtml);
  if (origTags.images > 0 && transTags.images < origTags.images) {
    return { valid: false, reason: 'DROPPED_INLINE_ELEMENTS' };
  }
  if (origTags.anchors > 0 && transTags.anchors === 0) {
    return { valid: false, reason: 'DROPPED_INLINE_ELEMENTS' };
  }

  return { valid: true };
}
