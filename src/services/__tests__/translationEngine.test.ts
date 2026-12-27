import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import JSZip from 'jszip';
import { AIProviderClient } from '../aiProvider';
import { LiteraryTranslator } from '../translationEngine';
import { processEpub, calculateEpubStats } from '../epubService';
import { fileStorage } from '../storageService';
import { DEFAULT_TAGS, TranslationSettings } from '../../design';
import { LLMGenerateRequest, LLMGenerateResponse } from '../../types/ai';

class MockProviderClient implements AIProviderClient {
  readonly providerId = 'google' as const;
  readonly modelId = 'gemini-helium';
  callCount = 0;
  lastSystemInstructions: string[] = [];
  private responder: (req: LLMGenerateRequest, callIndex: number) => string;

  constructor(responder: (req: LLMGenerateRequest, callIndex: number) => string) {
    this.responder = responder;
  }

  async generate(req: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    this.callCount++;
    if (req.systemInstruction) this.lastSystemInstructions.push(req.systemInstruction);
    const text = this.responder(req, this.callCount);
    return {
      text,
      usage: { promptTokens: 120, candidatesTokens: 80, totalTokens: 200 },
    };
  }
}

async function createTestEpubFile(): Promise<File> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Silent Harbor</dc:title>
    <dc:creator>Jane Author</dc:creator>
    <dc:description>A quiet mystery set by the northern sea.</dc:description>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap><navPoint id="np1" playOrder="1"><navLabel><text>Chapter One</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap>
</ncx>`
  );
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body><nav epub:type="toc"><h1>Contents</h1><ol><li><a href="ch1.xhtml">Chapter One</a></li></ol></nav></body>
</html>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter One</title></head>
  <body>
    <div class="chapter">
      <h1>Chapter One</h1>
      <p>The fog rolled quietly across the silent harbor at dawn.</p>
      <p>Captain Vance stood by the wooden pier &amp; watched the lantern fade.</p>
    </div>
  </body>
</html>`
  );

  const uint8 = await zip.generateAsync({ type: 'uint8array' });
  const file = new File([uint8 as BlobPart], 'silent-harbor.epub', { type: 'application/epub+zip' });
  // Ensure arrayBuffer() works reliably across jsdom versions
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength),
    });
  }
  return file;
}

