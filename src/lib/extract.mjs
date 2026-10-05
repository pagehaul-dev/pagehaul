// SPDX-License-Identifier: MIT
// ─── STRUCTURED EXTRACTION ────────────────────────────────────────────────────
// Multi-field CSS selector extraction with source attribution.
// Consumes: cheerio (existing dep), raw HTML.
// Max 37 keys (ScrapeGraphAI-100k constraint), max depth 5.
// Format: --extract 'title=h1|text,price=.price|text'

import { getCheerio, getDomPurify } from './lazy-deps.mjs';
import { PagehaulError, EXTRACTION_FAILED, CONTENT_BLOCKED } from './errors.mjs';
import { detectWaf } from './waf.mjs';
import { MAX_EXTRACT_VALUE_BYTES } from './constants.mjs';
import { getCached, setCache } from './cache.mjs';

const MAX_FIELDS = 37;

// The URL-bearing attributes whose VALUE must be scheme-checked in extracted HTML.
// why this replaced a hand-maintained CSS selector list: the previous scrub was
// `$('[href],[src],[action],[formaction]')` paired with a SEPARATE
// `['href','src','action','formaction','xlink:href']` array — two copies of one rule,
// already drifted. `cite` was in neither, so `<q cite="javascript:…">` shipped; and the
// inner loop tested `xlink:href` while no selector could ever select an element carrying
// ONLY that attribute, so that entry was dead. Doing the check inside the loop that
// already walks every element's attributes removes the second copy of the rule — the
// same shape format.mjs uses (`_URL_ATTR`, a452f16).
// `cite` is semantically a URL on <q>/<blockquote>. Kept deliberately narrow: `title`
// and `alt` legitimately hold prose that mentions a scheme, and blanking those is
// content loss in a scraper.
const _URL_ATTR = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'cite']);

// ponytail: shared XSS sanitization — used by extractStructured.
// Cheerio is primary sanitizer (strips dangerous tags, on* handlers, javascript: URIs).
// DOMPurify is defense-in-depth for mXSS and DOM clobbering — but happy-dom backend
// strips outermost <div> wrappers and fails to strip <script>, so we guard against
// corruption: if DOMPurify output is shorter (structure lost), fall back to cheerio.
function _sanitizeFragment(raw) {
  // Cheerio primary: strip dangerous tags, on* handlers, javascript: URIs
  const $ = getCheerio().load(raw);
  $('script, style, noscript, iframe, object, embed, meta').remove();
  $(
    'math, mtext, mtable, mglyph, ms, mi, mo, mn, semantics, annotation, ' +
      'menclose, munder, mover, munderover, msup, msub, msubsup, ' +
      'svg, foreignObject, textarea, xmp, plaintext',
  ).remove();
  $('form, input, select, option, button, label, fieldset, legend').remove();
  $('*').each((_, e) => {
    for (const attr of Object.keys(e.attribs || {})) {
      if (/^on/i.test(attr)) {
        $(e).removeAttr(attr);
        continue;
      }
      if (!_URL_ATTR.has(attr)) continue;
      const raw = e.attribs[attr];
      // decode before the scheme test (CRIT-1, same class as format.mjs) —
      // `java%73cript:` defeats a naive prefix read. Leading/interior whitespace
      // and case defeat a naive read too; the regex below handles both.
      let val;
      try {
        val = decodeURIComponent(raw);
      } catch {
        val = raw; // malformed %-sequence: test the raw value, do not throw
      }
      if (/^\s*(?:javascript|vbscript|livescript)\s*:/i.test(val)) {
        e.attribs[attr] = '';
      }
    }
  });
  const cheerioOut = $('body').html() || $.html();
  // DOMPurify defense-in-depth: mXSS, DOM clobbering — guarded against happy-dom
  // corruption (strips outermost <div> wrapper). If output is shorter, DOMPurify
  // removed structure it shouldn't have → fall back to cheerio output.
  const dpCleaned = getDomPurify().sanitize(cheerioOut, {
    ALLOWED_TAGS: [
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'p',
      'a',
      'img',
      'ul',
      'ol',
      'li',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'blockquote',
      'pre',
      'code',
      'em',
      'strong',
      'span',
      'div',
      'section',
      'article',
      'figure',
      'figcaption',
      'details',
      'summary',
      'br',
      'hr',
      'sup',
      'sub',
      'small',
      'del',
      'ins',
      'mark',
    ],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'width', 'height', 'class', 'id'],
    ALLOW_DATA_ATTR: false,
  });
  return dpCleaned.length >= cheerioOut.length ? dpCleaned : cheerioOut;
}

