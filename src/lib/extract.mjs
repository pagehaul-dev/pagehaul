// SPDX-License-Identifier: MIT
// ─── STRUCTURED EXTRACTION ────────────────────────────────────────────────────
// Multi-field CSS selector extraction with source attribution.
// Consumes: cheerio (existing dep), raw HTML.
// Max 37 keys (ScrapeGraphAI-100k constraint), max depth 5.
// Format: --extract 'title=h1|text,price=.price|text'

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// ponytail: lazy cheerio — ~5MB saved on import, loaded on first use
let _cheerio = null;
function _getCheerio() {
  return _cheerio || (_cheerio = require('cheerio'));
}
// ponytail: lazy DOMPurify — same pattern as format.mjs, ~30-50MB deferred to first use
let _domPurify = null;
function _getDomPurify() {
  if (!_domPurify) {
    const { Window } = require('happy-dom');
    const DOMPurify = require('dompurify');
    _domPurify = DOMPurify(new Window());
  }
  return _domPurify;
}
import { PagehaulError, EXTRACTION_FAILED } from './errors.mjs';
import { getCached, setCache } from './cache.mjs';

const MAX_FIELDS = 37;

// ponytail: shared XSS sanitization — deduplicated from extractStructured + extractWithSchema.
// DOMPurify handles mXSS, on* handlers, javascript: URIs, DOM clobbering.
// Cheerio post-pass is defense-in-depth for happy-dom backend edge cases.
function _sanitizeFragment(raw) {
  // DOMPurify: cure53 XSS prevention — handles mXSS, on* handlers, javascript: URIs
  const cleaned = _getDomPurify().sanitize(raw, {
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
  // Cheerio defense-in-depth — strips what DOMPurify+happy-dom may let through
  const $frag = _getCheerio().load(cleaned);
  $frag('script, style, noscript, iframe, object, embed, meta').remove();
  $frag(
    'math, mtext, mtable, mglyph, ms, mi, mo, mn, semantics, annotation, ' +
      'menclose, munder, mover, munderover, msup, msub, msubsup, ' +
      'svg, foreignObject, textarea, xmp, plaintext',
  ).remove();
  $frag('form, input, select, option, button, label, fieldset, legend').remove();
  $frag('*').each((_, e) => {
    for (const a of Object.keys(e.attribs || {})) {
      if (/^on/i.test(a)) $frag(e).removeAttr(a);
    }
  });
  $frag('[href],[src],[action],[formaction]').each((_, el) => {
    for (const attr of ['href', 'src', 'action', 'formaction', 'xlink:href']) {
      const val = el.attribs?.[attr];
      if (val && /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(val)) {
        el.attribs[attr] = '';
      }
    }
  });
  return $frag('body').html() || $frag.html();
}

// ─── Adaptive Element Relocation ────────────────────────────────────────────
// Source: Scrapling's auto_match — element fingerprints survive site redesigns.
// When a CSS selector returns empty, scan candidates by similarity score.
// Three signals: tag match (50%), class overlap (30%), attribute overlap (20%).
const _SIMILARITY_THRESHOLD = 0.35;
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
 * @param {string} url - URL to fetch and extract from
 * @param {string} spec - Extraction spec string (e.g. "title=h1|text")
 * @param {Object} [opts] - Options
 * @param {number} [opts.timeout] - Fetch timeout in ms (default: 15000)
 * @returns {Promise<Object>} Extracted data with source attribution
 */
export async function fetchAndExtract(url, spec, { timeout } = {}) {
  const { fetchLight, fetchUltraLight } = await import('./fetch.mjs');
  const resolved = resolvePreset(spec);
  const cached = getCached(url);
  if (cached !== null) return extractStructured(cached, resolved, url);
  let html;
  try {
    html = await fetchLight(url, { timeout: timeout || 15000 });
  } catch {
    // ponytail: fallback to ultralight if light fails (e.g. anti-bot pages)
    html = await fetchUltraLight(url, { timeout: timeout || 15000 });
  }
  setCache(url, html);
  return extractStructured(html, resolved, url);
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
  const $ = _getCheerio().load(html);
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

    fields[field] = { value, selector, offset };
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

/**
 * Validate a JSON extraction schema.
 * @param {Object} schema - Schema object with `fields` array
 * @throws {PagehaulError} If schema is invalid
 */
function _validateSchema(schema) {
  if (!schema || typeof schema !== 'object' || !Array.isArray(schema.fields)) {
    throw new PagehaulError(EXTRACTION_FAILED, 'Schema must have a `fields` array');
  }
  if (schema.fields.length > MAX_FIELDS) {
    throw new PagehaulError(
      EXTRACTION_FAILED,
      `Schema exceeds ${MAX_FIELDS} fields (got ${schema.fields.length})`,
    );
  }
  for (const [i, f] of schema.fields.entries()) {
    if (!f.name || typeof f.name !== 'string') {
      throw new PagehaulError(EXTRACTION_FAILED, `Field ${i}: name is required`);
    }
    if (!Array.isArray(f.selectors) || f.selectors.length === 0) {
      throw new PagehaulError(
        EXTRACTION_FAILED,
        `Field "${f.name}": selectors must be non-empty array`,
      );
    }
    for (const s of f.selectors) {
      if (typeof s !== 'string' || s.length > 200) {
        throw new PagehaulError(
          EXTRACTION_FAILED,
          `Field "${f.name}": invalid selector "${String(s).slice(0, 30)}"`,
        );
      }
    }
  }
}

/**
 * Extract structured data using a JSON schema with fallback selectors.
 * Tries selectors in order; first match wins. Supports default values and type coercion.
 * @param {string} html - Raw HTML
 * @param {Object} schema - { fields: [{ name, selectors, attr?, default?, type? }] }
 * @param {string} url - Source URL
 * @returns {Object} Extracted data with source attribution
 */
function extractWithSchema(html, schema, url) {
  if (!html) throw new PagehaulError(EXTRACTION_FAILED, 'HTML content is required');
  _validateSchema(schema);

  const $ = _getCheerio().load(html);
  const fields = {};

  for (const field of schema.fields) {
    const { name, selectors, attr = 'text', default: def = null, type } = field;
    let value = null;
    let matchedSelector = null;

    // try selectors in order — first match wins
    for (const selector of selectors) {
      let el = $(selector).first();
      // ponytail: adaptive relocation on each fallback selector
      if (el.length === 0) {
        const { el: best } = adaptiveRelocate(selector, $);
        if (best) el = best;
      }
      if (el.length === 0) continue;

      if (attr === 'text') {
        value = el.text().replace(/\s+/g, ' ').trim();
      } else if (attr === 'html') {
        value = _sanitizeFragment($.html(el).trim());
      } else {
        value = el.attr(attr) || null;
      }
      matchedSelector = selector;
      break;
    }

    // apply default if no match
    if (value === null || value === '') value = def;

    // type coercion
    if (value !== null && type) {
      if (type === 'number') {
        const n = Number(value);
        value = isNaN(n) ? def : n;
      } else if (type === 'boolean') {
        value = !['false', '0', 'no', ''].includes(String(value).toLowerCase());
      } else if (type === 'array') {
        value = Array.isArray(value) ? value : [value];
      } else {
        value = String(value);
      }
    }

    fields[name] = { value, selector: matchedSelector || selectors[0], offset: -1 };
  }

  return {
    fields,
    meta: { url, fieldCount: schema.fields.length, schema: true },
  };
}
