// SPDX-License-Identifier: MIT
// ─── STRUCTURED EXTRACTION ────────────────────────────────────────────────────
// Multi-field CSS selector extraction with source attribution.
// Consumes: cheerio (existing dep), raw HTML.
// Max 37 keys (ScrapeGraphAI-100k constraint), max depth 5.
// Format: --extract 'title=h1|text,price=.price|text'

import { loadHtml } from './lazy-deps.mjs';
import { sanitizeHtml$ } from './sanitize-html.mjs';
import {
  PagehaulError,
  EXTRACTION_FAILED,
  CONTENT_BLOCKED,
  MAX_HOPS_EXCEEDED,
  MAX_BODY_EXCEEDED,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
  INVALID_URL,
  TIMEOUT_ERROR,
  isPagehaulError,
  errorCode,
} from './errors.mjs';
import { detectWaf } from './waf.mjs';
import {
  MAX_EXTRACT_VALUE_BYTES,
  MAX_CLEAN_HTML_CHARS,
  MAX_DOM_DEPTH,
  MAX_DOM_NODES,
} from './constants.mjs';
import { getCached, setCache } from './cache.mjs';
import { validateSelector } from './selector-guard.mjs';
import {
  _flattenBlockDepth,
  _capDomNodes,
  _stripComments,
  _safeSlice,
} from './format-pipeline.mjs';

const MAX_FIELDS = 37;

// Truncate `value` at a UTF-8 byte boundary without splitting surrogate pairs
// or multi-byte code points. Iterating by code point keeps each UTF-8 sequence
// whole: a plain `.slice(0, max)` on UTF-16 units undercounts multibyte text
// (silently bypassing the cap) and can split a surrogate pair at the boundary.
function _truncateToByteLength(value, maxBytes) {
  let bytes = 0;
  let end = 0;
  for (const ch of value) {
    const byteLen = Buffer.byteLength(ch);
    if (bytes + byteLen > maxBytes) break;
    bytes += byteLen;
    end += ch.length;
  }
  return value.slice(0, end);
}

// ponytail: shared XSS sanitization — used by extractStructured.
// Routes through sanitize-html.mjs:sanitizeHtml$ — the single load-bearing XSS control.
// DOMPurify was removed (2026-11-11) — it provided defense-in-depth for mXSS/DOM
// clobbering but happy-dom backend stripped wrappers and failed to strip <script>.
// The fallback logic was masking that cheerio alone handles all vectors (proven by
// sanitize-family.test.mjs looping both entry points).
function _sanitizeFragment(raw) {
  // Shared sanitizer: attribute strip, scheme-check, noopener, tag unwrap,
  // nav/ad/cookie-consent removal via removeSelector.
  // allowDataUri:true — extract's job is content capture; stripping data: URIs
  // silently deletes inline images, base64 QR codes, and inline SVG from every page.
  // Order mirrors cleanHtmlFrom$ (format-pipeline.mjs): slice -> flatten -> load ->
  // strip comments -> drop dangerous tags -> cap DOM. Running _capDomNodes before
  // stripping <script>/<style>/comments lets junk nodes exhaust 25_000 and drop
  // real tail content (GHSA-42h4-gpjh-8xhf).
  if (raw.length > MAX_CLEAN_HTML_CHARS) {
    raw = _safeSlice(raw, MAX_CLEAN_HTML_CHARS);
  }
  const $ = loadHtml(_flattenBlockDepth(raw));
  // Strip HTML comments before counting — comment floods inflate the node count.
  _stripComments($);
  // Strip dangerous tags outright before counting nodes (stricter than unwrap)
  // Their text is never meaningful scraped output, and <link>/<script> carry
  // navigation primitives. Dropping them before _capDomNodes keeps junk floods
  // from exhausting the node cap and dropping real tail content (GHSA-42h4-gpjh-8xhf).
  const _MATHML_SVG_ELEMENTS =
    'math, maction, maligngroup, malignmark, menclose, merror, mfenced, mfrac, mglyph, mi, mlabeledtr, mmultiscripts, mn, mo, mover, mpadded, mphantom, mroot, mrow, ms, mspace, msqrt, mstyle, msub, msup, msubsup, mtable, mtd, mtext, mtr, munder, munderover, none, semantics, annotation, annotation-xml, svg, circle, clipPath, defs, desc, ellipse, feBlend, feColorMatrix, feComponentTransfer, feComposite, feConvolveMatrix, feDiffuseLighting, feDistantLighting, feDropShadow, feFlood, feFuncA, feFuncB, feFuncG, feFuncR, feGaussianBlur, feImage, feMerge, feMergeNode, feMorphology, feOffset, fePointLight, feSpecularLighting, feSpotLight, feTile, feTurbulence, foreignObject, g, glyph, image, line, linearGradient, marker, mask, metadata, path, pattern, polygon, polyline, radialGradient, rect, stop, switch, text, textPath, tref, tspan, use, textarea, xmp, plaintext';
  $(
    'script, style, noscript, iframe, object, embed, meta, ' +
      'form, input, select, option, button, label, fieldset, legend, link, template,' +
      _MATHML_SVG_ELEMENTS,
  ).remove();
  // Cap DOM depth/node count last — matches cleanHtmlFrom$ order. Inline
  // non-block tags (<b>/<i>) bypass _flattenBlockDepth under 1 MB; the cap
  // bounds them (GHSA-42h4-gpjh-8xhf).
  _capDomNodes($.root()[0], MAX_DOM_DEPTH, MAX_DOM_NODES);
  // Shared enforcement: attribute strip, scheme-check, noopener, tag unwrap,
  // nav/ad/cookie-consent removal.
  sanitizeHtml$($, undefined, {
    allowDataUri: true,
    removeSelector:
      'nav, footer, header, aside, .sidebar, .ad, .ads, .advertisement, ' +
      '.cookie-consent, .popup, .modal, #cookie-notice, [role="navigation"]',
  });
  return $('body').html() || $.html();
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
  // ponytail: slice the cheerio collection before materializing toArray, so an
  // adversarial DOM can't force us to build a full node array we then discard.
  // Guard fp.tag against non-tag-name injection (e.g. pseudo-classes) before
  // handing it to cheerio — only plain tag names are used for candidate filtering.
  const tag = fp.tag && /^[a-zA-Z][a-zA-Z0-9-]*$/.test(fp.tag) ? fp.tag : null;
  const candidates = (tag ? $(tag) : $('*')).slice(0, MAX_CANDIDATES).toArray();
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
  // Task 7: new presets for table, code, citation extraction
  table: 'tables=table|html', // extracts all tables as HTML; formatOutput handles CSV
  code: 'code=:is(pre,code)|text', // extracts <pre> and <code> blocks as plain text
  citation: 'title=h1|text,content=article|html,links=a[href]|attr:href', // citation-style fields matching formatCitation
};

