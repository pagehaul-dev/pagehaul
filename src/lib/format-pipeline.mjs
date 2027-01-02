// SPDX-License-Identifier: MIT
// ─── Content Processing + Output Formatters ─────────────────────────────────────
// Extracts readable article content, converts to markdown/HTML/JSON.
// Uses Mozilla Readability for article extraction, turndown for HTML→Markdown.
// Worker-thread dispatch lives in format-workers.mjs; this module imports
// _dispatchWorkerImpl from there as a live binding (test stubs via
// _setWorkerDispatchForTest take effect through it).
//
// Acyclic import graph:
//   format(barrel) ← format-pipeline ← lazy-deps/sanitize-html/ssrf/errors/logger/TurndownRuleRegistry/format-workers
//   format-workers ← ssrf (format-pipeline does NOT import format-workers' barrel — only _dispatchWorkerImpl)

import { loadHtml } from './lazy-deps.mjs';
import { MAX_DOM_DEPTH, MAX_DOM_NODES, MAX_CLEAN_HTML_CHARS } from './constants.mjs';
import { sanitizeHtml$ } from './sanitize-html.mjs';
import { validateSelector } from './selector-guard.mjs';
import { stripUrlCredentials as stripCredentials, redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, FORMAT_INVALID } from './errors.mjs';
import { _ANSI_RE } from './logger.mjs';
import { getTurndownInstance } from './TurndownRuleRegistry.mjs';
import { _dispatchWorkerImpl } from './format-workers.mjs';
import { extractTablesFrom$, _tableNestingDepth, MAX_TABLE_DEPTH } from './format-tables.mjs';

// Re-exported so the format.mjs barrel keeps sourcing extractTables from this
// module (zero API change). Bound for nested-table depth lives in format-tables.
export { extractTables } from './format-tables.mjs';
// Shared DOM-cap helpers reused by extract.mjs and sanitize-html.mjs (keeps one
// rule and one test surface for depth/node caps and comment stripping).
export { _flattenBlockDepth, _capDomNodes, _stripComments, _safeSlice };

const _parsed = parseInt(process.env.SCRAPER_MAX_TOKENS || '0', 10);
const MAX_TOKENS = Number.isFinite(_parsed) && _parsed >= 0 ? _parsed : 0; // 0 = unlimited

// SEC-AUDIT: strip tab/LF/CR before scheme test (FL-01 + FL-33) — module-level for reuse
const _stripSchemeProbe = (val) => String(val).replace(/[\t\n\r]/g, '');

// Shared MathML/SVG elements to strip (union of both strip lists)
const _MATHML_SVG_ELEMENTS =
  'math, maction, maligngroup, malignmark, menclose, merror, mfenced, mfrac, mglyph, mi, mlabeledtr, mmultiscripts, mn, mo, mover, mpadded, mphantom, mroot, mrow, ms, mspace, msqrt, mstyle, msub, msup, msubsup, mtable, mtd, mtext, mtr, munder, munderover, none, semantics, annotation, annotation-xml, svg, circle, clipPath, defs, desc, ellipse, feBlend, feColorMatrix, feComponentTransfer, feComposite, feConvolveMatrix, feDiffuseLighting, feDisplacementMap, feDistantLighting, feDropShadow, feFlood, feFuncA, feFuncB, feFuncG, feFuncR, feGaussianBlur, feImage, feMerge, feMergeNode, feMorphology, feOffset, fePointLight, feSpecularLighting, feSpotLight, feTile, feTurbulence, foreignObject, g, glyph, image, line, linearGradient, marker, mask, metadata, path, pattern, polygon, polyline, radialGradient, rect, stop, switch, text, textPath, tref, tspan, use, textarea, xmp, plaintext';

// ponytail: module-level — avoids re-creating RegExp on every call
const _BLOCK_TAGS = ['div', 'p', 'span', 'section', 'article', 'aside', 'header', 'footer', 'main'];
const _BLOCK_RE = new RegExp(`<(\\/?)(${_BLOCK_TAGS.join('|')})(\\s[^>]*)?>`, 'gi');
// follow-up: _BLOCK_RE stops at the first unquoted '>' — quoted attributes containing '>' or '/'
// and '<div>' inside HTML comments are not depth-counted here; handled later by cheerio
// sanitization (_stripComments / sanitizeHtml$). A real tokenizer is a future follow-up.

// Flatten block-tag nesting to MAX_DOM_DEPTH before cheerio parse.
// Single combined depth counter across ALL block tags — fixes the mixed-tag bypass
// (<div><p><div><p>...) where per-tag counters let total depth exceed the cap.
// Unmatched closes (depth <= 0) are dropped. Never throws.
function _flattenBlockDepth(html) {
  let depth = 0;
  return html.replace(_BLOCK_RE, (match, slash) => {
    if (slash === '/') {
      if (depth <= 0) return ''; // unmatched close — drop
      depth--;
      return match;
    }
    if (depth >= MAX_DOM_DEPTH) return ''; // at cap — drop further opens
    depth++;
    return match;
  });
}

// Bound for nested-table depth — extraction and Markdown conversion both recurse
// the DOM, so input deeper than this is trimmed before it reaches them (DoS guard).
// MAX_TABLE_DEPTH is imported from format-tables.mjs.

// ponytail: shared article extraction — deduplicated from fast-path and fallback.
// Loads cheerio, strips noise tags, returns {title, content, textContent, excerpt}.
function _cheerioArticle(cleaned) {
  const $ = loadHtml(cleaned);
  $(
    'script, style, noscript, nav, footer, header, aside, .sidebar, .ad, .ads, .advertisement',
  ).remove();
  const title = $('title').text().trim() || $('h1').first().text().trim();
  const bodyHtml = $('body').html() || '';
  return {
    title,
    content: `<div>${bodyHtml}</div>`,
    textContent: $('body').text().replace(/\s+/g, ' ').trim(),
    excerpt: $('body').text().replace(/\s+/g, ' ').trim().slice(0, 300),
  };
}

// Detach a raw domhandler node from its parent, fixing sibling links.
// Cheerio/parse5 nodes carry parent/prev/next pointers; detaching keeps the
// remaining tree consistent so serialization won't revisit removed nodes.
function _detachNode(node) {
  const parent = node && node.parent;
  if (!parent || !parent.children) return;
  const idx = parent.children.indexOf(node);
  if (idx === -1) return;
  parent.children.splice(idx, 1);
  if (node.prev) node.prev.next = node.next;
  if (node.next) node.next.prev = node.prev;
  node.parent = node.prev = node.next = null;
}

