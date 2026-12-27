import JSZip from 'jszip';

export interface ParsedXhtml {
  doc: Document;
  isXml: boolean;
  xmlProlog: string;
}

const NON_TRANSLATABLE_ONLY_TAGS = new Set([
  'img', 'svg', 'hr', 'br', 'meta', 'link', 'style', 'script', 'audio', 'video', 'source', 'canvas', 'iframe',
]);

/**
 * Checks whether an HTML snippet contains actual human-readable text worth translating.
 * Skips pure images, SVGs, whitespace/&nbsp;, pure numbers, Roman numerals, or decorative dividers (* * *).
 */
export function isNonTranslatableHtml(htmlSnippet: string): boolean {
  const s = htmlSnippet.trim();
  if (!s) return true;
  if (/^<img\b[^>]*\/?>$/i.test(s)) return true;
  if (/^<svg\b[\s\S]*?<\/svg>$/i.test(s)) return true;

  const plainText = s
    .replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!plainText) return true;

  // Skip pure numbers, decorative bullets/stars/dashes, or bare punctuation
  if (/^[\d\s.,:;!?'"()[\]{}<>/*\-–—•·~_=+|\\]+$/.test(plainText)) {
    return true;
  }

  return false;
}

/**
 * Parses EPUB XHTML content safely.
 * Prefers strict "application/xhtml+xml" to preserve XML namespaces, epub:type attributes,
 * self-closing tags, and SVG; gracefully falls back to "text/html" for malformed EPUBs.
 */
export function parseXhtmlDocument(content: string): ParsedXhtml {
  const parser = new DOMParser();

  // Preserve leading XML declaration / DOCTYPE so we can restore it cleanly if needed
  const prologMatch = content.match(/^(\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!DOCTYPE[^>]*>\s*)?)/i);
  const xmlProlog = prologMatch ? prologMatch[1] : '';

  try {
    const xmlDoc = parser.parseFromString(content, 'application/xhtml+xml');
    const parseError = xmlDoc.querySelector('parsererror');
    if (!parseError && xmlDoc.documentElement && xmlDoc.documentElement.localName !== 'parsererror') {
      return { doc: xmlDoc, isXml: true, xmlProlog };
    }
  } catch {
    // Fall through to HTML parser
  }

  const htmlDoc = parser.parseFromString(content, 'text/html');
  return { doc: htmlDoc, isXml: false, xmlProlog };
}

/**
 * Serializes a modified EPUB document back to string, maintaining valid XHTML formatting.
 */
export function serializeXhtmlDocument(parsed: ParsedXhtml): string {
  const serializer = new XMLSerializer();
  let serialized = serializer.serializeToString(parsed.doc);

  // Restore original <?xml ...?> prolog if XMLSerializer omitted it on an XML document
  if (parsed.isXml && parsed.xmlProlog.trim().startsWith('<?xml') && !serialized.trimStart().startsWith('<?xml')) {
    const xmlDeclMatch = parsed.xmlProlog.match(/<\?xml[\s\S]*?\?>/i);
    if (xmlDeclMatch) {
      serialized = `${xmlDeclMatch[0]}\n${serialized}`;
    }
  }

  return serialized;
}

function hasDirectMeaningfulText(el: Element): boolean {
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 3) {
      const txt = (child.nodeValue || '').replace(/\u00a0/g, ' ').trim();
      if (txt.length > 0 && !/^[\d\s.,:;!?'"()[\]{}<>/*\-–—•·~_=+|\\]+$/.test(txt)) {
        return true;
      }
    }
  }
  return false;
}

function hasDescendantMatching(el: Element, targetTagSet: Set<string>): boolean {
  const descendants = el.getElementsByTagName('*');
  for (let i = 0; i < descendants.length; i++) {
    const tag = descendants[i].localName.toLowerCase();
    if (targetTagSet.has(tag)) {
      return true;
    }
  }
  return false;
}

