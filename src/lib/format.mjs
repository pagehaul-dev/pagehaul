// SPDX-License-Identifier: MIT
// ─── CONTENT PROCESSING + OUTPUT FORMATTERS ──────────────────────────────────
// Extracts readable article content, converts to markdown/HTML/JSON.
// Uses Mozilla Readability for article extraction, turndown for HTML→Markdown.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { getCheerio, getDomPurify } from './lazy-deps.mjs';
// ponytail: lazy turndown — ~100KB saved on import, loaded on first use
let _TurndownModule = null;
function _getTurndown() {
  return _TurndownModule || (_TurndownModule = require('turndown'));
}
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const __dirname = dirname(fileURLToPath(import.meta.url));

const _parsed = parseInt(process.env.SCRAPER_MAX_TOKENS || '0', 10);
const MAX_TOKENS = Number.isFinite(_parsed) && _parsed >= 0 ? _parsed : 0; // 0 = unlimited

import { stripUrlCredentials as stripCredentials, redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, FORMAT_INVALID } from './errors.mjs';

// Shared MathML/SVG elements to strip (union of both strip lists)
const _MATHML_SVG_ELEMENTS =
  'math, maction, maligngroup, malignmark, menclose, merror, mfenced, mfrac, mglyph, mi, mlabeledtr, mmultiscripts, mn, mo, mover, mpadded, mphantom, mroot, mrow, ms, mspace, msqrt, mstyle, msub, msup, msubsup, mtable, mtd, mtext, mtr, munder, munderover, none, semantics, annotation, annotation-xml, svg, circle, clipPath, defs, desc, ellipse, feBlend, feColorMatrix, feComponentTransfer, feComposite, feConvolveMatrix, feDiffuseLighting, feDisplacementMap, feDistantLighting, feDropShadow, feFlood, feFuncA, feFuncB, feFuncG, feFuncR, feGaussianBlur, feImage, feMerge, feMergeNode, feMorphology, feOffset, fePointLight, feSpecularLighting, feSpotLight, feTile, feTurbulence, foreignObject, g, glyph, image, line, linearGradient, marker, mask, metadata, path, pattern, polygon, polyline, radialGradient, rect, stop, switch, text, textPath, tref, tspan, use, textarea, xmp, plaintext';

// ─── Readability Worker Thread ────────────────────────────────────────────────
// why: Readability blocks the event loop for up to 10s on large pages. Worker thread
// enables true timeout enforcement — killing the thread, not just rejecting a promise.
// _preCleanHtml stays in main thread (cheerio ~30MB, fast ~5ms). Worker handles only
// the slow Readability parse + happy-dom DOM construction.
let _worker = null;
const _pending = new Map(); // id → { resolve, reject, timer }
let _nextId = 0;

function _getWorker() {
  if (_worker && _worker.threadId > 0) return _worker;
  _worker = new Worker(join(__dirname, 'readability-worker.mjs'), {
    // why not execArgv: `--max-old-space-size` is REJECTED in a worker's execArgv on
    // Node >= 24 (ERR_WORKER_INVALID_EXEC_ARGV). The throw is SYNCHRONOUS, so it
    // escaped _dispatchWorker's Promise entirely and landed in the bare catch in
    // extractReadable — every page >= 50KB silently took the cheerio fallback, the
    // 10s timeout below became unreachable, and the event loop blocked instead.
    // resourceLimits is the supported equivalent and costs the same 128MB cap.
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  _worker.unref(); // don't keep event loop alive after tests/CLI exit
  _worker.on('message', ({ id, article, error }) => {
    const p = _pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    _pending.delete(id);
    if (error) {
      const err = new Error(error.message);
      if (error.code) err.code = error.code;
      p.reject(err);
    } else p.resolve(article);
  });
  _worker.on('error', (err) => {
    console.error('[pagehaul] Readability worker crashed:', redactUrlsInText(err?.message || err));
    _worker = null;
  }); // auto-recreate on next call
  _worker.on('exit', () => {
    _worker = null;
  });
  return _worker;
}

function _dispatchWorker(html, url, timeoutMs = 10_000) {
  const worker = _getWorker();
  const id = _nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      _pending.delete(id);
      // Kill the stuck worker — a new one will be lazily created on next call
      worker.terminate().catch(() => {});
      reject(new Error('Readability worker timeout'));
    }, timeoutMs);
    _pending.set(id, { resolve, reject, timer });
    worker.postMessage({ html, url, id });
  });
}