// Remove every comment node in the cheerio tree with a single iterative walk
// (no $().contents() collection — that can hang on large DOMs). Comments can
// leak internal structure or carry conditional-IE payloads, so they are
// stripped before sanitization. O(n).
function _stripComments($) {
  const root = $.root()[0];
  if (!root || !root.children) return;
  const stack = [];
  for (let i = root.children.length - 1; i >= 0; i--) stack.push(root.children[i]);
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    if (node.type === 'comment') {
      _detachNode(node);
      continue;
    }
    const children = node.children;
    if (children && children.length) {
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
}

// Iterative (non-recursive) walk over raw domhandler nodes — no .parents(),
// no recursion stack overflow. Caps depth and total node count, removes
// elements strictly beyond the caps, never throws. O(n): marks nodes for
// removal during the walk, then rebuilds each parent's children array once.
// Depth counts root's children at 1 (cheerio wraps content in <html><body>,
// so real content sits at depth 3+); <template> inner fragments walk at the
// same depth rather than +1 to avoid inflating template nesting.
function _capDomNodes(root, maxDepth, maxNodes) {
  let count = 0;
  const removed = new Set();
  const stack = [];
  const kids = root && root.children;
  if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], 1]);
  while (stack.length) {
    const entry = stack.pop();
    if (!entry) continue;
    const node = entry[0];
    const depth = entry[1];
    if (!node) continue;
    // Node cap: once maxNodes are kept, drop the rest (and their subtrees).
    if (count >= maxNodes) {
      removed.add(node);
      continue;
    }
    // Depth cap: tags strictly deeper than maxDepth are dropped.
    if (node.type === 'tag' && depth > maxDepth) {
      removed.add(node);
      continue;
    }
    count++; // kept node
    const children = node.children;
    if (children && children.length) {
      if (node.name === 'template' && node.children && node.children[0]) {
        // cheerio stores the template fragment at children[0] (type 'root'); walk at depth + 1
        const t = node.children[0].children;
        if (t) {
          for (let i = t.length - 1; i >= 0; i--) stack.push([t[i], depth + 1]); // depth counts template nesting
        }
      } else {
        for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], depth + 1]);
      }
    }
  }
  // Rebuild each parent's children array once, excluding removed nodes — O(n) total.
  const byParent = new Map();
  for (const node of removed) {
    const p = node.parent;
    if (p && p.children) {
      let arr = byParent.get(p);
      if (!arr) {
        arr = [];
        byParent.set(p, arr);
      }
      arr.push(node);
    }
  }
  for (const [p, arr] of byParent) {
    const drop = new Set(arr);
    const kept = p.children.filter((c) => !drop.has(c));
    for (let i = 0; i < kept.length; i++) {
      kept[i].prev = kept[i - 1] || null;
      kept[i].next = kept[i + 1] || null;
      kept[i].parent = p;
    }
    p.children = kept;
  }
  // byParent is bounded by maxNodes (one entry per removed node's parent) and is
  // explicitly emptied once the rebuild loop finishes — it never outlives this call.
  byParent.clear();
  // Null pointers on dropped nodes so nothing retains stale links into the pruned tree. O(1) per drop.
  for (const node of removed) {
    node.parent = node.prev = node.next = null;
  }
}

function _preCleanHtml(html) {
  // B-H3 defense: flatten deeply nested block elements BEFORE cheerio parse.
  // Adversarial HTML like <div><p><p>...(10000 levels)... causes Readability's
  // scoring heuristics to spin exponentially. Flattening to MAX_DOM_DEPTH levels
  // eliminates the blowup while preserving legitimate content structure.
  const flat = _flattenBlockDepth(html);

  const $ = loadHtml(flat);
  // why: CMP-specific selectors — Readability doesn't know about OneTrust, CookieBot, etc.
  $(
    '.cookie-consent, .cookie-banner, .cookie-bar, #cookie-notice, #onetrust-banner-sdk, ' +
      '[aria-label*="cookie" i], [aria-label*="consent" i]',
  ).remove();
  // why: popups/modals block content extraction — Readability can't see through overlays
  $('.popup, .modal, .overlay, [role="dialog"]').remove();
  // why: ad containers — DOMPurify strips scripts but not entire ad blocks
  $('.ad, .ads, .advertisement, .ad-container').remove();
  // why: Wikipedia fundraiser banners — sticky overlays that obscure article content
  $('#central-banner, .banner-container, #mw-notification-area').remove();
  // why: script/style/noscript — Readability doesn't need these, and they slow parsing
  $('script, style, noscript').remove();
  // SEC: strip MathML/SVG foreign-content elements — same defense as cleanHtmlFrom$ post-pass.
  // Prevents mXSS vectors that survive to Readability output via foreign content parsing.
  $(_MATHML_SVG_ELEMENTS).remove();
  // Cap DOM depth/node count on the cheerio tree so adversarial nesting can't
  // overflow Readability's serializer stack or exhaust memory. Degrades gracefully.
  _capDomNodes($.root()[0], MAX_DOM_DEPTH, MAX_DOM_NODES);
  return $.html();
}

// ponytail: SPA detector — cheap regex check for common SPA markers.
// Used by extractReadable fast path to decide whether to skip Readability worker.
const _SPA_MARKERS =
  /(?:__NEXT_DATA__|__NUXT__|data-reactroot|ng-app|ng-version|id="app"|id="root")/i;
function _looksLikeSPA(html) {
  return _SPA_MARKERS.test(html);
}

let _degradedCount = 0;
// why: log-spaced emission (1, 10, 100, 1000...) — a once-per-process boolean leaves a
// long-lived server silent after its first degradation, and makes any test that asserts
// "a warn happened" order-dependent across test files.
const _shouldWarnDegraded = () => {
  const n = ++_degradedCount;
  return n === 1 || n === 10 || n === 100 || n === 1000;
};

/**
 * Extract readable article content from HTML using Mozilla Readability.
 * Falls back to cheerio text extraction if Readability fails.
 * @param {string} html - Raw HTML content
 * @param {string} url - Source URL (used for base URL resolution)
 * @param {Object} [diagnostics] - Out-param; marked `degraded` when the worker path falls back
 * @returns {Promise<Object|null>} Parsed article with title, content, textContent, excerpt — or null
 */
// Small O(1) surrogate-safe slice: avoids leaving a lone high surrogate at the cut
// when the cap lands between a UTF-16 pair. Gate checks .length (UTF-16 code units),
// not Buffer.byteLength, matching prior 1_000_000 literal for the $5 VPS budget.
function _safeSlice(html, cap) {
  if (!html || cap <= 0) return '';
  if (html.length <= cap) return html;
  let end = cap;
  const c = html.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end -= 1;
  return html.slice(0, end);
}

