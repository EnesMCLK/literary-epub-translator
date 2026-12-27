import { BookStrategy, GlossaryEntry } from './types/ai';

export interface BookAnalysisMetadata {
  title: string;
  creator: string;
  description: string;
}

export const ANALYSIS_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    genre_en: { type: 'string' },
    tone_en: { type: 'string' },
    author_style_en: { type: 'string' },
    strategy_en: { type: 'string' },
    genre_translated: { type: 'string' },
    tone_translated: { type: 'string' },
    author_style_translated: { type: 'string' },
    strategy_translated: { type: 'string' },
    literary_fidelity_note: { type: 'string' },
    register_note: { type: 'string' },
    detected_creativity_level: { type: 'number' },
    glossary: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          source: { type: 'string' },
          target: { type: 'string' },
          type: { type: 'string', enum: ['character', 'place', 'term'] },
          note: { type: 'string' },
        },
        required: ['source', 'target', 'type'],
      },
    },
  },
  required: [
    'genre_en',
    'tone_en',
    'author_style_en',
    'strategy_en',
    'genre_translated',
    'tone_translated',
    'author_style_translated',
    'strategy_translated',
    'literary_fidelity_note',
    'register_note',
    'detected_creativity_level',
    'glossary',
  ],
};

/**
 * Literary pre-analysis prompt using BOTH metadata AND real book prose sampleText.
 * Also extracts a book-wide character/place/terminology glossary and pronoun/register guide.
 */
export const getAnalysisPrompt = (
  sourceLanguage: string,
  targetLanguage: string,
  metadata: BookAnalysisMetadata,
  uiLang: string,
  sampleText?: string,
  feedback?: string
): string => {
  const trimmedSample = (sampleText || '').trim().slice(0, 3500);

  let prompt = `You are a master literary editor and translation strategist.
Analyze this book's metadata AND opening prose excerpt to build a translation blueprint from ${sourceLanguage} into ${targetLanguage}.

BOOK METADATA:
- Title: ${metadata.title}
- Author: ${metadata.creator}
- Description: ${metadata.description || '(none provided)'}
`;

  if (trimmedSample) {
    prompt += `\nAUTHENTIC OPENING PROSE EXCERPT (from the actual book):\n"""\n${trimmedSample}\n"""\n`;
  }

  prompt += `
TASKS:
1. Identify the Genre (e.g., Noir Mystery, Speculative Sci-Fi, Literary Realism, Historical Biography).
2. Identify the Tone (e.g., Wry & Satirical, Melancholic & Intimate, Crisp & Academic).
3. Identify the Author's Writing Style based on the prose cadence, syntax, and diction.
4. Define a concrete Literary Translation Strategy for ${targetLanguage}.
5. Define a short Register & Pronoun Note (e.g., formal vs. informal address, archaic vs. contemporary diction, dialogue rhythm).
6. Recommend a Creativity / Temperature level between 0.15 and 0.40:
   - 0.15–0.22 for technical, scientific, historical, or reference books
   - 0.25–0.35 for general narrative fiction, essays, and literary prose
   - 0.35–0.40 for poetry, whimsical satire, or highly stylized fiction
7. Extract a compact Glossary (up to 15 of the most important recurring character names, places, organizations, or specialized terms seen in the metadata/excerpt) with their recommended ${targetLanguage} rendering. Preserve real-world proper names unless conventionally localized in ${targetLanguage}.

OUTPUT FORMAT:
Return ONLY a single valid JSON object (no markdown fences, no commentary) matching these exact keys:
{
  "genre_en": "String (English)",
  "tone_en": "String (English)",
  "author_style_en": "String (English)",
  "strategy_en": "String (English)",
  "genre_translated": "String (in ${uiLang})",
  "tone_translated": "String (in ${uiLang})",
  "author_style_translated": "String (in ${uiLang})",
  "strategy_translated": "String (in ${uiLang})",
  "literary_fidelity_note": "String (in ${uiLang})",
  "register_note": "String (concise pronoun/register guidance in English for translator prompt)",
  "detected_creativity_level": 0.3,
  "glossary": [
    { "source": "Original term", "target": "Consistent ${targetLanguage} rendering", "type": "character", "note": "optional brief hint" }
  ]
}`;

  if (feedback?.trim()) {
    prompt += `\n\nUSER FEEDBACK (HIGHEST PRIORITY): The user reviewed the previous analysis and instructed:\n"${feedback.trim()}"\nUpdate the genre, tone, strategy, register_note, creativity level, and glossary accordingly.`;
  }

  prompt += `\n\nAll "*_translated" fields and "literary_fidelity_note" MUST be written in UI language code "${uiLang}". Glossary "target" values MUST be in target translation language "${targetLanguage}".`;

  return prompt;
};