// Security: prototype-polluting field names rejected at module scope (hoisted
// out of the per-field .map() so the Set is allocated once, not per field).
// Exact-segment match on dot-separated paths so benign names like `item_toString`
// or `constructor_id` pass, while `a.__proto__` or `toLocaleString` are rejected.
const FORBIDDEN_SET = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'toLocaleString',
  'valueOf',
  'hasOwnProperty',
  'propertyIsEnumerable',
  'isPrototypeOf',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

/**
 * Resolve a preset name to an extraction spec. Returns the spec as-is if no match.
 * @param {string} specOrPreset - Preset name or raw spec string
 * @returns {string} Extraction spec
 */
function resolvePreset(specOrPreset) {
  // Guard against Object.prototype traversal: EXTRACTOR_PRESETS['toString'] /
  // ['__proto__'] / ['constructor'] resolve to inherited functions instead of
  // passing the name through. Only own keys are treated as presets.
  if (typeof specOrPreset === 'string' && Object.hasOwn(EXTRACTOR_PRESETS, specOrPreset)) {
    return EXTRACTOR_PRESETS[specOrPreset];
  }
  return specOrPreset;
}

// Terminal fetch errors: never fall back to ultralight. An abort (including an
// externally-aborted signal), a timeout, the body cap, redirect exhaustion, an
// invalid URL/protocol, or an SSRF/IP block means retrying on another tier
// cannot help — and on proxy paths a proxy-less retry would expose the real IP.
// Broader HTTP-status classification (403/429/5xx) is deferred to PR-B/C.
const _NON_FALLBACK_CODES = new Set([
  TIMEOUT_ERROR,
  MAX_BODY_EXCEEDED,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
  INVALID_URL,
  MAX_HOPS_EXCEEDED,
]);

/**
 * Fetch a URL via HTTP tiers (light → ultralight fallback) and extract structured data.
 * Deduplicates the identical fetch+extract pattern across CLI, HTTP, and MCP entry points.
 * @param {string} url - URL to fetch and extract from
 * @param {string} spec - Extraction spec string (e.g. "title=h1|text")
 * @param {Object} [opts] - Options
 * @param {number} [opts.timeout] - Fetch timeout in ms (default: 15000)
 * @param {AbortSignal} [opts.signal] - AbortSignal for cancellation
 * @returns {Promise<Object>} Extracted data with source attribution
 */
