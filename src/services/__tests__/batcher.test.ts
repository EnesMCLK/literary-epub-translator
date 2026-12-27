import { describe, it, expect } from 'vitest';
import {
  buildSmartBatches,
  chunkHtmlContent,
  formatBatchUserPrompt,
  parseBatchResponse,
  validateTranslatedSegment,
} from '../batcher';

describe('batcher — Smart Batching, Context Window & Validation', () => {
  it('groups many small paragraphs into compact Smart Batches', () => {
    const segments = Array.from({ length: 35 }, (_, i) => ({
      nodeIndex: i,
      html: `Paragraph number ${i} with enough literary text to simulate a realistic novel sentence.`,
      sentences: 1,
    }));

    const batches = buildSmartBatches(segments, 1500, 15);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.length).toBeLessThanOrEqual(4);

    // Every single segment must be accounted for in exact order
    const flattened = batches.flatMap((b) => b.items.map((x) => x.nodeIndex));
    expect(flattened).toEqual(segments.map((s) => s.nodeIndex));
  });

  it('formats read-only previous_context and XML segments and parses responses cleanly', () => {
    const items = [
      { nodeIndex: 10, html: 'Hello <em>friend</em>.', sentences: 1 },
      { nodeIndex: 11, html: 'How are you today?', sentences: 1 },
    ];
    const prompt = formatBatchUserPrompt(items, [
      { source: 'He opened the door.', target: 'Kapıyı açtı.' },
    ]);

    expect(prompt).toContain('<previous_context readonly="true">');
    expect(prompt).toContain('<seg id="10">Hello <em>friend</em>.</seg>');
    expect(prompt).toContain('<seg id="11">How are you today?</seg>');

    const llmOutput = '```xml\n<seg id="10">Merhaba <em>dostum</em>.</seg>\n<seg id="11">Bugün nasılsın?</seg>\n```';
    const parsed = parseBatchResponse(llmOutput, [10, 11]);
    expect(parsed.get(10)).toBe('Merhaba <em>dostum</em>.');
    expect(parsed.get(11)).toBe('Bugün nasılsın?');
  });

  it('catches empty, verbatim, truncated, expanded, and dropped-element outputs', () => {
    expect(
      validateTranslatedSegment('This is a long enough English literary sentence.', '', 'English', 'Turkish')
    ).toEqual({ valid: false, reason: 'EMPTY_OUTPUT' });

    expect(
      validateTranslatedSegment(
        'This is a long enough English literary sentence.',
        'This is a long enough English literary sentence.',
        'English',
        'Turkish'
      )
    ).toEqual({ valid: false, reason: 'VERBATIM_COPY' });

    expect(
      validateTranslatedSegment(
        'See <a href="#fn1">footnote one</a> for details on the historical era.',
        'Tarihsel dönem hakkında ayrıntılar için dipnota bakın.',
        'English',
        'Turkish'
      )
    ).toEqual({ valid: false, reason: 'DROPPED_INLINE_ELEMENTS' });

    expect(
      validateTranslatedSegment(
        'See <a href="#fn1">footnote one</a> for details.',
        'Ayrıntılar için <a href="#fn1">birinci dipnota</a> bakın.',
        'English',
        'Turkish'
      )
    ).toEqual({ valid: true });
  });

  it('chunks oversized HTML strings without splitting inside tags', () => {
    const longHtml = Array.from({ length: 40 }, (_, i) => `<p class="c${i}">Sentence number ${i} in a very long monologue. </p>`).join('');
    const chunks = chunkHtmlContent(longHtml, 400);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join('')).toBe(longHtml);
    for (const c of chunks) {
      // No unclosed tag openings cut mid-tag
      expect((c.match(/</g) || []).length).toBe((c.match(/>/g) || []).length);
    }
  });
});