export async function extractReadable(html, _url, diagnostics) {
  // Size gate: cap input at 1MB to prevent Readability from consuming excessive memory
  // on adversarial HTML (deeply nested divs, massive tables, etc.)
  const _TRUNCATION_MARKER = '\n\n[Content truncated at 1MB — full source exceeds limit]';
  let _truncated = false;
  if (html.length > MAX_CLEAN_HTML_CHARS) {
    html = _safeSlice(html, MAX_CLEAN_HTML_CHARS);
    _truncated = true;
    // why: the marker below lands INSIDE content, which is the right place for a consumer reading
    // raw text and the wrong place alone — a machine consumer checking the envelope for
    // `_truncated` missed the 1MB cut entirely. Same out-param that already carries `degraded`.
    if (diagnostics && typeof diagnostics === 'object') diagnostics.truncated = true;
  }
  // ponytail: fast path for simple HTML — skip worker thread (~50-100ms) when
  // content is small and looks like a static article (no SPA markers).
  // Readability's sophisticated extraction adds little value on simple pages.
  if (html.length < 50_000 && !_looksLikeSPA(html)) {
    // ponytail: _truncated is always false here — after slicing to 1MB, length is 1M (> 50K)
    return _cheerioArticle(_preCleanHtml(html));
  }
  // why: _preCleanHtml stays in main thread — cheerio stays here to avoid loading a second
  // instance in the worker (~30MB RAM saved). Pre-clean is fast (~5ms).
  const cleaned = _preCleanHtml(html);
  try {
    // SEC-AUDIT: dispatch to worker thread — true 10s timeout kills the thread,
    // not just rejects a promise. Event loop stays responsive for concurrent requests.
    const result = await _dispatchWorkerImpl(cleaned, _url);
    if (_truncated && result) {
      result.textContent = (result.textContent || '') + _TRUNCATION_MARKER;
      result.content = (result.content || '') + _TRUNCATION_MARKER;
    }
    return result;
  } catch (err) {
    if (diagnostics && typeof diagnostics === 'object') diagnostics.degraded = true;
    if (_shouldWarnDegraded()) {
      console.warn(
        '[format] readability degraded — cheerio fallback:',
        redactUrlsInText(err?.message || err),
      );
    }
    try {
      const result = _cheerioArticle(cleaned);
      if (_truncated && result) {
        result.textContent = (result.textContent || '') + _TRUNCATION_MARKER;
        result.content = (result.content || '') + _TRUNCATION_MARKER;
      }
      return result ? { ...result, degraded: true } : null;
    } catch {
      return null;
    }
  }
}

// RangeError degrades instead of crashing: deeply nested tables overflow parse5's
// serializer stack inside extractReadable's fast path
// (_cheerioArticle -> _preCleanHtml -> parse5 serializeChildNodes). Never let a
// pathological table crash a scrape — degrade to empty content and continue.
async function _extractReadableSafe(html, url, diagnostics) {
  try {
    return await extractReadable(html, url, diagnostics);
  } catch (err) {
    if (err instanceof RangeError) return { content: '', finalUrl: url };
    throw err;
  }
}

/**
 * Convert HTML to Markdown using turndown.
 * Uses ATX headings, fenced code blocks, asterisk emphasis, dash bullets.
 * @param {string} html - Cleaned HTML to convert
 * @returns {string} Markdown text
 */
export function htmlToMarkdown(html) {
  // Trim tables nested deeper than MAX_TABLE_DEPTH before turndown: turndown
  // recurses the DOM, so pathological table nesting (reachable via /scrape +
  // MCP scrape) used to hang Markdown conversion for >90s. Cap input depth
  // instead of letting it block.
  const $ = loadHtml(html);
  $('table').each((_, table) => {
    if (_tableNestingDepth(table) > MAX_TABLE_DEPTH) $(table).remove();
  });
  return getTurndownInstance().turndown($.html());
}

/**
 * Strip non-content elements from HTML (scripts, styles, nav, ads, cookie banners).
 * Used for --format=html output and as fallback when Readability fails.
 * @param {string} html - Raw HTML to clean
 * @returns {string} Cleaned HTML with only content elements
 */
function cleanHtmlFrom$({ html }) {
  // why: cheerio sanitizeHtml$ (sanitize-html.mjs) is the single load-bearing XSS control.
  // DOMPurify was removed (2026-11-11) — measured 2026-10-05 against happy-dom
  // 20.14.0 + dompurify 3.4.16: DOMPurify enforced NEITHER ALLOWED_TAGS NOR
  // ALLOWED_ATTR on nested input (real pages), so its allowlist did nothing on the
  // shipped path. cheerio enforces the SAME lists (ALLOWED_TAGS/ALLOWED_ATTR) plus
  // on* strip, javascript: URI strip, noopener force, tag unwrap, and nav/ad removal.
  // Size gate + block-depth flattening before cheerio parse — bounds memory and
  // prevents cheerio/Readability blowup on adversarial bodies (deep nesting,
  // node floods, oversized HTML). Degrades gracefully, never throws.
  let _cleanHtml = html;
  if (_cleanHtml.length > MAX_CLEAN_HTML_CHARS) {
    _cleanHtml = _safeSlice(_cleanHtml, MAX_CLEAN_HTML_CHARS);
  }
  _cleanHtml = _flattenBlockDepth(_cleanHtml);
  const $parsed = loadHtml(_cleanHtml);
  // Strip HTML comments (can leak internal structure or carry conditional IE payloads).
  // Iterative walk — $().contents() on large collections can hang.
  _stripComments($parsed);
  // Strip dangerous tags outright (stricter than unwrapping).
  // These are NOT in ALLOWED_TAGS and would unwrap if reached by the shared loop,
  // but removing them here is stricter: a <script>'s text content is never meaningful
  // scraped output, and <link> carries a navigation primitive (href).
  $parsed(_MATHML_SVG_ELEMENTS).remove();
  $parsed(
    'script, style, noscript, iframe, object, embed, meta, ' +
      'form, input, select, option, button, label, fieldset, legend, link, template',
  ).remove();
  // Cap DOM depth/node count on the cheerio tree — adversarial nesting that
  // survived _flattenBlockDepth (e.g. inline non-block tags) is bounded here.
  _capDomNodes($parsed.root()[0], MAX_DOM_DEPTH, MAX_DOM_NODES);
  // Shared enforcement: attribute strip, scheme-check, noopener, tag unwrap,
  // nav/ad/cookie-consent removal.
  sanitizeHtml$($parsed, undefined, {
    allowDataUri: false,
    removeSelector:
      'nav, footer, header, aside, .sidebar, .ad, .ads, .advertisement, ' +
      '.cookie-consent, .popup, .modal, #cookie-notice, [role="navigation"]',
  });
  return $parsed.html();
}