function isInsideSkippedSubtree(el: Element): boolean {
  let parent = el.parentElement;
  while (parent) {
    const tag = parent.localName.toLowerCase();
    if (tag === 'head' || tag === 'script' || tag === 'style' || tag === 'svg') {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Wraps direct inline/text runs inside a mixed-content container (e.g. <div>Intro <p>Body</p></div>)
 * into inline <span data-lit-segment="1"> elements so that leaf-block selection translates every
 * piece of text WITHOUT detaching child block elements or double-translating them.
 */
function wrapMixedContentTextRuns(doc: Document, container: Element, targetTagSet: Set<string>, isXml: boolean): Element[] {
  const createdWrappers: Element[] = [];
  const children = Array.from(container.childNodes);
  let currentRun: Node[] = [];

  const flushRun = (insertBeforeNode: Node | null) => {
    if (currentRun.length === 0) return;
    const hasText = currentRun.some((n) => {
      const text = (n.textContent || '').replace(/\u00a0/g, ' ').trim();
      return text.length > 0 && !/^[\d\s.,:;!?'"()[\]{}<>/*\-–—•·~_=+|\\]+$/.test(text);
    });
    if (hasText) {
      const span = isXml
        ? doc.createElementNS('http://www.w3.org/1999/xhtml', 'span')
        : doc.createElement('span');
      span.setAttribute('data-lit-segment', '1');
      container.insertBefore(span, insertBeforeNode);
      for (const node of currentRun) {
        span.appendChild(node);
      }
      createdWrappers.push(span);
    }
    currentRun = [];
  };

  for (const child of children) {
    if (child.nodeType === 1) {
      const childEl = child as Element;
      const tag = childEl.localName.toLowerCase();
      if (targetTagSet.has(tag) || hasDescendantMatching(childEl, targetTagSet)) {
        flushRun(child);
        continue;
      }
    }
    currentRun.push(child);
  }
  flushRun(null);

  return createdWrappers;
}

/**
 * Extracts ONLY leaf translatable block elements from an EPUB document.
 *
 * Solves the classic detached-DOM / double-translation bug where selecting both
 * <div class="chapter"> and its inner <p> children caused the chapter to be translated twice
 * and detached inner nodes from the live DOM tree.
 */
export function extractLeafTranslatableNodes(
  doc: Document,
  targetTags: string[],
  isXml: boolean = true
): Element[] {
  const targetTagSet = new Set(targetTags.map((t) => t.toLowerCase()));
  const body = doc.body || doc.getElementsByTagName('body')[0] || doc.documentElement;
  if (!body) return [];

  const candidates = Array.from(body.getElementsByTagName('*')).filter((el) =>
    targetTagSet.has(el.localName.toLowerCase())
  );

  const selected = new Set<Element>();
  const ordered: Element[] = [];

  const pushUnique = (el: Element) => {
    if (selected.has(el)) return;
    if (NON_TRANSLATABLE_ONLY_TAGS.has(el.localName.toLowerCase())) return;
    if (isNonTranslatableHtml(el.innerHTML)) return;
    selected.add(el);
    ordered.push(el);
  };

  for (const el of candidates) {
    if (isInsideSkippedSubtree(el)) continue;

    // Skip if an already-selected ancestor owns this element's innerHTML
    let ancestorSelected = false;
    let parent = el.parentElement;
    while (parent) {
      if (selected.has(parent)) {
        ancestorSelected = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (ancestorSelected) continue;

    if (hasDescendantMatching(el, targetTagSet)) {
      // Wrapper element (e.g. <div class="chapter"> containing <p> children).
      // Only handle direct text runs if it has mixed content; otherwise skip wrapper cleanly!
      if (hasDirectMeaningfulText(el)) {
        const wrappers = wrapMixedContentTextRuns(doc, el, targetTagSet, isXml);
        for (const w of wrappers) {
          pushUnique(w);
        }
      }
      continue;
    }

    pushUnique(el);
  }

  return ordered;
}

/**
 * Normalizes common HTML fragments emitted by LLMs into strict XHTML-safe markup
 * (self-closing void tags, escaped bare ampersands, numeric nbsp).
 */
export function normalizeHtmlForXhtml(html: string): string {
  return html
    // Escape bare ampersands that are not valid XML entities
    .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);)/g, (_match, offset, str) => {
      // Convert HTML &nbsp; to XML-safe &#160;
      if (str.slice(offset, offset + 6).toLowerCase() === '&nbsp;') {
        return '&';
      }
      return '&amp;';
    })
    .replace(/&nbsp;/gi, '&#160;')
    // Self-close common HTML void tags if not already self-closed
    .replace(/<(br|hr|img|wbr|col|area|base|embed|input|meta|link|param|source|track)(\b[^>]*?)(?<!\/)>/gi, '<$1$2/>');
}

function importHtmlNodeToXmlDoc(xmlDoc: Document, sourceNode: Node): Node {
  if (sourceNode.nodeType === 3) {
    return xmlDoc.createTextNode(sourceNode.nodeValue || '');
  }
  if (sourceNode.nodeType === 1) {
    const srcEl = sourceNode as Element;
    const tagName = srcEl.localName.toLowerCase();
    const ns = 'http://www.w3.org/1999/xhtml';
    const newEl = xmlDoc.createElementNS(ns, tagName);
    for (let i = 0; i < srcEl.attributes.length; i++) {
      const attr = srcEl.attributes[i];
      try {
        newEl.setAttribute(attr.name, attr.value);
      } catch {
        // Ignore invalid XML attribute names emitted by model
      }
    }
    for (let i = 0; i < srcEl.childNodes.length; i++) {
      newEl.appendChild(importHtmlNodeToXmlDoc(xmlDoc, srcEl.childNodes[i]));
    }
    return newEl;
  }
  return xmlDoc.createTextNode('');
}

/**
 * Safely replaces the contents of an Element inside either an XHTML XML document
 * or an HTML document without ever throwing XMLSyntaxError on unescaped entities or HTML void tags.
 */
export function setElementHtmlSafely(
  doc: Document,
  element: Element,
  translatedHtml: string,
  isXml: boolean
): void {
  if (!isXml) {
    element.innerHTML = translatedHtml;
    return;
  }

  const normalized = normalizeHtmlForXhtml(translatedHtml);
  const parser = new DOMParser();

  // Attempt strict XHTML fragment parse first
  try {
    const wrapped = `<div xmlns="http://www.w3.org/1999/xhtml">${normalized}</div>`;
    const fragDoc = parser.parseFromString(wrapped, 'application/xhtml+xml');
    if (!fragDoc.querySelector('parsererror') && fragDoc.documentElement) {
      while (element.firstChild) {
        element.removeChild(element.firstChild);
      }
      const children = Array.from(fragDoc.documentElement.childNodes);
      for (const child of children) {
        element.appendChild(doc.importNode(child, true));
      }
      return;
    }
  } catch {
    // Fall back to HTML parser -> clean XML DOM reconstruction
  }

  // Fallback: parse leniently as HTML and rebuild clean XHTML-namespaced DOM nodes
  const fallbackHtmlDoc = parser.parseFromString(`<div>${translatedHtml}</div>`, 'text/html');
  const container = fallbackHtmlDoc.body.firstElementChild;
  if (container) {
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
    for (let i = 0; i < container.childNodes.length; i++) {
      element.appendChild(importHtmlNodeToXmlDoc(doc, container.childNodes[i]));
    }
  } else {
    element.textContent = translatedHtml.replace(/<[^>]*>/g, '');
  }
}

/**
 * Applies Bilingual (Dual-Language) rendering: preserves the original text cleanly
 * right above the translated block with subtle visual separation.
 */
export function applyBilingualRendering(
  doc: Document,
  element: Element,
  originalHtml: string,
  translatedHtml: string,
  isXml: boolean
): void {
  const parent = element.parentNode;
  if (parent && element.localName.toLowerCase() !== 'span') {
    const clone = element.cloneNode(false) as Element;
    clone.removeAttribute('id'); // Avoid duplicate IDs in EPUB XHTML
    const existingClass = clone.getAttribute('class') || '';
    clone.setAttribute('class', `${existingClass} lit-bilingual-source`.trim());
    const existingStyle = clone.getAttribute('style') || '';
    clone.setAttribute(
      'style',
      `${existingStyle ? `${existingStyle}; ` : ''}opacity: 0.68; font-size: 0.9em; margin-bottom: 0.25em;`
    );
    setElementHtmlSafely(doc, clone, originalHtml, isXml);
    parent.insertBefore(clone, element);
    setElementHtmlSafely(doc, element, translatedHtml, isXml);
  } else {
    // Inline fallback for wrapped spans
    const combined = `<span style="opacity:0.68;font-size:0.9em;">${originalHtml}</span><br/>${translatedHtml}`;
    setElementHtmlSafely(doc, element, combined, isXml);
  }
}

/**
 * Extracts a representative prose sample from early content chapters of the EPUB
 * so the literary analysis model reads the author's real voice instead of guessing from title alone.
 */
export async function extractSampleProse(
  epubZip: JSZip,
  processList: string[],
  targetTags: string[],
  maxChars: number = 3500
): Promise<string> {
  const samples: string[] = [];
  let totalLen = 0;

  for (const path of processList) {
    if (totalLen >= maxChars) break;
    const content = await epubZip.file(path)?.async('string');
    if (!content) continue;

    const parsed = parseXhtmlDocument(content);
    const leafNodes = extractLeafTranslatableNodes(parsed.doc, targetTags, parsed.isXml);

    // Combine paragraph text for this file
    const fileParagraphs: string[] = [];
    let fileCharCount = 0;

    for (const node of leafNodes) {
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length < 25) continue; // Skip short headings / copyright lines
      fileParagraphs.push(text);
      fileCharCount += text.length;
    }

    // Skip cover / title / tiny frontmatter pages if we still have more chapters ahead
    if (fileCharCount < 180 && processList.length > 3) continue;

    for (const para of fileParagraphs) {
      if (totalLen + para.length > maxChars) {
        const remaining = maxChars - totalLen;
        if (remaining > 120) {
          samples.push(para.slice(0, remaining) + '...');
          totalLen = maxChars;
        }
        break;
      }
      samples.push(para);
      totalLen += para.length + 2;
    }
  }

  return samples.join('\n\n');
}

/**
 * Resolves a human-readable chapter title from an XHTML document (first heading or <title> or filename).
 */
export function extractChapterTitle(doc: Document, fallbackPath: string): string {
  const heading = doc.querySelector('h1, h2, h3');
  const headingText = heading?.textContent?.replace(/\s+/g, ' ').trim();
  if (headingText && headingText.length > 0 && headingText.length <= 120) {
    return headingText;
  }
  const titleEl = doc.querySelector('title');
  const titleText = titleEl?.textContent?.replace(/\s+/g, ' ').trim();
  if (titleText && titleText.length > 0 && titleText.toLowerCase() !== 'unknown') {
    return titleText;
  }
  return fallbackPath.split('/').pop() || fallbackPath;
}

/**
 * Detects an EPUB 3 Navigation Document (<item properties="...nav...">) inside the OPF manifest.
 */
export function detectEpub3NavHref(opfDoc: Document): string | undefined {
  const manifestItems = Array.from(opfDoc.querySelectorAll('manifest > item'));
  for (const item of manifestItems) {
    const props = (item.getAttribute('properties') || '').split(/\s+/);
    if (props.includes('nav')) {
      const href = item.getAttribute('href');
      if (href) return href;
    }
  }
  return undefined;
}

/**
 * Finds a Dublin Core metadata element (e.g., title, creator, description, language)
 * reliably across strict XML namespaces (dc:*) and unprefixed OPF variants.
 */
export function findDublinCoreElement(opfDoc: Document, localName: string): Element | null {
  const dcNs = 'http://purl.org/dc/elements/1.1/';
  const byNs = opfDoc.getElementsByTagNameNS(dcNs, localName);
  if (byNs && byNs.length > 0) return byNs[0];

  const target = localName.toLowerCase();
  const all = opfDoc.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName.toLowerCase() === target || el.tagName.toLowerCase() === `dc:${target}`) {
      return el;
    }
  }
  return null;
}

/**
 * Updates <dc:language> in the OPF package metadata to reflect the target language BCP-47 code.
 */
export function updateOpfLanguage(opfDoc: Document, targetLangCode: string): void {
  if (!targetLangCode) return;
  const langNode = findDublinCoreElement(opfDoc, 'language');
  if (langNode) {
    langNode.textContent = targetLangCode;
  }
}
