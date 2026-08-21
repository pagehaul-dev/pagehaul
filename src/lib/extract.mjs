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
import { PagehaulError, EXTRACTION_FAILED } from './errors.mjs';
import { getCached, setCache } from './cache.mjs';

const MAX_FIELDS = 37;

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
export function resolvePreset(specOrPreset) {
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
    const el = $(selector).first();
    if (el.length === 0) {
      fields[field] = { value: null, selector, offset: -1 };
      continue;
    }

    let value;
    if (attr === 'text') {
      value = el.text().replace(/\s+/g, ' ').trim();
    } else if (attr === 'html') {
      // SEC-AUDIT: cheerio-based XSS sanitization (C2-005) — strips script/style/noscript/iframe/object/embed
      // and on* event handlers from extracted HTML content. Uses cheerio instead of DOMPurify because
      // the project uses happy-dom (not jsdom), and DOMPurify's <script> strip doesn't work with happy-dom.
      const raw = $.html(el).trim();
      const $frag = _getCheerio().load(raw);
      $frag('script, style, noscript, iframe, object, embed').remove();
      $frag('*').each((_, e) => {
        for (const a of Object.keys(e.attribs || {})) {
          if (/^on/i.test(a)) $frag(e).removeAttr(a);
        }
      });
      // SEC-AUDIT: strip javascript:/vbscript:/livescript: URIs from href/src/action/formaction
      $frag('[href],[src],[action],[formaction]').each((_, el) => {
        for (const attr of ['href', 'src', 'action', 'formaction', 'xlink:href']) {
          const val = el.attribs?.[attr];
          if (val && /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(val)) {
            el.attribs[attr] = '';
          }
        }
      });
      value = $frag('body').html() || $frag.html();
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