function extractMetadataFrom$({ $ }) {
  const jsonLd = [];
  const openGraph = {};
  const twitterCard = {};
  let _jsonLdWarnCount = 0;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      // SEC-AUDIT (FUZZ-4): guard non-object parse results — null JSON-LD crashes buildFrontMatter
      const v = JSON.parse($(el).html());
      if (v !== null && typeof v === 'object') jsonLd.push(v);
    } catch (e) {
      // The JSON-LD body is page-controlled, and V8's "Unexpected token" message is a
      // window of the offending input extending BACKWARD from the error position
      // (`Unexpected token '}', ..."SEC9","c":}" is not valid JSON`) — so a page that
      // puts a credential-bearing URL immediately before the malformed token gets its
      // tail printed to stderr. Bounded (~30 chars) but still page-injected credential
      // material in a log. SEC: raw-error — excerpt only, no full URL ever emitted.
      if (++_jsonLdWarnCount <= 3) {
        console.warn('[format] JSON-LD parse error:', redactUrlsInText(e.message || String(e)));
      }
    }
  });
  $('meta[property^="og:"]').each((_, el) => {
    const prop = $(el).attr('property')?.replace('og:', '') || '';
    if (prop && !Object.hasOwn(Object.prototype, prop))
      openGraph[prop] = $(el).attr('content') || '';
  });

  $('meta[name^="twitter:"]').each((_, el) => {
    const name = $(el).attr('name')?.replace('twitter:', '') || '';
    if (name && !Object.hasOwn(Object.prototype, name))
      twitterCard[name] = $(el).attr('content') || '';
  });

  return { jsonLd, openGraph, twitterCard };
}

/**
 * Extract tables from HTML as structured data with CSV output.
 * @param {string} html - Raw HTML content
 * @returns {Array<Object>} Array of table objects: { headers: string[], rows: string[][], csv: string }
 */
// ─── YAML FRONT MATTER ───────────────────────────────────────────────────────

// ponytail: escape for YAML double-quoted strings — quotes, backslashes, newlines
// why: \x85=NEL, U+2028=LINE SEPARATOR, U+2029=PARAGRAPH SEPARATOR — all break YAML double-quoted strings
const _escapeYamlValue = (s) => {
  if (typeof s !== 'string') return '';
  // ponytail: strip ANSI first so an ESC can't neutralize the escapes we add
  return _stripAnsi(s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(
      // eslint-disable-next-line no-control-regex -- SEC-AUDIT: intentional control char strip (MED-11, VULN-2)
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u0085\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g,
      ' ',
    )
    .replace(/[\r\n]+/g, ' ');
};

// ponytail: percent-encode chars that break markdown [text](url) syntax
// encodeURIComponent doesn't encode ( ) — they're valid URI chars — but they break markdown link syntax
const _MD_URL_ENCODE = { '(': '%28', ')': '%29', '<': '%3C', '>': '%3E', '|': '%7C', ']': '%5D' };
const _escapeMarkdownUrl = (u) => u.replace(/[()<>|\]]/g, (c) => _MD_URL_ENCODE[c]);

// SEC-AUDIT: strip control chars from markdown body output (MED-11 defense-in-depth)
// why: control chars survive through Readability -> turndown and can inject into downstream parsers
// SEC-AUDIT: strip control chars AND Unicode invisible/formatting characters
// that can be used for bidi attacks, zero-width injection, or parser confusion.
// ponytail: extended — covers ZWJ/ZWNJ, bidi overrides, word joiners, soft hyphen, BOM
// VULN-2 FIX: added \x7f (DEL) and \x80-\x9f (C1 controls) to match cli-utils.mjs
const _stripControlChars = (s) =>
  s.replace(
    // eslint-disable-next-line no-control-regex, no-irregular-whitespace -- SEC-AUDIT: intentional control char strip (MED-11)
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\x85​‌‎‏\u2028\u2029‪-‮⁠⁦⁧⁨⁩﻿­‍]/g,
    ' ',
  );

// ponytail: strip ANSI escape codes to prevent terminal injection from crafted page content
// VULN-1 FIX: comprehensive strip covering CSI, OSC, DCS, APC, PM, SS2/SS3 — not just CSI
// why: first alt matched ] (0x5d) as single-char, but ] after ESC starts OSC — must exclude ] from first alt
const _stripAnsi = (s) => s.replace(_ANSI_RE, '');

// JSON-LD front-matter caps: bound output size and traversal on hostile pages.
const MAX_JSONLD_DEPTH = 5;
const MAX_JSONLD_SCAN = 500;
const MAX_JSONLD_ITEMS = 50;

// Iteratively flattens metadata.jsonLd into object entries: root arrays, nested
// arrays, and Schema.org @graph arrays. No recursion, no spread pushes; a
// WeakSet breaks cycles and the caps bound pathological input. Non-objects are
// skipped; a bare @graph container with no own @type/headline is omitted so its
// children become the entries.
function _normalizeJsonLdEntries(jsonLd) {
  const seen = new WeakSet();
  const entries = [];
  const queue = [{ value: jsonLd, depth: 0 }];
  let scanned = 0;
  for (let i = 0; i < queue.length; i++) {
    if (entries.length >= MAX_JSONLD_ITEMS || scanned >= MAX_JSONLD_SCAN) break;
    const { value, depth } = queue[i];
    scanned++;
    if (value === null || typeof value !== 'object') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    if (depth > MAX_JSONLD_DEPTH) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (queue.length >= MAX_JSONLD_SCAN) break;
        if (item !== null && typeof item === 'object')
          queue.push({ value: item, depth: depth + 1 });
      }
      continue;
    }
    const graph = Object.hasOwn(value, '@graph') ? value['@graph'] : undefined;
    if (Array.isArray(graph)) {
      if (Object.hasOwn(value, '@type') || Object.hasOwn(value, 'headline')) entries.push(value);
      for (const item of graph) {
        if (queue.length >= MAX_JSONLD_SCAN) break;
        if (item !== null && typeof item === 'object')
          queue.push({ value: item, depth: depth + 1 });
      }
      continue;
    }
    entries.push(value);
  }
  return entries;
}

