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

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { getCheerio } from './lazy-deps.mjs';
import { sanitizeHtml$, ALLOWED_TAGS, ALLOWED_ATTR } from './sanitize-html.mjs';
import { stripUrlCredentials as stripCredentials, redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, FORMAT_INVALID } from './errors.mjs';
import { _ANSI_RE } from './logger.mjs';
import { getTurndownInstance, resetTurndownInstance } from './TurndownRuleRegistry.mjs';
import { _dispatchWorkerImpl } from './format-workers.mjs';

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

// Bound for nested-table depth — extraction and Markdown conversion both recurse
// the DOM, so input deeper than this is trimmed before it reaches them (DoS guard).
const MAX_TABLE_DEPTH = 25;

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
export async function extractReadable(html, _url, diagnostics) {
  // Size gate: cap input at 1MB to prevent Readability from consuming excessive memory
  // on adversarial HTML (deeply nested divs, massive tables, etc.)
  const _TRUNCATION_MARKER = '\n\n[Content truncated at 1MB — full source exceeds limit]';
  let _truncated = false;
  if (html.length > 1_000_000) {
    html = html.slice(0, 1_000_000);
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
  const $ = getCheerio().load(html);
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
  const $parsed = getCheerio().load(html);
  // Strip HTML comments (can leak internal structure or carry conditional IE payloads)
  // Check both element children AND root contents (for IE conditional comments at root level)
  $parsed('*')
    .contents()
    .filter((_, node) => node.type === 'comment')
    .remove();
  $parsed
    .root()
    .contents()
    .filter((_, node) => node.type === 'comment')
    .remove();
  // Strip dangerous tags outright (stricter than unwrapping).
  // These are NOT in ALLOWED_TAGS and would unwrap if reached by the shared loop,
  // but removing them here is stricter: a <script>'s text content is never meaningful
  // scraped output, and <link> carries a navigation primitive (href).
  $parsed(_MATHML_SVG_ELEMENTS).remove();
  $parsed(
    'script, style, noscript, iframe, object, embed, meta, ' +
      'form, input, select, option, button, label, fieldset, legend, link, template',
  ).remove();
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
// ponytail: backward-compat wrapper — tests and external callers pass raw HTML
export function extractTables(html) {
  return extractTablesFrom$({ $: getCheerio().load(html) });
}

// Count TABLE ancestors with raw DOM (no cheerio collection building — cheerio's
// `.parents('table')` is quadratic on deep nesting and is the DoS vector itself).
function _tableNestingDepth(el) {
  let depth = 0;
  for (let p = el.parentNode; p && p.tagName; p = p.parentNode) {
    if (p.tagName === 'table') depth++; // htmlparser2 tag names are lowercase
  }
  return depth;
}
function extractTablesFrom$({ $ }) {
  const tables = [];
  $('table').each((_, table) => {
    if (_tableNestingDepth(table) > MAX_TABLE_DEPTH) return; // skip deeply nested tables (DoS guard)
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
      // ponytail: direct children only — nested tables' rows belong to their own
      // table entry (bounded by MAX_TABLE_DEPTH), not flattened into the parent.
      // $table.find('tbody tr') rescued every descendant tr, so a 300-deep nest
      // extracted ~300 rows × nested cell text = O(n^2) DoS (~5s+ per table).
      $table
        .children('tbody')
        .children('tr')
        .each((_, row) => {
          const cells = [];
          $(row)
            .find('td')
            .each((_, cell) => {
              cells.push($(cell).text().trim());
            });
          if (cells.length) rows.push(cells);
        });
    } else {
      const allRows = $table.children('tr');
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
// why: \x85=NEL, U+2028=LINE SEPARATOR, U+2029=PARAGRAPH SEPARATOR — all break YAML double-quoted strings
const _escapeYamlValue = (s) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    // eslint-disable-next-line no-control-regex -- SEC-AUDIT: intentional control char strip (MED-11, VULN-2)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x85]+/g, ' ')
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
    // eslint-disable-next-line no-control-regex, no-irregular-whitespace -- SEC-AUDIT: intentional control char strip (MED-11)
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\x85​‌‎‏\u2028\u2029‪-‮⁠⁦⁧⁨⁩﻿­‍]/g,
    ' ',
  );

// ponytail: strip ANSI escape codes to prevent terminal injection from crafted page content
// VULN-1 FIX: comprehensive strip covering CSI, OSC, DCS, APC, PM, SS2/SS3 — not just CSI
// why: first alt matched ] (0x5d) as single-char, but ] after ESC starts OSC — must exclude ] from first alt
const _stripAnsi = (s) => s.replace(_ANSI_RE, '');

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
  // ponytail: prune on existing $ — avoids 2 extra cheerio DOMs (was: _pruneNonContent re-parse + $pruned re-parse).
  // Remove first, then serialize — prunedHtml is used by extractReadable worker and _buildMarkdown link footer.
  // Original $ not needed after this point — metadata was already extracted by formatOutput.
  $(_PRUNE_SELECTORS).remove();
  const prunedHtml = $.html();
  const article = await _extractReadableSafe(prunedHtml, url, diagnostics);
  if (article?.content && !_isArticleEmpty(article)) {
    return _buildMarkdown({ article, $, html: prunedHtml, url, metadata, showMetadata });
  }
  // fallback: no pruning — protects against over-aggressive removal
  const articleRaw = article?.content
    ? article
    : await _extractReadableSafe(html, url, diagnostics);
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
    const cleanedHtml = cleanHtmlFrom$({ html: article.content });
    let body = _stripControlChars(htmlToMarkdown(_stripAnsi(cleanedHtml)));
    const header = `# ${_sanitizeMd(article.title || '')}\n\n`;
    // ponytail: strip leading H1 from body if it duplicates the title header
    if (article.title) {
      const titleLine = `# ${_sanitizeMd(article.title)}`;
      if (body.startsWith(titleLine)) body = body.slice(titleLine.length).replace(/^\n+/, '');
    }
    const meta = article.byline ? `*By ${_sanitizeMd(article.byline)}*\n\n` : '';
    markdown += header + meta + body;
  } else {
    const cleanedHtml = cleanHtmlFrom$({ html });
    markdown += _stripControlChars(htmlToMarkdown(_stripAnsi(cleanedHtml)));
  }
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
  if (html.startsWith('\x00MD:')) {
    html = html.slice(4); // strip null + "MD:" — full prefix removal
  }
  // ponytail: text/plain passthrough — llms.txt, robots.txt, etc. pass untouched.
  // Turndown corrupts underscores in URLs and aggressively wraps text into <p>/<ul>.
  // 500K gate applies before return so oversized text is truncated like any other payload.
  if (html.startsWith('\x00TX:')) {
    const raw = html.slice(4);
    const gated = raw.length > 500_000 ? raw.slice(0, 500_000) : raw;
    const marker = raw.length > 500_000 ? _TRUNCATION_MARKER : '';
    return _stripControlChars(gated) + marker;
  }
  // ponytail: application/json fence — JSON is not HTML, don't run Readability on it.
  // 500K gate applies before return; machine formats get no prose marker (would corrupt JSON).
  if (html.startsWith('\x00JS:')) {
    const raw = html.slice(4);
    const gated = raw.length > 500_000 ? raw.slice(0, 500_000) : raw;
    const marker =
      format === 'json' || format === 'jsonl' ? '' : raw.length > 500_000 ? _TRUNCATION_MARKER : '';
    const output = format === 'json' ? gated : '```json\n' + gated + '\n```';
    return _stripControlChars(output) + marker;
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
  // Size gate — applied AFTER selector scoping so _sizeGateFired reflects the
  // scoped fragment length, not the original body length. A page >500K whose
  // selector matches a small fragment does not fire the gate.
  // 500K keeps cheerio.load on the main thread within the 2.7GB RAM budget;
  // the previous 5MB gate OOMed on adversarial pages (e.g. wiki-infobox-light, 998K).
  let _sizeGateFired = false;
  if (html.length > 500_000) {
    html = html.slice(0, 500_000);
    _sizeGateFired = true;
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
    const $out = getCheerio().load(output);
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
    const degradedBody = getCheerio().load(cleanHtmlFrom$({ html }))('body').text();
    const degraded = degradedBody.replace(/\s+/g, ' ').trim().slice(0, 5000);
    const degradedOut = _stripControlChars(_stripAnsi(degraded)); // degraded path: raw body needs both (ANSI first)
    if (!degradedOut) return stripped; // empty degradation → keep the marker-bearing output
    return _sizeGateFired ? degradedOut + _TRUNCATION_MARKER : degradedOut;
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