// why: DOMPurify (cure53, 0 deps, OpenSSF certified) replaces regex-based cleanHtml.
// Regex missed: on* event handlers, javascript: URIs, DOM clobbering, mXSS.
// happy-dom replaces jsdom for ~30-50% memory reduction. DOMPurify's <script> strip
// doesn't work with happy-dom, but cheerio post-processing in cleanHtml() handles it.

/**
 * Strip non-content elements before Readability extraction.
 * Readability handles <nav>/<aside> natively but not CMP-specific selectors,
 * popups, ad containers, or cookie banners that obscure the main content.
 * @param {string} html - Raw HTML
 * @returns {string} Cleaned HTML
 */
// ponytail: module-level — avoids re-creating RegExp on every call
const _BLOCK_TAGS = ['div', 'p', 'span', 'section', 'article', 'aside', 'header', 'footer', 'main'];
const _BLOCK_RE = new RegExp(`<(\\/?)(${_BLOCK_TAGS.join('|')})(\\s[^>]*)?>`, 'gi');

// ponytail: shared article extraction — deduplicated from fast-path and fallback.
// Loads cheerio, strips noise tags, returns {title, content, textContent, excerpt}.
function _cheerioArticle(cleaned) {
  const $ = getCheerio().load(cleaned);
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

function _preCleanHtml(html) {
  // B-H3 defense: flatten deeply nested block elements BEFORE cheerio parse.
  // Adversarial HTML like <div><p><p>...(10000 levels)... causes Readability's
  // scoring heuristics to spin exponentially. Flattening to 50 levels eliminates
  // the blowup while preserving legitimate content structure.
  const tagDepth = {};
  const flat = html.replace(_BLOCK_RE, (match, slash, tag) => {
    const t = tag.toLowerCase();
    if (!tagDepth[t]) tagDepth[t] = 0;
    if (slash === '/') {
      tagDepth[t]--;
      return tagDepth[t] >= 50 ? '' : match;
    }
    tagDepth[t]++;
    return tagDepth[t] > 50 ? '' : match;
  });

  const $ = getCheerio().load(flat);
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
  return $.html();
}

// ponytail: SPA detector — cheap regex check for common SPA markers.
// Used by extractReadable fast path to decide whether to skip Readability worker.
const _SPA_MARKERS =
  /(?:__NEXT_DATA__|__NUXT__|data-reactroot|ng-app|ng-version|id="app"|id="root")/i;
function _looksLikeSPA(html) {
  return _SPA_MARKERS.test(html);
}

/**
 * Extract readable article content from HTML using Mozilla Readability.
 * Falls back to cheerio text extraction if Readability fails.
 * @param {string} html - Raw HTML content
 * @param {string} url - Source URL (used for base URL resolution)
 * @returns {Promise<Object|null>} Parsed article with title, content, textContent, excerpt — or null
 */
export async function extractReadable(html, _url) {
  // Size gate: cap input at 1MB to prevent Readability from consuming excessive memory
  // on adversarial HTML (deeply nested divs, massive tables, etc.)
  const _TRUNCATION_MARKER = '\n\n[Content truncated at 1MB — full source exceeds limit]';
  let _truncated = false;
  if (html.length > 1_000_000) {
    html = html.slice(0, 1_000_000);
    _truncated = true;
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
    const result = await _dispatchWorker(cleaned, _url);
    if (_truncated && result) {
      result.textContent = (result.textContent || '') + _TRUNCATION_MARKER;
      result.content = (result.content || '') + _TRUNCATION_MARKER;
    }
    return result;
  } catch {
    try {
      const result = _cheerioArticle(cleaned);
      if (_truncated && result) {
        result.textContent = (result.textContent || '') + _TRUNCATION_MARKER;
        result.content = (result.content || '') + _TRUNCATION_MARKER;
      }
      return result;
    } catch {
      return null;
    }
  }
}

/**
 * Convert HTML to Markdown using turndown.
 * Uses ATX headings, fenced code blocks, asterisk emphasis, dash bullets.
 * @param {string} html - Cleaned HTML to convert
 * @returns {string} Markdown text
 */
// ponytail: lazy turndown instance — created on first format call
let _turndownInstance = null;
function _getTurndownInstance() {
  if (!_turndownInstance) {
    _turndownInstance = new (_getTurndown())({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
      bulletListMarker: '-',
    });

    // why: strip data: URI links — they can embed arbitrary HTML/JS and pass through to markdown output
    _turndownInstance.addRule('stripDataUri', {
      filter: (node) => node.tagName === 'A' && /^data:/i.test(node.getAttribute('href') || ''),
      replacement: () => '',
    });

    // why: strip data: URI images — same risk as data: URI links (MED-10)
    _turndownInstance.addRule('stripDataUriImg', {
      filter: (node) => node.tagName === 'IMG' && /^data:/i.test(node.getAttribute('src') || ''),
      replacement: () => '',
    });

    // SEC: strip javascript:/vbscript:/livescript: URIs from links and images in Markdown output
    _turndownInstance.addRule('stripDangerousUri', {
      filter: (node) => {
        const tag = node.tagName;
        if (tag === 'A')
          return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(
            node.getAttribute('href') || '',
          );
        if (tag === 'IMG')
          return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(node.getAttribute('src') || '');
        return false;
      },
      replacement: () => '',
    });
  }
  return _turndownInstance;
}

export function htmlToMarkdown(html) {
  return _getTurndownInstance().turndown(html);
}

/**
 * Strip non-content elements from HTML (scripts, styles, nav, ads, cookie banners).
 * Used for --format=html output and as fallback when Readability fails.
 * @param {string} html - Raw HTML to clean
 * @returns {string} Cleaned HTML with only content elements
 */
// Allowlist for sanitized output. Enforced by the cheerio pass in cleanHtmlFrom$ —
// DOMPurify's copy of these lists is inert under happy-dom (see the note in that function).
// Kept as module-level Sets so both the sanitize() call and the enforcement loop read one
// source of truth.
// Scope: NOT html-only. `cleanHtmlFrom$` also runs on the markdown path (formatMarkdown
// calls it before htmlToMarkdown), so editing these lists changes markdown output too —
// these Sets are module-local and not exported; markdown reaches them only via that call.
//
// The structural entries (html/head/body/title/main/nav/…) are load-bearing, not cosmetic:
// without them the enforcement pass unwraps the document skeleton into bare text.
// `iframe`, `script`, `style`, `meta` and `link` are deliberately ABSENT: an explicit
// removal selector in cleanHtmlFrom$ drops those subtrees outright, which is stricter than
// unwrapping them would be. The allowlist is the SECOND line here, not the only one —
// if that removal selector is ever deleted, `<script>` would unwrap to its text content
// instead of vanishing. Do not treat allowlist enforcement as covering them.
const _ALLOWED_TAGS = new Set([
  // structure
  'html',
  'head',
  'body',
  'title',
  'main',
  'nav',
  'header',
  'footer',
  'aside',
  // headings + text
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'a',
  'img',
  'picture',
  'source',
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
  // lists
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  // tables
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  // inline + misc
  'br',
  'hr',
  'sup',
  'sub',
  'small',
  'del',
  'ins',
  'mark',
  'time',
  'abbr',
  'cite',
  'q',
  'kbd',
  'samp',
  'var',
  'b',
  'i',
  'u',
  's',
  'wbr',
]);

const _ALLOWED_ATTR = new Set([
  'href',
  'src',
  'alt',
  'title',
  'width',
  'height',
  'class',
  'id',
  'colspan',
  'rowspan',
  'start',
  'type',
  'value',
  // structural/semantic attrs that carry no scripting or navigation primitive
  'datetime',
  'cite',
  'lang',
  'dir',
  'target',
  'rel',
  'open',
  'headers',
  'scope',
  'abbr',
  'align',
  'valign',
  'span',
]);

// The subset of _ALLOWED_ATTR whose VALUE is a URL, and so must be scheme-checked.
// Deliberately narrower than the allowlist: see the `title`/`alt` note in the loop below.
// `cite` is here because it is semantically a URL on <q>/<blockquote> — its absence from
// this set was the hole that let `<q cite="javascript:…">` ship. `datetime` is NOT here:
// it is a date string with no fetch or navigation semantics.
const _URL_ATTR = new Set(['href', 'src', 'cite']);

function cleanHtmlFrom$({ html }) {
  // why: DOMPurify (cure53, OpenSSF certified) is retained for the DOM-parsing half of
  // the job (mXSS, DOM clobbering) but its allowlist is NOT load-bearing here.
  // Measured 2026-10-05 against happy-dom 20.14.0 + dompurify 3.4.16: DOMPurify enforces
  // NEITHER ALLOWED_TAGS NOR ALLOWED_ATTR NOR ALLOW_DATA_ATTR on any input nested >=2
  // deep. It unwraps a LONE top-level node to its text (depth 1) and returns anything
  // deeper completely untouched. Real pages are always nested, so the allowlist below
  // did nothing on the shipped path — `<marquee>`, `<base href>`, `style=`, `ping=` and
  // `data-*` all reached output. The cheerio pass at the end of this function is the
  // load-bearing control, and it now enforces the SAME lists via _ALLOWED_*. One source
  // of truth: a second copy of these lists is how the two drifted apart in the first place.
  const cleaned = getDomPurify().sanitize(html, {
    ALLOWED_TAGS: [..._ALLOWED_TAGS],
    ALLOWED_ATTR: [..._ALLOWED_ATTR],
    ALLOW_DATA_ATTR: false,
  });
  // why: cheerio content cleanup removes non-semantic elements DOMPurify keeps.
  // The on* strip below is the PRIMARY XSS control for --format=html, not defense-in-depth —
  // see the measurement note above. Deleting it on the strength of a stale comment would
  // open a real hole.
  // ponytail: universal strip — covers all ~100+ on* handlers, not just the 9 common ones.
  const $parsed = getCheerio().load(cleaned);
  // why: strip dangerous tags DOMPurify+happy-dom may not fully remove — same set as _preCleanHtml()
  // but _preCleanHtml() only runs before Readability, not in the cleanHtml() HTML-output pipeline.
  // SEC: form elements — removed outright because a form in scraped output has no legitimate
  // use here and `action=` is a navigation primitive.
  $parsed(
    'script, style, noscript, iframe, object, embed, meta, ' +
      'form, input, select, option, button, label, fieldset, legend, link, template',
  ).remove();
  // SEC: strip MathML/SVG foreign-content elements — DOMPurify + happy-dom do not fully
  // sanitize these (mXSS bypass: math/mtext/svg nesting mutates textarea content such
  // that <a href="javascript:"> survives to output). pagehaul is a text scraper; these
  // elements are never needed in markdown/HTML output.
  $parsed(_MATHML_SVG_ELEMENTS).remove();
  $parsed('*').each((_, el) => {
    for (const attr of Object.keys(el.attribs || {})) {
      if (attr.startsWith('on') || !_ALLOWED_ATTR.has(attr)) {
        $parsed(el).removeAttr(attr);
        continue;
      }
      // SEC-AUDIT: scheme-check every URL-bearing attribute HERE, inside the loop that
      // already visits each one. The previous per-attribute SELECTOR list
      // (`[href*=":"]`, `[src*=":"]`, …) silently missed `cite`, and a hand-maintained
      // selector list is exactly the second-copy-of-the-rules drift that hoisting these
      // lists was meant to remove.
      // why _URL_ATTR and not "check every attribute": `title`/`alt` legitimately hold
      // prose that mentions a scheme ("what javascript: does"). Stripping those is
      // content loss in a text scraper — the same mistake as removing instead of
      // unwrapping non-allowed tags.
      if (!_URL_ATTR.has(attr)) continue;
      // decode before checking (CRIT-1) — `java%73cript:` and double-encoding defeat a
      // naive read; leading/interior whitespace and case defeat a naive prefix match.
      let val;
      try {
        val = decodeURIComponent(el.attribs[attr]);
      } catch {
        val = el.attribs[attr];
      }
      if (/^\s*(?:javascript|vbscript|livescript)\s*:/i.test(val) || /^\s*data\s*:/i.test(val)) {
        $parsed(el).removeAttr(attr);
      }
    }
    // SEC: `target="_blank"` hands the opened document a live `window.opener`, which it
    // can navigate to redirect the opener tab (reverse tabnabbing). Browsers from ~2019
    // imply noopener, but this artifact is a file a human opens — do not make safety
    // depend on their browser's vintage. OVERWRITE rather than merge: a page-supplied
    // rel="opener" must not survive next to ours and win a precedence fight.
    if (el.attribs?.target && /^\s*_blank\s*$/i.test(el.attribs.target)) {
      $parsed(el).attr('rel', 'noopener noreferrer');
    }
  });
  // SEC: enforce the tag allowlist here, where it is actually enforced.
  // why UNWRAP and not remove: <html>/<head>/<body>/<title> are structural and are listed in
  // _ALLOWED_TAGS, but the general case still bites — removing a non-allowed element deletes
  // its subtree, so an unknown/custom element silently swallows its own text. Removing instead
  // of unwrapping was measured returning the EMPTY STRING for whole pages before the
  // structural tags were added. Unwrapping keeps every scrapable byte and still drops the
  // element itself. Pin: tests/adversarial/xss-advanced.test.mjs SEC-202 / SEC-202b.
  $parsed('*').each((_, el) => {
    const tag = el.tagName?.toLowerCase();
    if (tag && !_ALLOWED_TAGS.has(tag)) $parsed(el).replaceWith($parsed(el).contents());
  });
  $parsed(
    'nav, footer, header, aside, .sidebar, .ad, .ads, .advertisement, ' +
      '.cookie-consent, .popup, .modal, #cookie-notice, [role="navigation"]',
  ).remove();
  return $parsed.html();
}

/**
 * Extract structured metadata from HTML.
 * Pulls JSON-LD scripts, OpenGraph meta tags, and Twitter Card meta tags.
 * @param {string} html - Raw HTML content
 * @returns {Object} Metadata object with jsonLd, openGraph, twitterCard arrays/maps
 */
function extractMetadataFrom$({ $ }) {
  const jsonLd = [];
  // ponytail: rate-limited warning — JSON-LD parse errors are common on malformed sites,
  // logging every one would flood stderr in batch mode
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

  const openGraph = {};
  $('meta[property^="og:"]').each((_, el) => {
    const prop = $(el).attr('property')?.replace('og:', '') || '';
    if (prop && !Object.hasOwn(Object.prototype, prop))
      openGraph[prop] = $(el).attr('content') || '';
  });

  const twitterCard = {};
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
// ponytail: backward-compat wrapper — tests and external callers pass raw HTML
export function extractTables(html) {
  return extractTablesFrom$({ $: getCheerio().load(html) });
}

function extractTablesFrom$({ $ }) {
  const tables = [];
  $('table').each((_, table) => {
    const $table = $(table);
    const headers = [];
    const hasThead = $table.find('thead').length > 0;
    const hasTbody = $table.find('tbody').length > 0;

    if (hasThead) {
      $table.find('thead th, thead td').each((_, cell) => {
        headers.push($(cell).text().trim());
      });
    } else {
      // No thead — first row with th elements is the header
      const firstRow = $table.find('tr').first();
      if (firstRow.find('th').length > 0) {
        firstRow.find('th').each((_, cell) => {
          headers.push($(cell).text().trim());
        });
      }
    }

    const rows = [];
    if (hasTbody) {
      $table.find('tbody tr').each((_, row) => {
        const cells = [];
        $(row)
          .find('td')
          .each((_, cell) => {
            cells.push($(cell).text().trim());
          });
        if (cells.length) rows.push(cells);
      });
    } else {
      const allRows = $table.find('tr');
      allRows.each((i, row) => {
        // Skip the header row we already captured
        if (headers.length > 0 && i === 0 && $(row).find('th').length > 0) return;
        const cells = [];
        $(row)
          .find('td, th')
          .each((_, cell) => {
            cells.push($(cell).text().trim());
          });
        if (cells.length) rows.push(cells);
      });
    }

    const csvRows = [headers, ...rows].map((r) =>
      r
        .map((c) => {
          let cell = c.replace(/[\r\n]+/g, ' '); // strip newlines
          cell = cell.replace(/^([=+\-@\t\r])/, "'$1"); // neutralize formula prefix
          return `"${cell.replace(/"/g, '""')}"`;
        })
        .join(','),
    );
    tables.push({ headers, rows, csv: csvRows.join('\n') });
  });
  return tables;
}

// ─── YAML FRONT MATTER ───────────────────────────────────────────────────────

// ponytail: escape for YAML double-quoted strings — quotes, backslashes, newlines
// why: \x85=NEL, \u2028=LINE SEPARATOR, \u2029=PARAGRAPH SEPARATOR — all break YAML double-quoted strings
const _escapeYamlValue = (s) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    // eslint-disable-next-line no-control-regex -- SEC-AUDIT: intentional control char strip (MED-11, VULN-2)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x85\u2028\u2029]+/g, ' ')
    .replace(/[\r\n]+/g, ' ');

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
    // eslint-disable-next-line no-control-regex -- SEC-AUDIT: intentional control char strip (MED-11)
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\x85\u200b\u200c\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066\u2067\u2068\u2069\ufeff\u00ad\u200d]/g,
    ' ',
  );