function formatGlossaryBlock(glossary?: GlossaryEntry[]): string {
  if (!glossary || glossary.length === 0) return '';
  const lines = glossary
    .filter((g) => g.source?.trim() && g.target?.trim())
    .slice(0, 40)
    .map((g) => `- ${g.source.trim()} => ${g.target.trim()} (${g.type}${g.note ? `: ${g.note.trim()}` : ''})`);
  if (lines.length === 0) return '';
  return `\nMANDATORY GLOSSARY (maintain 100% consistency across the book):\n${lines.join('\n')}`;
}

/**
 * Unified high-precision system instruction for literary translation.
 * Works identically across Gemini, Gemma, ChatGPT, Claude, DeepSeek, and Qwen.
 * repairLevel:
 *   0 = Normal literary voice
 *   1 = Strict repair (previous attempt was empty, verbatim, or broke tags)
 *   2 = Literal emergency mode (maximum compliance, zero omission)
 */
export const getSystemInstruction = (
  sourceLanguage: string,
  targetLanguage: string,
  bookStrategy: BookStrategy | null,
  repairLevel: number = 0,
  isBatchMode: boolean = false
): string => {
  const styleContext = bookStrategy
    ? `BOOK LITERARY CONTEXT:
- Genre: ${bookStrategy.genre_en}
- Tone: ${bookStrategy.tone_en}
- Author Style: ${bookStrategy.author_style_en}
- Strategy: ${bookStrategy.strategy_en}${bookStrategy.register_note ? `\n- Register & Address: ${bookStrategy.register_note}` : ''}${formatGlossaryBlock(bookStrategy.glossary)}`
    : 'BOOK LITERARY CONTEXT: Professional literary translation preserving voice, clarity, and natural idiom.';

  let modeInstruction = '';
  if (repairLevel === 0) {
    modeInstruction = `1. AUTHOR'S VOICE: Recreate the author's rhythm, emotional resonance, and literary nuance in natural, idiomatic ${targetLanguage}. Never sound like robotic word-for-word machine translation.`;
  } else if (repairLevel === 1) {
    modeInstruction = `1. STRICT REPAIR MODE: The previous translation was rejected (empty, untranslated copy, or broken HTML tags). You MUST translate ALL natural-language text completely into ${targetLanguage} while preserving EVERY inline HTML tag and attribute intact.`;
  } else {
    modeInstruction = `1. EMERGENCY LITERAL MODE: Previous translation attempts failed validation. Prioritize 100% faithful, complete, direct translation into ${targetLanguage}. Do NOT omit any sentence, do NOT echo the source language untranslated, and keep all HTML tags strictly valid.`;
  }

  const batchProtocol = isBatchMode
    ? `\nBATCH PROTOCOL (STRICT):
- The user message contains one or more segments wrapped in <seg id="N">...</seg> tags.
- If a <previous_context> block is present, use it ONLY as read-only narrative reference for pronoun and tone continuity. NEVER translate or include <previous_context> in your output.
- Return EVERY segment wrapped in its exact matching <seg id="N">...</seg> tags, in the same order, with NO missing IDs, NO extra segments, NO markdown fences, and NO conversational text.`
    : `\nOUTPUT FORMAT (STRICT):
- Return ONLY the translated text/HTML fragment itself.
- NEVER add explanations, preambles, notes, or markdown code fences.`;

  return `ROLE:
You are an award-winning literary translator and XHTML typesetting editor translating from ${sourceLanguage} into ${targetLanguage}.

${styleContext}

CORE RULES:
${modeInstruction}
2. NATURAL IDIOM: Restructure syntax naturally for ${targetLanguage} readers while remaining faithful to meaning, imagery, and subtext. Never invent facts or omit sentences.
3. STRICT HTML / XHTML PRESERVATION: Inline tags (e.g., <em>, <i>, <strong>, <span class="...">, <a href="...">, <sup>, <br/>, <img .../>) and all their attributes MUST NEVER be translated, renamed, dropped, or corrupted. Only translate human-readable text between tags. Always keep XML valid (escape literal ampersands as &amp; when needed).
4. PROPER NOUNS & CONSISTENCY: Follow the Mandatory Glossary strictly. Keep untranslatable proper names intact unless culturally standard in ${targetLanguage}.
${batchProtocol}`;
};