// ─── Adaptive Element Relocation ────────────────────────────────────────────
// Source: Scrapling's auto_match — element fingerprints survive site redesigns.
// When a CSS selector returns empty, scan candidates by similarity score.
// Three signals: tag match (50%), class overlap (30%), attribute overlap (20%).
const _SIMILARITY_THRESHOLD = 0.4;
const MAX_CANDIDATES = 500;

/**
 * Extract structural hints from a CSS selector for fingerprinting.
 * Pulls tag name, class names, and id from simple selectors (not combinators).
 * @param {string} selector - CSS selector string
 * @returns {{ tag?: string, classes: string[], id?: string }}
 */
function _fingerprintFromSelector(selector) {
  const result = { classes: [], id: undefined, tag: undefined };
  // take the rightmost simple selector (after last combinator)
  const simple =
    selector
      .split(/[>+~\s]+/)
      .pop()
      ?.trim() || selector;
  // strip pseudo-classes/elements and attribute selectors for tag/class extraction
  const cleaned = simple.replace(/:[^:]+(?=\s*$)/, '').replace(/\[[^\]]*\]/g, '');
  // extract id
  const idMatch = cleaned.match(/#([a-zA-Z0-9_-]+)/);
  if (idMatch) result.id = idMatch[1];
  // extract classes
  const classMatches = cleaned.matchAll(/\.([a-zA-Z0-9_-]+)/g);
  for (const m of classMatches) result.classes.push(m[1]);
  // extract tag (first identifier that's not . or #)
  const tagMatch = cleaned
    .replace(/#[^#.]+/g, '')
    .replace(/\.([^.]+)/g, '')
    .match(/^([a-zA-Z][a-zA-Z0-9]*)/);
  if (tagMatch) result.tag = tagMatch[1].toLowerCase();
  return result;
}

/**
 * Compute similarity between a fingerprint and a cheerio element (0–1).
 * @param {{ tag?: string, classes: string[], id?: string }} fp - Selector fingerprint
 * @param {Object} el - Cheerio element
 * @returns {number} Similarity score 0–1
 */
function _elementSimilarity(fp, el) {
  const elTag = (el.tagName || el.name || '').toLowerCase();
  const elClasses = (el.attribs?.class || '').split(/\s+/).filter(Boolean);
  const elId = el.attribs?.id;

  // Signal 1: tag match (50%)
  const tagScore = fp.tag && elTag ? (fp.tag === elTag ? 1 : 0) : 0.5;

  // Signal 2: class overlap (30%) — Jaccard-ish on expected vs actual
  let classScore;
  if (fp.classes.length > 0 || elClasses.length > 0) {
    const fpSet = new Set(fp.classes);
    let overlap = 0;
    for (const c of elClasses) if (fpSet.has(c)) overlap++;
    const union = fpSet.size + elClasses.length - overlap;
    classScore = union > 0 ? overlap / union : 0;
  } else {
    classScore = 0.5; // neither has classes — neutral
  }

  // Signal 3: id match (20%)
  const idScore = fp.id && elId ? (fp.id === elId ? 1 : 0) : fp.id || elId ? 0 : 0.5;

  return tagScore * 0.5 + classScore * 0.3 + idScore * 0.2;
}

/**
 * Adaptive relocation — when a selector fails, find the best matching element
 * by scanning candidates and scoring by fingerprint similarity.
 * @param {string} selector - The failed CSS selector
 * @param {Object} $ - Loaded cheerio instance
 * @returns {{ el: Object|null, score: number }} Best match and its similarity score
 */
function adaptiveRelocate(selector, $) {
  const fp = _fingerprintFromSelector(selector);
  // candidates: filter by tag if known, otherwise scan all elements
  // ponytail: cap candidates at 500 to prevent O(n) scan on adversarial large HTML
  const candidates = (fp.tag ? $(fp.tag).toArray() : $('*').toArray()).slice(0, MAX_CANDIDATES);
  let best = null;
  let bestScore = 0;
  for (const el of candidates) {
    const s = _elementSimilarity(fp, el);
    if (s > bestScore) {
      bestScore = s;
      best = el;
    }
  }
  if (best && bestScore >= _SIMILARITY_THRESHOLD) {
    return { el: $(best), score: bestScore };
  }
  return { el: null, score: 0 };
}

// ponytail: named presets — sugar over raw specs for common extraction patterns.
// Each maps a preset name to an extraction spec string.
const EXTRACTOR_PRESETS = {
  article:
    'title=h1|text,author=:is(.author,.byline)|text,date=time[datetime]|attr:datetime,content=article|html',
  product:
    'title=h1|text,price=:is(.price,.product-price)|text,image=img.product-image|src,description=.product-description|html',
  metadata:
    'title=meta[property="og:title"]|attr:content,description=meta[property="og:description"]|attr:content,image=meta[property="og:image"]|attr:content',
};

/**
 * Resolve a preset name to an extraction spec. Returns the spec as-is if no match.
 * @param {string} specOrPreset - Preset name or raw spec string
 * @returns {string} Extraction spec
 */
function resolvePreset(specOrPreset) {
  return EXTRACTOR_PRESETS[specOrPreset] || specOrPreset;
}

/**
 * Fetch a URL via HTTP tiers (light → ultralight fallback) and extract structured data.
 * Deduplicates the identical fetch+extract pattern across CLI, HTTP, and MCP entry points.
 * Handles LLM extraction for |llm: and |json: attr fields after CSS extraction.
 * @param {string} url - URL to fetch and extract from
 * @param {string} spec - Extraction spec string (e.g. "title=h1|text")
 * @param {Object} [opts] - Options
 * @param {number} [opts.timeout] - Fetch timeout in ms (default: 15000)
 * @param {boolean} [opts.llmExtract] - Enable LLM extraction for |llm: and |json: fields
 * @returns {Promise<Object>} Extracted data with source attribution
 */
export async function fetchAndExtract(url, spec, { timeout, llmExtract: llmEnabled, _jar } = {}) {
  const { fetchLight, fetchUltraLight } = await import('./fetch.mjs');
  const resolved = resolvePreset(spec);
  const cached = getCached(url);
  if (cached !== null) {
    if (!llmEnabled) return extractStructured(cached, resolved, url);
    return await _extractWithLlm(cached, resolved, url);
  }
  let html;
  try {
    html = await fetchLight(url, { timeout: timeout || 15000, _jar });
  } catch {
    // ponytail: fallback to ultralight if light fails (e.g. anti-bot pages)
    html = await fetchUltraLight(url, { timeout: timeout || 15000 });
  }
  setCache(url, html);
  // Outcome gate: detectWaf + short HTML → challenge page, don't extract null fields
  const waf = detectWaf(html);
  if (waf?.detected && html.length < 1000) {
    throw new PagehaulError(CONTENT_BLOCKED, `Outcome gate: waf-challenge (extract)`);
  }
  if (!llmEnabled) return extractStructured(html, resolved, url);
  return await _extractWithLlm(html, resolved, url);
}

/**
 * Parse --extract spec string into structured extraction plan.
 * @param {string} spec - e.g. "title=h1|text,price=.price|text"
 * @returns {Array<{field: string, selector: string, attr: string}>}
 * @throws {Error} If spec is invalid or exceeds 37 fields
 */
// ponytail: split on commas while respecting CSS pseudo-class parens —
// `:is(.author,.byline)` contains a comma inside parens that must NOT split.
function _splitFields(spec) {
  const parts = [];
  let current = '';
  let depth = 0;
  for (const ch of spec) {
    if (ch === '(') {
      depth++;
      current += ch;
    } else if (ch === ')') {
      depth--;
      current += ch;
    } else if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function parseExtractSpec(spec) {
  if (!spec || typeof spec !== 'string') {
    throw new PagehaulError(EXTRACTION_FAILED, 'Extract spec must be a non-empty string');
  }

  const parts = _splitFields(spec);
  if (parts.length > MAX_FIELDS) {
    throw new PagehaulError(
      EXTRACTION_FAILED,
      `Extract spec exceeds ${MAX_FIELDS} fields (got ${parts.length})`,
    );
  }

  return parts.map((part, i) => {
    const eqIdx = part.indexOf('=');
    if (eqIdx < 0)
      throw new PagehaulError(
        EXTRACTION_FAILED,
        `Invalid field at position ${i}: "${part}" — expected field=selector|attr`,
      );

    const field = part.slice(0, eqIdx).trim();
    const rest = part.slice(eqIdx + 1);
    const pipeIdx = rest.lastIndexOf('|');

    let selector, attr;
    if (pipeIdx === -1) {
      selector = rest.trim();
      attr = 'text';
    } else {
      selector = rest.slice(0, pipeIdx).trim();
      attr = rest.slice(pipeIdx + 1).trim() || 'text';
    }

    if (!field) throw new PagehaulError(EXTRACTION_FAILED, `Empty field name at position ${i}`);
    if (!selector)
      throw new PagehaulError(EXTRACTION_FAILED, `Empty selector for field "${field}"`);
    // SEC-AUDIT: cap selector length to prevent ReDoS on adversarial selectors (MED-6)
    if (selector.length > 200) {
      throw new PagehaulError(
        EXTRACTION_FAILED,
        `Selector for "${field}" exceeds 200 chars (got ${selector.length})`,
      );
    }
    // Security: reject prototype-polluting field names — prevents Object prototype pollution
    const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];
    if (FORBIDDEN.some((f) => field.includes(f))) {
      throw new PagehaulError(EXTRACTION_FAILED, `Invalid field name: "${field}"`);
    }
    if (!/^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(field)) {
      throw new PagehaulError(EXTRACTION_FAILED, `Invalid field name: "${field}"`);
    }

    return { field, selector, attr };
  });
}

/**
 * Extract structured data from HTML using CSS selectors.
 * Returns plain object with field names as keys (not a class instance).
 * @param {string} html - Raw HTML
 * @param {string} spec - Extraction spec string (e.g. "title=h1|text")
 * @param {string} url - Source URL (for attribution)
 * @returns {Object} Extracted data with source attribution
 */
export function extractStructured(html, spec, url) {
  if (!html) throw new PagehaulError(EXTRACTION_FAILED, 'HTML content is required');
  if (!spec) throw new PagehaulError(EXTRACTION_FAILED, 'Extract spec is required');

  const plan = parseExtractSpec(spec);
  const $ = getCheerio().load(html);
  const fields = {};

  for (const { field, selector, attr } of plan) {
    let el = $(selector).first();
    // ponytail: adaptive relocation — when selector fails, fingerprint-scan for closest match
    if (el.length === 0) {
      const { el: best } = adaptiveRelocate(selector, $);
      if (best) el = best;
    }
    if (el.length === 0) {
      fields[field] = { value: null, selector, offset: -1 };
      continue;
    }

    let value;
    if (attr === 'text') {
      value = el.text().replace(/\s+/g, ' ').trim();
    } else if (attr === 'html') {
      value = _sanitizeFragment($.html(el).trim());
    } else {
      value = el.attr(attr) || null;
    }

    // ponytail: offset via indexOf in raw HTML — finds first occurrence of element's outer HTML.
    // Exact offset for multi-match requires parsing each match position.
    const outer = $.html(el);
    const offset = html.indexOf(outer);

    // why F26: cap field values to prevent container-matched selectors from exploding output
    const capped =
      typeof value === 'string' && value.length > MAX_EXTRACT_VALUE_BYTES
        ? value.slice(0, MAX_EXTRACT_VALUE_BYTES) + ' [truncated]'
        : value;
    fields[field] = { value: capped, selector, offset };
  }

  return {
    fields,
    meta: { url, fieldCount: plan.length },
  };
}

// ─── Schema-Driven Extraction ───────────────────────────────────────────────
// Source: Firecrawl extract endpoint, ScrapeGraphAI schema-based extraction.
// JSON schema defines fields with fallback selectors, defaults, and type coercion.
// Schema: { fields: [{ name, selectors: ['h1', '.title'], attr, default, type }] }

// ─── LLM Extraction ───────────────────────────────────────────────────────
// Fields with |llm:<prompt> or |json:<schema> attrs are extracted via LLM.
// extractStructured stays sync — LLM routing happens here in fetchAndExtract.

/**
 * Run CSS extraction then route LLM fields through the LLM client.
 * @param {string} html - Raw HTML
 * @param {string} spec - Extraction spec
 * @param {string} url - Source URL
 * @returns {Promise<Object>} Extraction result
 */
async function _extractWithLlm(html, spec, url) {
  const plan = parseExtractSpec(spec);
  const llmFields = plan.filter((p) => p.attr.startsWith('llm:') || p.attr.startsWith('json:'));

  if (llmFields.length === 0) {
    return extractStructured(html, spec, url);
  }

  // CSS extraction first (sync) — skip LLM fields to avoid wasted work
  const $ = getCheerio().load(html);
  const fields = {};
  for (const { field, selector, attr } of plan) {
    if (attr.startsWith('llm:') || attr.startsWith('json:')) continue;

    let el = $(selector).first();
    if (el.length === 0) {
      const { el: best } = adaptiveRelocate(selector, $);
      if (best) el = best;
    }
    if (el.length === 0) {
      fields[field] = { value: null, selector, offset: -1 };
      continue;
    }
    let value;
    if (attr === 'text') {
      value = el.text().replace(/\s+/g, ' ').trim();
    } else if (attr === 'html') {
      value = _sanitizeFragment($.html(el).trim());
    } else {
      value = el.attr(attr) || null;
    }
    const outer = $.html(el);
    const offset = html.indexOf(outer);
    // why F26: cap field values to prevent container-matched selectors from exploding output
    const capped =
      typeof value === 'string' && value.length > MAX_EXTRACT_VALUE_BYTES
        ? value.slice(0, MAX_EXTRACT_VALUE_BYTES) + ' [truncated]'
        : value;
    fields[field] = { value: capped, selector, offset };
  }

  // LLM extraction — batch all LLM fields into a single call
  const { getLlmConfig, callLlm } = await import('./llm-client.mjs');
  const config = getLlmConfig();

  const promptParts = llmFields.map((p) => {
    if (p.attr.startsWith('json:')) {
      try {
        const schema = JSON.parse(p.attr.slice(5));
        return `Field "${p.field}" — extract using this JSON schema: ${JSON.stringify(schema)}`;
      } catch {
        return `Field "${p.field}" — extract as JSON object from selector "${p.selector}"`;
      }
    }
    return `Field "${p.field}" — ${p.attr.slice(4)} (from selector "${p.selector}")`;
  });

  // Use first json: schema for structured output if available
  const firstJson = llmFields.find((p) => p.attr.startsWith('json:'));
  let schema;
  if (firstJson) {
    try {
      schema = JSON.parse(firstJson.attr.slice(5));
    } catch {
      /* no schema */
    }
  }

  // Build schema from llmFields if no explicit json: schema provided
  if (!schema && llmFields.length > 0) {
    schema = {
      type: 'object',
      properties: {},
      required: llmFields.map((p) => p.field),
    };
    for (const p of llmFields) {
      const desc = p.attr.startsWith('llm:')
        ? p.attr.slice(4)
        : `Extract from selector "${p.selector}"`;
      schema.properties[p.field] = { type: 'string', description: desc };
    }
  }

  const result = await callLlm({
    ...config,
    prompt: promptParts.join('\n'),
    html,
    schema,
  });

  // Parse LLM response
  let parsed;
  try {
    parsed = JSON.parse(result.text);
  } catch {
    // Freeform text response — assign to first LLM field
    if (llmFields.length === 1) {
      fields[llmFields[0].field] = {
        value: result.text.trim(),
        selector: llmFields[0].selector,
        offset: -1,
        llm: true,
      };
      return { fields, meta: { url, fieldCount: plan.length } };
    }
    // Multiple fields but non-JSON — best effort split by newlines
    const lines = result.text.split('\n').filter(Boolean);
    for (let i = 0; i < llmFields.length; i++) {
      const val = lines[i] || null;
      fields[llmFields[i].field] = {
        value: val,
        selector: llmFields[i].selector,
        offset: -1,
        llm: true,
      };
    }
    return { fields, meta: { url, fieldCount: plan.length } };
  }

  // Structured response — map JSON keys to fields
  for (const p of llmFields) {
    const val = parsed[p.field] ?? parsed[p.selector] ?? null;
    fields[p.field] = { value: val, selector: p.selector, offset: -1, llm: true };
  }

  return { fields, meta: { url, fieldCount: plan.length } };
}

/**
 * High-level LLM extraction — called by MCP server with llmPrompt parameter.
 * @param {string} html - HTML content
 * @param {string} prompt - LLM extraction prompt
 * @param {Object} [opts]
 * @param {string} [opts.url] - Source URL
 * @param {Object} [opts.schema] - JSON Schema for structured output
 * @returns {Promise<Object>}
 */
export async function llmExtract(html, prompt, { url = '', schema } = {}) {
  const { getLlmConfig, callLlm } = await import('./llm-client.mjs');
  const config = getLlmConfig();
  const result = await callLlm({ ...config, prompt, html, schema });

  let data;
  try {
    data = JSON.parse(result.text);
  } catch {
    data = { answer: result.text.trim() };
  }

  return {
    fields: { result: { value: data, selector: 'llm', offset: -1, llm: true } },
    meta: { url, fieldCount: 1 },
  };
}
