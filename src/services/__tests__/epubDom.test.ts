import { describe, it, expect } from 'vitest';
import {
  applyBilingualRendering,
  detectEpub3NavHref,
  extractLeafTranslatableNodes,
  findDublinCoreElement,
  isNonTranslatableHtml,
  normalizeHtmlForXhtml,
  parseXhtmlDocument,
  serializeXhtmlDocument,
  setElementHtmlSafely,
  updateOpfLanguage,
} from '../epubDom';
import { DEFAULT_TAGS } from '../../design';

describe('epubDom — Leaf-Block DOM & XHTML Safety', () => {
  it('selects ONLY leaf translatable blocks in nested Calibre-style divs without double selection', () => {
    const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Chapter 1</title></head>
  <body>
    <div class="chapter" epub:type="chapter">
      <h1>Chapter One</h1>
      <div class="inner">
        <p id="p1">It was a bright cold day in April, and the clocks were striking thirteen.</p>
        <blockquote>
          <p id="p2">War is <em>peace</em>.</p>
        </blockquote>
      </div>
      <p><img src="cover.jpg" alt="cover"/></p>
      <p>* * *</p>
    </div>
  </body>
</html>`;

    const parsed = parseXhtmlDocument(xhtml);
    expect(parsed.isXml).toBe(true);

    const nodes = extractLeafTranslatableNodes(parsed.doc, DEFAULT_TAGS, parsed.isXml);
    expect(nodes.length).toBe(3);
    expect(nodes.map((n) => n.localName.toLowerCase())).toEqual(['h1', 'p', 'p']);
    expect(nodes[0].textContent).toBe('Chapter One');
    expect(nodes[1].getAttribute('id')).toBe('p1');
    expect(nodes[2].getAttribute('id')).toBe('p2');

    // Mutate all 3 leaf nodes and verify NONE became detached
    setElementHtmlSafely(parsed.doc, nodes[0], 'Birinci Bölüm', parsed.isXml);
    setElementHtmlSafely(parsed.doc, nodes[1], 'Nisan ayının soğuk & parlak bir günüydü.', parsed.isXml);
    setElementHtmlSafely(parsed.doc, nodes[2], 'Savaş <em>barıştır</em>.<br>Özgürlük köleliktir.', parsed.isXml);

    const serialized = serializeXhtmlDocument(parsed);
    expect(serialized).toContain('Birinci Bölüm');
    expect(serialized).toContain('soğuk &amp; parlak');
    expect(serialized).toContain('<em>barıştır</em>');
    expect(serialized).toContain('<br');
    expect(serialized).toContain('epub:type="chapter"');

    // Verify serialized output is still strictly valid XHTML!
    const reparsed = parseXhtmlDocument(serialized);
    expect(reparsed.isXml).toBe(true);
  });

  it('handles mixed-content divs safely without detaching child paragraphs', () => {
    const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <div class="mixed">
      Direct lead-in text before paragraph.
      <p>Inner paragraph text.</p>
    </div>
  </body>
</html>`;

    const parsed = parseXhtmlDocument(xhtml);
    const nodes = extractLeafTranslatableNodes(parsed.doc, DEFAULT_TAGS, parsed.isXml);
    expect(nodes.length).toBe(2);
    expect(nodes[0].getAttribute('data-lit-segment')).toBe('1');
    expect(nodes[1].localName.toLowerCase()).toBe('p');

    setElementHtmlSafely(parsed.doc, nodes[0], 'Paragraftan önceki doğrudan giriş.', parsed.isXml);
    setElementHtmlSafely(parsed.doc, nodes[1], 'İç paragraf metni.', parsed.isXml);

    const out = serializeXhtmlDocument(parsed);
    expect(out).toContain('Paragraftan önceki doğrudan giriş.');
    expect(out).toContain('İç paragraf metni.');
  });

  it('renders Bilingual EPUB nodes cleanly without duplicate IDs', () => {
    const xhtml = `<html xmlns="http://www.w3.org/1999/xhtml"><body><p id="para-7">Hello world.</p></body></html>`;
    const parsed = parseXhtmlDocument(xhtml);
    const nodes = extractLeafTranslatableNodes(parsed.doc, DEFAULT_TAGS, parsed.isXml);

    applyBilingualRendering(parsed.doc, nodes[0], 'Hello world.', 'Merhaba dünya.', parsed.isXml);
    const out = serializeXhtmlDocument(parsed);

    expect(out).toContain('lit-bilingual-source');
    expect(out).toContain('Hello world.');
    expect(out).toContain('Merhaba dünya.');
    // Ensure only one id="para-7" exists
    expect((out.match(/id="para-7"/g) || []).length).toBe(1);
  });

  it('normalizes HTML entities and void tags for XHTML', () => {
    const normalized = normalizeHtmlForXhtml('Tom & Jerry&nbsp;<br>next line');
    expect(normalized).toBe('Tom &amp; Jerry&#160;<br/>next line');
  });

  it('skips pure images, numbers, and dividers as non-translatable', () => {
    expect(isNonTranslatableHtml('<img src="a.png"/>')).toBe(true);
    expect(isNonTranslatableHtml('   &nbsp;  ')).toBe(true);
    expect(isNonTranslatableHtml('* * *')).toBe(true);
    expect(isNonTranslatableHtml('42')).toBe(true);
    expect(isNonTranslatableHtml('Once upon a time')).toBe(false);
  });

  it('detects EPUB 3 nav href and updates dc:language in OPF', () => {
    const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Sample Book</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="Text/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
</package>`;
    const doc = new DOMParser().parseFromString(opfXml, 'application/xml');
    expect(detectEpub3NavHref(doc)).toBe('Text/nav.xhtml');

    updateOpfLanguage(doc, 'tr');
    expect(findDublinCoreElement(doc, 'language')?.textContent).toBe('tr');
  });
});