describe('translationEngine & epubService — End-to-End Pipeline', () => {
  beforeEach(async () => {
    await fileStorage.clearAll();
  });

  it('repairs ONLY failed/missing segments in a Smart Batch with escalating repairLevel 1 -> 2', async () => {
    const mock = new MockProviderClient((_req, callIdx) => {
      if (callIdx === 1) {
        // Batch call: segment 0 valid, segment 1 omitted (missing!)
        return '<seg id="0">Birinci paragraf çevirisi.</seg>';
      }
      if (callIdx === 2) {
        // Repair Level 1 attempt returns verbatim copy -> should escalate to Level 2!
        return 'The second paragraph remained untranslated on first repair attempt.';
      }
      // Repair Level 2 succeeds!
      return 'İkinci paragraf acil modda başarıyla çevrildi.';
    });

    const translator = new LiteraryTranslator({
      providerId: 'google',
      modelId: 'gemini-helium',
      sourceLanguage: 'English',
      targetLanguage: 'Turkish',
      isPaidTier: true,
      clientOverride: mock,
    });

    const result = await translator.translateBatch([
      { nodeIndex: 0, html: 'First paragraph in English prose.', sentences: 1 },
      { nodeIndex: 1, html: 'The second paragraph remained untranslated on first repair attempt.', sentences: 1 },
    ]);

    expect(result.translations.get(0)).toBe('Birinci paragraf çevirisi.');
    expect(result.translations.get(1)).toBe('İkinci paragraf acil modda başarıyla çevrildi.');
    expect(result.repairedCount).toBe(1);
    expect(mock.callCount).toBe(3);
    // Verify Level 1 AND Level 2 system instructions were genuinely invoked!
    expect(mock.lastSystemInstructions[1]).toContain('STRICT REPAIR MODE');
    expect(mock.lastSystemInstructions[2]).toContain('EMERGENCY LITERAL MODE');
  });

  it('isolates IndexedDB Translation Memory by target language without collisions', async () => {
    const mockTr = new MockProviderClient(() => 'Merhaba dünya, bu bir edebi cümledir.');
    const trTranslator = new LiteraryTranslator({
      providerId: 'google',
      modelId: 'gemini-helium',
      sourceLanguage: 'English',
      targetLanguage: 'Turkish',
      isPaidTier: true,
      clientOverride: mockTr,
    });

    const tr1 = await trTranslator.translateSingle('Hello world, this is a literary sentence.');
    const tr2 = await trTranslator.translateSingle('Hello world, this is a literary sentence.');
    expect(tr1).toBe('Merhaba dünya, bu bir edebi cümledir.');
    expect(tr2).toBe('Merhaba dünya, bu bir edebi cümledir.');
    expect(mockTr.callCount).toBe(1); // Second call hit IndexedDB TM cache!

    // Same source text into German MUST NOT collide with Turkish cache!
    const mockDe = new MockProviderClient(() => 'Hallo Welt, das ist ein literarischer Satz.');
    const deTranslator = new LiteraryTranslator({
      providerId: 'google',
      modelId: 'gemini-helium',
      sourceLanguage: 'English',
      targetLanguage: 'German',
      isPaidTier: true,
      clientOverride: mockDe,
    });

    const de1 = await deTranslator.translateSingle('Hello world, this is a literary sentence.');
    expect(de1).toBe('Hallo Welt, das ist ein literarischer Satz.');
    expect(mockDe.callCount).toBe(1);
  });

  it('translates an entire EPUB end-to-end with Smart Batching, OPF language update, EPUB 2/3 TOC, and Bilingual mode', async () => {
    const epubFile = await createTestEpubFile();

    const stats = await calculateEpubStats(epubFile, DEFAULT_TAGS, {
      providerId: 'google',
      modelId: 'gemini-helium',
      targetLanguage: 'Turkish',
      isPaidTier: true,
    });

    // Nested <div> wrapping <h1> + 2 <p> should yield EXACTLY 3 leaf segments and 1 Smart Batch!
    expect(stats.estimatedSegments).toBe(3);
    expect(stats.estimatedChunks).toBe(1);
    expect(stats.chapters?.length).toBe(1);
    expect(stats.chapters?.[0].title).toBe('Chapter One');

    const mock = new MockProviderClient((req) => {
      if (req.jsonMode) {
        return JSON.stringify({
          genre_en: 'Mystery',
          tone_en: 'Atmospheric',
          author_style_en: 'Lyrical',
          strategy_en: 'Preserve quiet maritime atmosphere.',
          genre_translated: 'Gizem',
          tone_translated: 'Atmosferik',
          author_style_translated: 'Lirik',
          strategy_translated: 'Sakin deniz atmosferini koru.',
          literary_fidelity_note: 'Sadık edebi üslup.',
          register_note: 'Formal narrative tone',
          detected_creativity_level: 0.3,
          glossary: [{ source: 'Captain Vance', target: 'Kaptan Vance', type: 'character' }],
        });
      }
      if (req.prompt.includes('<segments>')) {
        return req.prompt
          .replace(/<previous_context[\s\S]*?<\/previous_context>/g, '')
          .replace(/<seg id="(\d+)">([\s\S]*?)<\/seg>/g, (_, id, content: string) => `<seg id="${id}">TR: ${content}</seg>`);
      }
      return `TR: ${req.prompt}`;
    });

    const translator = new LiteraryTranslator({
      providerId: 'google',
      modelId: 'gemini-helium',
      sourceLanguage: 'English',
      targetLanguage: 'Turkish',
      isPaidTier: true,
      clientOverride: mock,
    });

    const settings: TranslationSettings = {
      providerId: 'google',
      modelId: 'gemini-helium',
      temperature: 0.3,
      targetTags: DEFAULT_TAGS,
      sourceLanguage: 'English',
      targetLanguage: 'Turkish',
      uiLang: 'tr',
      isPaidTier: true,
      hasPaidKey: true,
      bilingualMode: true,
    };

    const controller = new AbortController();
    const { epubBlob } = await processEpub(
      epubFile,
      settings,
      () => {},
      controller.signal,
      undefined,
      undefined,
      stats,
      translator
    );

    const blobBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(epubBlob);
    });
    const outZip = await new JSZip().loadAsync(blobBuffer);

    const outOpf = await outZip.file('OEBPS/content.opf')?.async('string');
    expect(outOpf).toContain('<dc:language>tr</dc:language>');
    expect(outOpf).toContain('TR: The Silent Harbor');

    const outNcx = await outZip.file('OEBPS/toc.ncx')?.async('string');
    expect(outNcx).toContain('TR: Chapter One');

    const outNav = await outZip.file('OEBPS/nav.xhtml')?.async('string');
    expect(outNav).toContain('TR: Chapter One');

    const outCh1 = await outZip.file('OEBPS/ch1.xhtml')?.async('string');
    expect(outCh1).toContain('TR: The fog rolled quietly');
    expect(outCh1).toContain('lit-bilingual-source'); // Bilingual source preserved!
    expect(outCh1).toContain('The fog rolled quietly');
  });
});