// Schema.org @type: a trimmed string or an array of strings (up to 10, joined).
// Falls back to 'unknown' and caps the result at 100 chars.
function _normalizeLdType(ld) {
  const raw = Object.hasOwn(ld, '@type') ? ld['@type'] : undefined;
  let type = '';
  if (typeof raw === 'string') type = raw.trim();
  else if (Array.isArray(raw)) {
    type = raw
      .filter((t) => typeof t === 'string' && t.trim())
      .map((t) => t.trim())
      .slice(0, 10)
      .join(', ');
  }
  return _safeSlice(type || 'unknown', 100);
}

// headline: a trimmed string, or a plain object with a string @value (trimmed).
// Caps at 500 chars; empty means the caller omits the key.
function _normalizeLdHeadline(ld) {
  const raw = Object.hasOwn(ld, 'headline') ? ld.headline : undefined;
  if (typeof raw === 'string') return _safeSlice(raw.trim(), 500);
  if (
    raw !== null &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Object.hasOwn(raw, '@value') &&
    typeof raw['@value'] === 'string'
  ) {
    return _safeSlice(raw['@value'].trim(), 500);
  }
  return '';
}

function buildFrontMatter(article, metadata) {
  const MAX_TITLE_LEN = 500;
  const MAX_DESC_LEN = 1000;

  const title = article?.title ? article.title.slice(0, MAX_TITLE_LEN) : '';
  const description = metadata.openGraph.description
    ? metadata.openGraph.description.slice(0, MAX_DESC_LEN)
    : '';

  const lines = ['---'];
  if (title) lines.push(`title: "${_escapeYamlValue(title)}"`);
  if (article?.byline) lines.push(`author: "${_escapeYamlValue(article.byline)}"`);
  if (metadata.openGraph.site_name)
    lines.push(`site: "${_escapeYamlValue(metadata.openGraph.site_name)}"`);
  if (metadata.openGraph.type) lines.push(`type: "${_escapeYamlValue(metadata.openGraph.type)}"`);
  if (metadata.openGraph.url) lines.push(`url: "${_escapeYamlValue(metadata.openGraph.url)}"`);
  if (description) lines.push(`description: "${_escapeYamlValue(description)}"`);
  if (metadata.openGraph.image)
    lines.push(`image: "${_escapeYamlValue(metadata.openGraph.image)}"`);
  if (metadata.twitterCard.card)
    lines.push(`twitter_card: "${_escapeYamlValue(metadata.twitterCard.card)}"`);

  const entries = _normalizeJsonLdEntries(metadata.jsonLd);
  if (entries.length > 0) {
    lines.push('structured_data:');
    for (const ld of entries) {
      lines.push(`  - type: "${_escapeYamlValue(_normalizeLdType(ld))}"`);
      const headline = _normalizeLdHeadline(ld);
      if (headline) lines.push(`    headline: "${_escapeYamlValue(headline)}"`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

// ─── PER-FORMAT FUNCTIONS ─────────────────────────────────────────────────────

/**
 * Format as JSON — structured object with title, content, meta, links, tables.
 * @param {string} html - Raw or scoped HTML
 * @param {string} url - Source URL
 * @param {Object} metadata - Extracted metadata
 * @returns {string} JSON string
 */
// Shared link resolver: deduplicate + resolve every `<a href>` on the page once,
// then each formatter renders the results in its own shape. Returns at most 5000
// {text, href} entries; href is resolved against `url` and credentials stripped.
// Deduplication is on the resolved href (so /path and /path/ collapse to one).
function _extractLinks({ $, url }) {
  const links = [];
  let count = 0;
  // NOTE: deliberately NO dedup here — the JSON formatter's link array historically
  // kept every matching anchor (dedup lives in the markdown footer, which keeps its
  // own `seen` set and its own text processing). Adding dedup here would change
  // linkCount for duplicate hrefs, breaking the JSON contract.
  $('a[href]').each((i, el) => {
    // eslint-disable-next-line no-control-regex
    const rawHref = ($(el).attr('href') || '').replace(/^[\u0000-\u001f\u007f]+/, '');
    const href = _stripSchemeProbe(rawHref);
    if (!href || href.startsWith('#') || /^javascript:/i.test(href) || /^data:/i.test(href)) return;
    let resolved;
    try {
      resolved = new URL(href, url).href;
    } catch {
      resolved = href;
    }
    links.push({ text: $(el).text().trim().slice(0, 100), href: stripCredentials(resolved) });
    if (++count >= 5000) return false; // cap link array at 5K entries
  });
  return links;
}

async function formatJson({ $, html, url, metadata, scrapeMeta, truncated, origLen, diagnostics }) {
  const article = await _extractReadableSafe(html, url, diagnostics);
  const title = (article?.title || $('title').text().trim() || '').replace(/<[^>]*>/g, '');
  const description = ($('meta[name="description"]').attr('content') || '').replace(/<[^>]*>/g, '');
  const links = _extractLinks({ $, url });
  const tables = extractTablesFrom$({ $ });
  // why: content = turndown markdown (preserves headings, lists, links for LLM consumption)
  // textContent = flat text (backward compat for consumers that parsed the old plain-text content)
  const flatText = _stripAnsi(article?.textContent || $('body').text().replace(/\s+/g, ' ').trim());
  const markdownContent = article?.content
    ? htmlToMarkdown(_stripAnsi(cleanHtml(article.content)))
    : flatText;
  // excerpt may contain ANSI from extractReadable — strip it before JSON encoding
  const excerpt = _stripAnsi(article?.excerpt || flatText.slice(0, 300));
  return JSON.stringify(
    {
      url,
      title,
      description,
      content: markdownContent,
      textContent: flatText,
      excerpt,
      // why: report the TRUE source length, not the post-slice length — one field must
      // not mean two things depending on whether the size gate fired.
      htmlLength: origLen ?? html.length,
      textLength: flatText.length,
      linkCount: links.length,
      links: links.slice(0, 50),
      metadata,
      tables: tables.map((t) => ({ headers: t.headers, rows: t.rows, csv: t.csv })),
      ...(scrapeMeta ? { _meta: scrapeMeta } : {}),
      // why: two gates, one field. `truncated` is the 500K document gate, `diagnostics.truncated`
      // is the 1MB extraction gate — both mean "payload is not the whole source", and a consumer
      // reading the envelope should not have to know which slice cut it.
      ...(truncated || diagnostics?.truncated ? { _truncated: true } : {}),
      ...(article?.degraded || diagnostics?.degraded ? { _degraded: true } : {}),
    },
    null,
    2,
  );
}

/**
 * Format as Markdown — Readability extraction + turndown conversion + link footer.
 * Respects SCRAPER_MAX_TOKENS env var for truncation (~4 chars/token).
 * @param {string} html - Raw or scoped HTML
 * @param {string} url - Source URL
 * @param {Object} metadata - Extracted metadata
 * @param {Object} [opts] - Options
 * @param {boolean} [opts.showMetadata] - Include YAML front matter
 * @returns {string} Markdown text
 */
// ponytail: content pruning — strip nav/footer/aside/breadcrumbs before Readability.
// Source: removeUnwantedElements.ts pattern reimplementation (AGPL-3.0 provenance, adapted).
// Critical: if pruned result is empty, re-derive without pruning (over-aggressive protection).
const _PRUNE_SELECTORS =
  'nav, footer, aside, header, .sidebar, .breadcrumb, .breadcrumbs, .menu, .navigation, [role="navigation"], [role="banner"], [role="contentinfo"]';

async function formatMarkdown({ $, html, url, metadata, showMetadata, diagnostics }) {
  // Collect link footer from the full $ BEFORE pruning — pruning strips
  // nav/footer/aside links that should still appear in the link footer.
  const linkFooter = _buildLinkFooter($, url);

  // ponytail: prune on existing $ — avoids 2 extra cheerio DOMs (was: _pruneNonContent re-parse + $pruned re-parse).
  // Remove first, then serialize — prunedHtml is used by extractReadable worker.
  // Original $ not needed after this point — metadata was already extracted by formatOutput.
  $(_PRUNE_SELECTORS).remove();
  const prunedHtml = $.html();
  const article = await _extractReadableSafe(prunedHtml, url, diagnostics);
  if (article?.content && !_isArticleEmpty(article)) {
    return _buildMarkdown({ article, html: prunedHtml, metadata, showMetadata, linkFooter });
  }
  // fallback: no pruning — protects against over-aggressive removal.
  // A stub articleRaw (<50 text chars) from the full html also falls through
  // to raw-html markdown. Never re-parses full HTML with loadHtml (OOM risk
  // on 50MB bodies on small VPS).
  const articleRaw = await _extractReadableSafe(html, url, diagnostics);
  return _buildMarkdown({ article: articleRaw, html, metadata, showMetadata, linkFooter });
}

function _isArticleEmpty(article) {
  const text = (article.textContent || '').replace(/\s+/g, '').trim();
  return text.length < 50;
}

// Builds the deduplicated link footer from the full (unpruned) cheerio $.
// Extracted from _buildMarkdown so it runs once on the pristine DOM before
// pruning removes nav/footer/aside links.
function _buildLinkFooter($, url) {
  // Link footer: deduplicated URLs (like Jina Reader's X-With-Links-Summary)
  // Keeps its own `seen` set and el-based text processing (newline replacement,
  // bracket escaping, slice(0,80), fallback to resolved) — distinct from the JSON
  // link array, which deliberately does NOT dedupe.
  const seen = new Set();
  const urlList = [];
  $('a[href]').each((i, el) => {
    // eslint-disable-next-line no-control-regex
    const rawHref = ($(el).attr('href') || '').replace(/^[\u0000-\u001f\u007f]+/, '');
    const href = _stripSchemeProbe(rawHref);
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return;
    // ponytail: compute resolved BEFORE dedup check — raw hrefs like /path vs /path/ miss each other
    let resolved;
    try {
      resolved = new URL(href, url).href;
    } catch {
      resolved = href;
    }
    if (seen.has(resolved)) return;
    seen.add(resolved);
    // ponytail: strip newlines — they break [text](url) markdown syntax
    const text =
      $(el)
        .text()
        .replace(/[\r\n]+/g, ' ')
        .replace(/\\/g, '\\\\') // escape backslash FIRST — bracket escapes below must not be neutralized by input backslashes
        .replace(/[\[\]]/g, '\\$&') // eslint-disable-line no-useless-escape -- GAP-8: escape brackets
        .trim()
        .slice(0, 80) || resolved;
    if (!text) return; // skip empty links (HN vote arrows, etc.)
    urlList.push(`- [${text}](${_escapeMarkdownUrl(stripCredentials(resolved))})`);
    if (urlList.length >= 5000) return false; // cap link footer at 5K entries
  });
  return urlList;
}

function _buildMarkdown({ article, html, metadata, showMetadata, linkFooter }) {
  let markdown = '';
  // why: --metadata adds YAML front matter for LLM context; off by default
  if (showMetadata) markdown += buildFrontMatter(article, metadata) + '\n\n';
  // why: sanitize Readability output the same as fallback path — article.content may contain residual unsafe HTML
  const _sanitizeMd = (s) => {
    if (!s) return '';
    return s
      .replace(/\\/g, '\\\\') // escape backslash FIRST — an input backslash must not neutralize the escapes we add below
      .replace(/[\r\n]+/g, ' ') // newlines → spaces
      .replace(/`/g, '\\`') // escape backticks
      .replace(/[()[\]]/g, '\\$&'); // escape brackets
  };
  if (article?.title) {
    const header = `# ${_sanitizeMd(article.title || '')}\n\n`;
    const meta = article.byline ? `*By ${_sanitizeMd(article.byline)}*\n\n` : '';
    markdown += header + meta;
    if (article?.content && !_isArticleEmpty(article)) {
      const cleanedHtml = cleanHtmlFrom$({ html: article.content });
      let body = _stripControlChars(htmlToMarkdown(_stripAnsi(cleanedHtml)));
      // ponytail: strip leading H1 from body if it duplicates the title header
      if (article.title) {
        const titleLine = `# ${_sanitizeMd(article.title)}`;
        if (body.startsWith(titleLine)) body = body.slice(titleLine.length).replace(/^\n+/, '');
      }
      markdown += body;
    } else {
      const cleanedHtml = cleanHtmlFrom$({ html });
      markdown += _stripControlChars(htmlToMarkdown(_stripAnsi(cleanedHtml)));
    }
  } else {
    const cleanedHtml = cleanHtmlFrom$({ html });
    markdown += _stripControlChars(htmlToMarkdown(_stripAnsi(cleanedHtml)));
  }
  if (linkFooter.length > 0) {
    markdown += `\n\n---\n\n## Links\n\n${linkFooter.join('\n')}`;
  }
  if (MAX_TOKENS > 0 && markdown.length > MAX_TOKENS * 4) {
    markdown = markdown.slice(0, MAX_TOKENS * 4) + '\n\n[truncated to token budget]';
  }
  return markdown;
}

// ponytail: citation-style markdown — rewrites [text](url) → text⟨n⟩
// with a deduplicated ## References section. Token-efficient for LLM consumers.
// Source: Crawl4AI markdown_generation_strategy.py (Apache-2.0, pattern reimplementation)
// SEC: code block/inline code segments are preserved — only prose links are rewritten.
// Negative lookbehind: `!` before `[` means an image, not a link. Without it
// `![pic](url)` becomes `!pic⟨1⟩` — an orphaned `!` plus broken markdown.
const _LINK_RE = /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g;
const _AUTOLINK_RE = /<(https?:\/\/[^>\s]+)>/g;
const _CODE_BLOCK_RE = /(```[\s\S]*?```)/g;
const _INLINE_CODE_RE = /(`[^`\n]+`)/g;

/**
 * Canonical dedup key: same URL with a different markdown title = one reference.
 * Returns null for hrefs that are not fetchable sources — same-page fragments,
 * root-relative paths, mailto:, any non-http scheme. Those stay inline instead
 * of becoming References entries. (A separate `^(#|/)` guard is redundant: the
 * scheme check already rejects every string that guard would match.)
 */

function _citationKey(href) {
  const url = _stripSchemeProbe(href).trim();
  if (!/^https?:\/\//i.test(url)) return null;
  return url.replace(/\s+"[^"]*"\s*$/, '');
}

async function formatCitation(opts) {
  const markdown = await formatMarkdown(opts);
  const refs = new Map(); // dedup key → { num, text, url }
  let counter = 0;
  const cite = (href, text) => {
    const key = _citationKey(href);
    // Not a source (fragment, mailto:, relative path) — leave the markdown intact.
    if (key === null) return `[${text}](${href})`;
    if (!refs.has(key)) {
      counter++;
      refs.set(key, { num: counter, text, url: href });
    }
    return `${text}⟨${refs.get(key).num}⟩`;
  };
  const result = markdown
    .split(_CODE_BLOCK_RE)
    .map((segment, i) => {
      // odd indices = code blocks — preserve as-is
      if (i % 2 !== 0) return segment;
      return segment
        .split(_INLINE_CODE_RE)
        .map((part, j) => {
          // odd indices = inline code — preserve as-is
          if (j % 2 !== 0) return part;
          return part
            .replace(_LINK_RE, (_m, text, href) => cite(href, text))
            .replace(_AUTOLINK_RE, (_m, href) => cite(href, href));
        })
        .join('');
    })
    .join('');
  if (refs.size === 0) return result;
  const refList = [...refs.values()]
    .map(({ num, text, url }) => `${num}. [${text}](${url})`)
    .join('\n');
  return result + `\n\n## References\n\n${refList}`;
}

/**
 * Format scraped HTML into the requested output format.
 * Dispatches to formatMarkdown, cleanHtml, or formatJson.
 * SCRAPER_MAX_TOKENS reaches formatMarkdown/formatCitation only (~4 chars/token); JSON and
 * HTML ignore it (the 500K document gate below applies to every format).
 * @param {string} html - Raw scraped HTML
 * @param {string} url - Source URL (used for link resolution and Readability)
 * @param {string} format - Output format: 'markdown' | 'html' | 'json'
 * @param {Object} [opts] - Options
 * @param {string} [opts.selector] - CSS selector to scope extraction
 * @param {boolean} [opts.showMetadata] - Include YAML front matter in markdown
 * @returns {string} Formatted output ready for stdout or file
 */
export async function formatOutput(
  html,
  url,
  format,
  { selector, showMetadata, scrapeMeta, diagnostics = {} } = {},
) {
  const _origLen = html.length; // track original size for empty-output guard
  const _TRUNCATION_MARKER = '\n\n[Content truncated at 500K — full source exceeds limit]';
  // SEC-AUDIT: strip \0MD: prefix — pagehaul's own fetchLight (fetch.mjs:372) adds this
  // sentinel for markdown content-type, but no consumer exists to short-circuit the pipeline.
  // NOTE: _stripControlChars replaces \x00 with SPACE, so \0MD: becomes " MD:" — not stripped.
  // We must strip BEFORE _stripControlChars runs (i.e., at formatOutput entry).
  // The sentinels are an else-if chain: a \x00MD: payload must not re-detect a nested
  // \x00TX:/\x00JS: in its stripped body (sentinel smuggling). Non-markdown MD falls
  // through with the sentinel stripped so the normal pipeline handles the real content.
  if (html.startsWith('\x00MD:')) {
    const raw = html.slice(4); // strip null + "MD:" — full prefix removal
    if (format === 'markdown' || !format) {
      // ponytail: markdown passthrough — content already carries its own YAML front matter;
      // never prepend one (would duplicate the leading --- block).
      const gated = raw.length > 500_000 ? _safeSlice(raw, 500_000) : raw;
      const marker = raw.length > 500_000 ? _TRUNCATION_MARKER : '';
      return _stripControlChars(_stripAnsi(gated)) + marker;
    }
    html = raw; // non-markdown: strip sentinel, fall through to the normal pipeline
  } else if (html.startsWith('\x00TX:')) {
    // ponytail: text/plain passthrough — llms.txt, robots.txt, etc. pass untouched.
    // Turndown corrupts underscores in URLs and aggressively wraps text into <p>/<ul>.
    // 500K gate applies before return so oversized text is truncated like any other payload.
    const raw = html.slice(4);
    const gated = raw.length > 500_000 ? _safeSlice(raw, 500_000) : raw;
    const marker = raw.length > 500_000 ? _TRUNCATION_MARKER : '';
    return _stripControlChars(_stripAnsi(gated)) + marker;
  } else if (html.startsWith('\x00JS:')) {
    // ponytail: application/json fence — JSON is not HTML, don't run Readability on it.
    // 500K gate applies before return; machine formats get no prose marker (would corrupt JSON).
    const raw = html.slice(4);
    const gated = raw.length > 500_000 ? _safeSlice(raw, 500_000) : raw;
    const machine = format === 'json' || format === 'jsonl';
    const marker = machine ? '' : raw.length > 500_000 ? _TRUNCATION_MARKER : '';
    if (machine) {
      let output;
      if (format === 'jsonl' && raw.length <= 500_000) {
        try {
          output = JSON.stringify(JSON.parse(raw));
        } catch {
          output = gated; // invalid JSON: passthrough unchanged
        }
      } else {
        output = gated;
      }
      // machine formats: always strip (never skip) so control/ANSI cannot smuggle
      // bytes past the fence or corrupt the JSON envelope
      return _stripControlChars(_stripAnsi(output)) + marker;
    }
    // markdown: sanitize BEFORE fence computation so escapes stripped by _stripAnsi
    // cannot coalesce backticks into a run that closes the fence early.
    const clean = _stripControlChars(_stripAnsi(gated));
    let longest = 0;
    for (const run of clean.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return fence + 'json\n' + clean + '\n' + fence + marker;
  }
  // why: CSS selector scoping — extracts only matching element's HTML before processing
  // SEC-053: reject overly long selectors (DoS via ReDoS or catastrophic backtracking)
  if (selector) {
    if (selector.length > 200)
      throw new PagehaulError(FORMAT_INVALID, 'CSS selector too long (max 200 chars)');
    validateSelector(selector, { errorCode: FORMAT_INVALID }); // DoS shape guard (depth, ~, pseudo nesting)
    // Slice to 1MB BEFORE flattening so _BLOCK_RE doesn't scan multi-MB inputs.
    if (html.length > MAX_CLEAN_HTML_CHARS) {
      html = _safeSlice(html, MAX_CLEAN_HTML_CHARS);
    }
    html = _flattenBlockDepth(html);
    const $ = loadHtml(html);
    // Cap DOM depth/node count right after parse — inline non-block tags (<b>/<i>)
    // bypass _flattenBlockDepth under 1 MB and can hit GHSA-42h4-gpjh-8xhf.
    _capDomNodes($.root()[0], MAX_DOM_DEPTH, MAX_DOM_NODES);
    let matched;
    try {
      matched = $(selector);
    } catch (err) {
      throw new PagehaulError(FORMAT_INVALID, `Invalid CSS selector: ${err?.message || selector}`);
    }
    if (matched.length === 0) {
      console.warn(`[selector] no elements matched "${selector}" — processing full HTML`);
    } else {
      // ponytail: .html() returns only first match — .map() concatenates all
      html = `<div>${matched
        .map((_, el) => $(el).html())
        .get()
        .join('')}</div>`;
    }
    // ponytail: no-match re-parses same HTML — skip reuse optimization
    // (rare case, negligible cost vs code complexity)
  }
  // Size gate — applied AFTER selector scoping so _sizeGateFired reflects the
  // scoped fragment length, not the original body length. A page >500K whose
  // selector matches a small fragment does not fire the gate.
  // 500K keeps cheerio.load on the main thread within the 2.7GB RAM budget;
  // the previous 5MB gate OOMed on adversarial pages (e.g. wiki-infobox-light, 998K).
  let _sizeGateFired = false;
  if (html.length > 500_000) {
    html = _safeSlice(html, 500_000);
    _sizeGateFired = true;
  }

  const $ = loadHtml(html);
  const metadata = extractMetadataFrom$({ $ });

  const formatMap = {
    markdown: formatMarkdown,
    html: cleanHtmlFrom$,
    json: formatJson,
    citation: formatCitation,
    jsonl: formatJson, // jsonl: single scrape outputs one JSON line; crawl streams per-result
  };
  const output = await (formatMap[format] || formatMap.markdown)({
    $,
    html,
    url,
    metadata,
    showMetadata,
    scrapeMeta,
    truncated: _sizeGateFired, // document-level size-gate signal
    origLen: _origLen, // true pre-slice length
    diagnostics, // per-call out-param; undefined is fine
  });
  // H3 guard: large page + empty output = worker OOM or Readability failure.
  // Return degraded body text instead of empty string to avoid silent data loss.
  // Append truncation marker if the size gate fired, so LLM consumers know content is incomplete
  const _strippedBase = _stripControlChars(_stripAnsi(output)); // strip ANSI then control chars for all formats
  // why: appending prose to a serialized document corrupts machine formats — a >500K page emitted
  // JSON that no consumer could parse. json carries the signal structurally (`_truncated`) instead.
  const _isMachineFormat = format === 'json' || format === 'jsonl';
  const stripped =
    _sizeGateFired && !_isMachineFormat ? _strippedBase + _TRUNCATION_MARKER : _strippedBase;
  // For HTML format, also check if body text content is minimal (mostly padding/boilerplate)
  // because cleanHtmlFrom$ returns full HTML which is always long.
  // why: measure bodyTextLen on the PRE-marker text. The marker is 57 chars, so measuring
  // post-marker made `bodyTextLen < 50` impossible and left this guard unreachable.
  let bodyTextLen = _strippedBase.length;
  if (format === 'html') {
    // Get text content from the sanitized body (after cleanHtmlFrom$ processing)
    const $out = loadHtml(output);
    bodyTextLen = $out('body').text().replace(/\s+/g, ' ').trim().length;
  }
  if (bodyTextLen < 50 && _origLen > 500_000) {
    // why: a machine format must never leave this function as anything but its own serialization.
    // This arm returns RAW BODY TEXT, so without this guard a json caller that reached it would get
    // non-JSON back — the exact defect Task 1 fixes, in a second place. Today it is unreachable for
    // json only by accident (the envelope alone exceeds 50 chars, so `bodyTextLen < 50` is never
    // true); the guard makes "json output parses" an invariant of this function rather than a
    // property of the envelope's length. Nothing is lost: formatJson already rescues empty
    // extraction internally (`flatText` falls back to `$('body').text()`).
    if (_isMachineFormat) return stripped;
    // why: cheerio's .text() includes <script>/<style> bodies, so this arm shipped up to 5000 chars
    // of minified JS (and any inline JSON blob) as "content". Reuse the sanitizer the html format runs.
    const degradedBody = loadHtml(cleanHtmlFrom$({ html }))('body').text();
    const degraded = degradedBody.replace(/\s+/g, ' ').trim().slice(0, 5000);
    const degradedOut = _stripControlChars(_stripAnsi(degraded)); // degraded path: raw body needs both (ANSI first)
    if (!degradedOut) return stripped; // empty degradation → keep the marker-bearing output
    return _sizeGateFired ? degradedOut + _TRUNCATION_MARKER : degradedOut;
  }
  return stripped;
}

// Backward compat wrapper — used by tests only (mcp.mjs does NOT import cleanHtml)
export function cleanHtml(html) {
  return cleanHtmlFrom$({ $: loadHtml(html), html });
}

// Backward compat wrapper — exported, used in 3 test files
export function extractMetadata(html) {
  return extractMetadataFrom$({ $: loadHtml(html) });
}