// ponytail: strip ANSI escape codes to prevent terminal injection from crafted page content
// VULN-1 FIX: comprehensive strip covering CSI, OSC, DCS, APC, PM, SS2/SS3 — not just CSI
const _ANSI_REGEX =
  // eslint-disable-next-line no-control-regex -- intentional ANSI escape detection
  /\x1B(?:[\x40-\x5a\x5c-\x5f]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[P\\^_].*?(?:\x1b\\|\x07))/g;
const _stripAnsi = (s) => s.replace(_ANSI_REGEX, '');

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
  if (metadata.jsonLd.length > 0) {
    lines.push('structured_data:');
    metadata.jsonLd.forEach((ld) => {
      lines.push(`  - type: "${_escapeYamlValue(ld['@type'] || 'unknown')}"`);
      if (ld.headline) lines.push(`    headline: "${_escapeYamlValue(ld.headline)}"`);
    });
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
async function formatJson({ $, html, url, metadata, scrapeMeta }) {
  const article = await extractReadable(html, url);
  const title = (article?.title || $('title').text().trim() || '').replace(/<[^>]*>/g, '');
  const description = ($('meta[name="description"]').attr('content') || '').replace(/<[^>]*>/g, '');
  const links = [];
  let linkCount = 0;
  $('a[href]').each((i, el) => {
    const href = $(el).attr('href');
    if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) {
      let resolvedHref = href;
      try {
        resolvedHref = new URL(href, url).href;
      } catch {
        /* keep original */
      }
      links.push({ text: $(el).text().trim().slice(0, 100), href: stripCredentials(resolvedHref) });
      if (++linkCount >= 5000) return false; // cap link array at 5K entries
    }
  });
  const tables = extractTablesFrom$({ $ });
  // why: content = turndown markdown (preserves headings, lists, links for LLM consumption)
  // textContent = flat text (backward compat for consumers that parsed the old plain-text content)
  const flatText = article?.textContent || $('body').text().replace(/\s+/g, ' ').trim();
  const markdownContent = article?.content ? htmlToMarkdown(cleanHtml(article.content)) : flatText;
  return JSON.stringify(
    {
      url,
      title,
      description,
      content: markdownContent,
      textContent: flatText,
      excerpt: article?.excerpt || flatText.slice(0, 300),
      htmlLength: html.length,
      textLength: flatText.length,
      linkCount: links.length,
      links: links.slice(0, 50),
      metadata,
      tables: tables.map((t) => ({ headers: t.headers, rows: t.rows, csv: t.csv })),
      ...(scrapeMeta ? { _meta: scrapeMeta } : {}),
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
// Source: Firecrawl removeUnwantedElements.ts (AGPL-3.0, pattern reimplementation).
// Critical: if pruned result is empty, re-derive without pruning (over-aggressive protection).
const _PRUNE_SELECTORS =
  'nav, footer, aside, header, .sidebar, .breadcrumb, .breadcrumbs, .menu, .navigation, [role="navigation"], [role="banner"], [role="contentinfo"]';

async function formatMarkdown({ $, html, url, metadata, showMetadata }) {
  // ponytail: prune on existing $ — avoids 2 extra cheerio DOMs (was: _pruneNonContent re-parse + $pruned re-parse).
  // Remove first, then serialize — prunedHtml is used by extractReadable worker and _buildMarkdown link footer.
  // Original $ not needed after this point — metadata was already extracted by formatOutput.
  $(_PRUNE_SELECTORS).remove();
  const prunedHtml = $.html();
  const article = await extractReadable(prunedHtml, url);
  if (article?.content && !_isArticleEmpty(article)) {
    return _buildMarkdown({ article, $, html: prunedHtml, url, metadata, showMetadata });
  }
  // fallback: no pruning — protects against over-aggressive removal
  const articleRaw = article?.content ? article : await extractReadable(html, url);
  return _buildMarkdown({ article: articleRaw, $, html, url, metadata, showMetadata });
}

function _isArticleEmpty(article) {
  const text = (article.textContent || '').replace(/\s+/g, '').trim();
  return text.length < 50;
}

function _buildMarkdown({ article, $, html, url, metadata, showMetadata }) {
  let markdown = '';
  // why: --metadata adds YAML front matter for LLM context; off by default
  if (showMetadata) markdown += buildFrontMatter(article, metadata) + '\n\n';
  if (article?.content) {
    // why: sanitize Readability output the same as fallback path — article.content may contain residual unsafe HTML
    const _sanitizeMd = (s) => {
      if (!s) return '';
      return s
        .replace(/[\r\n]+/g, ' ') // newlines → spaces
        .replace(/`/g, '\\`') // escape backticks
        .replace(/[()[\]]/g, '\\$&'); // escape brackets
    };
    let body = _stripControlChars(htmlToMarkdown(cleanHtmlFrom$({ html: article.content })));
    const header = `# ${_sanitizeMd(article.title || '')}\n\n`;
    // ponytail: strip leading H1 from body if it duplicates the title header
    if (article.title) {
      const titleLine = `# ${_sanitizeMd(article.title)}`;
      if (body.startsWith(titleLine)) body = body.slice(titleLine.length).replace(/^\n+/, '');
    }
    const meta = article.byline ? `*By ${_sanitizeMd(article.byline)}*\n\n` : '';
    markdown += header + meta + body;
  } else {
    markdown += _stripControlChars(htmlToMarkdown(cleanHtmlFrom$({ html })));
  }
  // Link footer: deduplicated URLs (like Jina Reader's X-With-Links-Summary)
  const seen = new Set();
  const urlList = [];
  $('a[href]').each((i, el) => {
    const href = $(el).attr('href');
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
        .replace(/[\[\]]/g, '\\$&') // eslint-disable-line no-useless-escape -- GAP-8: escape brackets
        .trim()
        .slice(0, 80) || resolved;
    if (!text) return; // skip empty links (HN vote arrows, etc.)
    urlList.push(`- [${text}](${_escapeMarkdownUrl(stripCredentials(resolved))})`);
    if (urlList.length >= 5000) return false; // cap link footer at 5K entries
  });
  if (urlList.length > 0) {
    markdown += `\n\n---\n\n## Links\n\n${urlList.join('\n')}`;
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
  const url = href.trim();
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
 * Respects SCRAPER_MAX_TOKENS env var for truncation (~4 chars/token).
 * @param {string} html - Raw scraped HTML
 * @param {string} url - Source URL (used for link resolution and Readability)
 * @param {string} format - Output format: 'markdown' | 'html' | 'json'
 * @param {Object} [opts] - Options
 * @param {string} [opts.selector] - CSS selector to scope extraction
 * @param {boolean} [opts.showMetadata] - Include YAML front matter in markdown
 * @returns {string} Formatted output ready for stdout or file
 */
export async function formatOutput(html, url, format, { selector, showMetadata, scrapeMeta } = {}) {
  const _origLen = html.length; // track original size for empty-output guard
  // SEC-AUDIT: strip \0MD: prefix — pagehaul's own fetchLight (fetch.mjs:372) adds this
  // sentinel for markdown content-type, but no consumer exists to short-circuit the pipeline.
  // NOTE: _stripControlChars replaces \x00 with SPACE, so \0MD: becomes " MD:" — not stripped.
  // We must strip BEFORE _stripControlChars runs (i.e., at formatOutput entry).
  if (html.startsWith('\x00MD:')) {
    html = html.slice(4); // strip null + "MD:" — full prefix removal
  }
  // ponytail: text/plain passthrough — llms.txt, robots.txt, etc. pass untouched.
  // Turndown corrupts underscores in URLs and aggressively wraps text into <p>/<ul>.
  if (html.startsWith('\x00TX:')) {
    return _stripControlChars(html.slice(4));
  }
  // ponytail: application/json fence — JSON is not HTML, don't run Readability on it.
  if (html.startsWith('\x00JS:')) {
    const raw = html.slice(4);
    const output = format === 'json' ? raw : '```json\n' + raw + '\n```';
    return _stripControlChars(output);
  }
  // Size gate — prevent memory amplification from oversized single-page HTML
  if (html.length > 5_000_000) {
    html = html.slice(0, 5_000_000);
    // ponytail: truncate at 5MB to cap cheerio DOM tree memory
  }
  // why: CSS selector scoping — extracts only matching element's HTML before processing
  // SEC-053: reject overly long selectors (DoS via ReDoS or catastrophic backtracking)
  if (selector) {
    if (selector.length > 200)
      throw new PagehaulError(FORMAT_INVALID, 'CSS selector too long (max 200 chars)');
    const $ = getCheerio().load(html);
    const matched = $(selector);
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

  const $ = getCheerio().load(html);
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
  });
  // H3 guard: large page + empty output = worker OOM or Readability failure.
  // Return degraded body text instead of empty string to avoid silent data loss.
  const stripped = _stripControlChars(_stripAnsi(output));
  if (stripped.length < 50 && _origLen > 500_000) {
    const degraded = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 5000);
    return degraded || stripped;
  }
  return stripped;
}

// Backward compat wrapper — used by tests only (mcp.mjs does NOT import cleanHtml)
export function cleanHtml(html) {
  return cleanHtmlFrom$({ $: getCheerio().load(html), html });
}

// Backward compat wrapper — exported, used in 3 test files
export function extractMetadata(html) {
  return extractMetadataFrom$({ $: getCheerio().load(html) });
}