export async function fetchAndExtract(
  url,
  spec,
  { timeout, _jar, signal, skipThrottle, proxy } = {},
) {
  const { fetchLight, fetchUltraLight } = await import('./fetch.mjs');
  const resolved = resolvePreset(spec);
  // FL-09: validate extraction spec BEFORE network fetch — fail fast on invalid specs
  parseExtractSpec(resolved);
  // Cache gating: never cache when a cookie jar or proxy is set — a cookie jar
  // implies multi-user isolation (shared cache would leak user state), and a
  // proxy path must not store content fetched through it (exposing the real IP
  // or serving one user's proxied content to another).
  const useCache = !_jar && !proxy;
  const cached = useCache ? getCached(url) : null;
  if (cached !== null) {
    return extractStructured(cached, resolved, url);
  }
  let html;
  try {
    html = await fetchLight(url, {
      timeout: timeout || 15000,
      _jar,
      signal,
      skipThrottle,
      proxy,
    });
  } catch (err) {
    // PR-D2: never fall back on terminal errors — abort (including an externally
    // aborted signal), timeout, body cap, redirect exhaustion, invalid URL /
    // protocol, or SSRF/IP block. Retrying on another tier cannot help, and on
    // proxy paths a proxy-less retry would expose the real IP. Broader HTTP
    // status classification (403/429/5xx) is deferred to PR-B/C.
    if (
      err?.name === 'AbortError' ||
      err?.name === 'TimeoutError' ||
      err?.code === 'ABORT_ERR' ||
      (isPagehaulError(err) && _NON_FALLBACK_CODES.has(errorCode(err)))
    ) {
      throw err;
    }
    // ponytail: fallback to ultralight if light fails (e.g. anti-bot pages)
    html = await fetchUltraLight(url, {
      timeout: timeout || 15000,
      _jar,
      signal,
      skipThrottle,
      proxy,
    });
  }
  // Outcome gate: detectWaf + short HTML → challenge page, don't extract null fields.
  // INC-17: setCache must come AFTER the WAF gate so challenge HTML is never cached.
  const waf = detectWaf(html);
  if (waf?.detected && html.length < 1000) {
    throw new PagehaulError(CONTENT_BLOCKED, `Outcome gate: waf-challenge (extract)`);
  }
  if (useCache) setCache(url, html);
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
    // SEC-AUDIT: validate selector shape + length to prevent ReDoS / domutils DoS (MED-6)
    validateSelector(selector, { errorCode: EXTRACTION_FAILED });
    // Security: reject prototype-polluting field names — prevents Object prototype pollution.
    // FORBIDDEN_SET is hoisted to module scope (allocated once, not per field).
    // Exact-segment match on dot-separated paths so benign names like `item_toString` or
    // `constructor_id` pass, while `a.__proto__` or `toLocaleString` are rejected.
    if (field.split('.').some((seg) => FORBIDDEN_SET.has(seg))) {
      throw new PagehaulError(EXTRACTION_FAILED, `Invalid field name: "${field}"`);
    }
    if (!/^[a-zA-Z_][a-zA-Z0-9_-]*(?:\.[a-zA-Z_][a-zA-Z0-9_-]*)*$/.test(field)) {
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

  const plan = parseExtractSpec(resolvePreset(spec));
  // Pre-parse structural depth cap before cheerio parse.
  const $ = loadHtml(_flattenBlockDepth(html));
  // Cap DOM depth/node count immediately after parse, before field extraction.
  _capDomNodes($.root()[0], MAX_DOM_DEPTH, MAX_DOM_NODES);
  const fields = {};

  for (const { field, selector, attr } of plan) {
    let el;
    try {
      el = $(selector).first();
    } catch (err) {
      throw new PagehaulError(
        EXTRACTION_FAILED,
        `Invalid CSS selector for field "${field}": ${err?.message || selector}`,
      );
    }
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
      // INC-06: spec may carry `attr:href` — strip the `attr:` prefix so
      // el.attr() looks up the real attribute name, not a literal `attr:href`.
      const realAttr = attr.startsWith('attr:') ? attr.slice(5) : attr;
      value = el.attr(realAttr) || null;
    }

    // ponytail: offset via indexOf in raw HTML — finds first occurrence of element's outer HTML.
    // Exact offset for multi-match requires parsing each match position.
    const outer = $.html(el);
    const offset = html.indexOf(outer);

    // why F26: cap field values to prevent container-matched selectors from exploding output
    const capped =
      typeof value === 'string' && Buffer.byteLength(value) > MAX_EXTRACT_VALUE_BYTES
        ? _truncateToByteLength(value, MAX_EXTRACT_VALUE_BYTES) + ' [truncated]'
        : value;
    fields[field] = { value: capped, selector, offset };
  }

  return {
    fields,
    meta: { url, fieldCount: plan.length },
  };
}
