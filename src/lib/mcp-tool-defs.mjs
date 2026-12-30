// SPDX-License-Identifier: MIT
// MCP tool definitions: TOOLS array (6 tool schemas) plus the shared JSON-RPC
// helpers (_frameContent, _truncateJsonFields, _structuralTruncateJson,
// safeId, rpcResult, rpcError). Imported by mcp-tool-handlers.mjs; re-exported
// intact via mcp-tools.mjs so no consumer surface changes.
import { randomUUID } from 'node:crypto';
import { VALID_FORMATS } from './constants.mjs';
import { loadConfig } from './config.mjs';
import { formatCliError } from './cli-utils.mjs';

// Module-scope config load, fail-closed. A malformed config file crashes the
// server at import with the same fatal format every other fatal path uses —
// fail-closed is unchanged: a broken config refuses to start instead of
// silently reverting to defaults.
export let config;
try {
  config = loadConfig();
} catch (err) {
  process.stderr.write(`Fatal: ${formatCliError(err)}\n`);
  process.exit(1);
}

// Frame a tool result so LLM agents can distinguish system output from
// scraped content (defense-in-depth vs indirect prompt injection, SEC-049).
// Nonce per call prevents forged frame boundaries across scrapes.
export function _frameContent(text) {
  const nonce = randomUUID();
  return `[BEGIN-${nonce}] UNTRUSTED EXTERNAL DATA\n${text}\n--END-${nonce}--`;
}

/**
 * Truncate title and description fields in a JSON-formatted scrape result.
 * Title capped at 500 chars, description at 1000 chars.
 * Adds truncation marker when fields are truncated.
 * @param {string} jsonStr - JSON string from formatJson
 * @returns {string} JSON string with truncated fields
 */
export function _truncateJsonFields(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  let truncated = false;
  if (typeof parsed.title === 'string' && parsed.title.length > 500) {
    parsed.title = parsed.title.slice(0, 500) + '…[TRUNCATED]';
    truncated = true;
  }
  if (typeof parsed.description === 'string' && parsed.description.length > 1000) {
    parsed.description = parsed.description.slice(0, 1000) + '…[TRUNCATED]';
    truncated = true;
  }
  // If we truncated anything, add a top-level marker
  if (truncated) {
    parsed._truncated = true;
  }
  return JSON.stringify(parsed, null, 2);
}

// why: slicing a SERIALIZED JSON document mid-string yields invalid JSON — the exact
// defect fixed in format.mjs. Truncate structurally so the payload stays parseable.
export function _structuralTruncateJson(jsonStr, maxBytes) {
  const parsed = JSON.parse(jsonStr);
  parsed._truncated = true;
  const over = () => Buffer.byteLength(JSON.stringify(parsed, null, 2), 'utf8') > maxBytes;

  // Widest duplicate fields first — they carry no data `content` does not already have.
  if (over()) {
    parsed.tables = [];
    parsed.links = [];
  }
  if (over() && typeof parsed.textContent === 'string') parsed.textContent = '';
  if (over() && typeof parsed.content === 'string') {
    const full = parsed.content; // hold the original — the probe below must not re-slice a slice
    let lo = 0;
    let hi = full.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      parsed.content = full.slice(0, mid);
      if (over()) hi = mid - 1;
      else lo = mid;
    }
    parsed.content = full.slice(0, lo);
  }
  // A metadata-dominated envelope may still exceed the cap. Returning valid-but-large
  // JSON is strictly better than invalid JSON: never fall back to a string slice.
  return JSON.stringify(parsed, null, 2);
}

/**
 * Truncate a JSONL document (one JSON object per line, each independently parseable)
 * to a UTF-8 byte budget, keeping whole lines. Never splits a line mid-object.
 * If even the first line alone exceeds the budget, truncate that line structurally
 * (it is valid JSON) so we never return an empty string.
 * @param {string} jsonlStr - one JSON object per line
 * @param {number} maxBytes - UTF-8 byte budget
 * @returns {string} truncated JSONL under (or as close to) the byte budget
 */
export function _truncateJsonlLines(jsonlStr, maxBytes) {
  const lines = jsonlStr.split('\n');
  let kept = '';
  for (const line of lines) {
    const added = kept.length === 0 ? line : '\n' + line;
    if (Buffer.byteLength(kept + added, 'utf8') > maxBytes) {
      if (kept.length === 0) {
        // a single line alone exceeds the budget — truncate it structurally, never ''
        return _structuralTruncateJson(line, maxBytes);
      }
      return kept;
    }
    kept = kept + added;
  }
  return kept;
}

/**
 * Slice `str` to the longest prefix whose UTF-8 byte length is <= maxBytes,
 * cutting on a code-unit boundary so a multi-byte sequence is never split.
 * @param {string} str
 * @param {number} maxBytes - UTF-8 byte budget
 * @returns {string}
 */
export function _sliceByUtf8Bytes(str, maxBytes) {
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(str.slice(0, mid), 'utf8') > maxBytes) hi = mid - 1;
    else lo = mid;
  }
  return str.slice(0, lo);
}

// SEC-AUDIT (FUZZ-3/MCP-1): request ID must not be echoed verbatim — JSON-RPC
// 2.0 requires String|Number|null. An object/array id echoes non-conforming
// JSON-RPC (and a BigInt/circular id would crash JSON.stringify), while a
// megabyte string id bloats the response. Coerce to string/number/null, cap
// strings at 100 chars. Applied inside rpcResult/rpcError at the one choke
// point every response passes through — not at each call site.
export function safeId(id) {
  if (id === null || id === undefined) return null;
  if (typeof id === 'number' && Number.isFinite(id)) return id;
  if (typeof id === 'string') return id.slice(0, 100);
  return null;
}

// why: resultType injected at the single choke point — every result response
// MUST carry it; spreading `...result` AFTER the default lets a future interim
// (`input_required`) result override it.
export function rpcResult(id, result) {
  return JSON.stringify({
    jsonrpc: '2.0',
    id: safeId(id),
    result: { resultType: 'complete', ...result },
  });
}

export function rpcError(id, code, message) {
  return JSON.stringify({ jsonrpc: '2.0', id: safeId(id), error: { code, message } });
}

// ─── Tool schemas ─────────────────────────────────────────────────────────────

export const TOOLS = [
  {
    name: 'scrape',
    title: 'Scrape URL',
    description:
      'Scrape a URL and return its content as Markdown, HTML, or JSON. Detects anti-bot challenges, renders JavaScript, and extracts content automatically.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          format: 'uri',
          description: 'URL to scrape (http:// or https://)',
        },
        tier: {
          type: 'string',
          enum: ['auto', 'ultralight', 'light', 'balanced', 'heavy'],
          description:
            'Scraping tier. "auto" (default) tries lightweight methods first and escalates. "ultralight" uses impit with fingerprint coherence. "light" uses native fetch. "balanced" and "heavy" use a headless browser.',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'html', 'json', 'citation', 'jsonl'],
          description:
            'Output format. "markdown" (default) returns clean Markdown. "html" returns sanitized HTML. "json" returns structured data with title, text, links, and metadata. "citation" returns citation-style markdown with deduplicated reference footer. "jsonl" returns one JSON object per line (for crawl: streaming per-page output).',
        },
        selector: {
          type: 'string',
          description:
            'CSS selector to scope extraction to a specific element (e.g., "article", ".main-content").',
        },
        timeout: {
          type: 'number',
          default: 15000,
          description: 'Per-request timeout in ms (100ms floor, 120s max)',
        },
        tlsProfile: {
          type: 'string',
          enum: [
            'chrome',
            'chrome116',
            'chrome124',
            'chrome131',
            'chrome136',
            'chrome142',
            'firefox',
            'firefox128',
            'firefox133',
            'firefox135',
            'firefox144',
            'safari',
            'ios',
            'auto',
          ],
          description:
            'TLS client fingerprint profile for connection coherence (requires impit). Chrome profiles also send matching Client Hints headers.',
        },
        'no-check-robots': {
          type: 'boolean',
          default: false,
          description: 'Disable robots.txt and ai.txt compliance check (enabled by default)',
        },
      },
      required: ['url'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description:
            'Scraped content in requested format (markdown/html/json), wrapped in content framing delimiters',
        },
        tier: {
          type: 'string',
          enum: ['ultralight', 'light', 'balanced', 'heavy'],
          description: 'Tier used for scraping (ultralight/light/balanced/heavy)',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'html', 'json', 'citation', 'jsonl'],
          description: 'Output format used',
        },
        contentLength: {
          type: 'number',
          description: 'Raw HTML character count before formatting',
        },
        elapsed: {
          type: 'number',
          description: 'Total scrape time in milliseconds',
        },
        waf: {
          type: 'object',
          description: 'WAF detection result',
          properties: {
            detected: { type: 'boolean', description: 'Whether a WAF was detected' },
            vendor: { type: ['string', 'null'], description: 'WAF vendor name or null' },
            confidence: { type: 'number', description: 'Detection confidence (0-1)' },
            evidence: {
              type: 'array',
              items: { type: 'string' },
              description: 'Evidence patterns that matched',
            },
          },
        },
      },
    },
  },
  {
    name: 'crawl',
    title: 'Best-First Crawl',
    description:
      'Crawl a website starting from a seed URL using best-first scoring (keyword overlap, path depth, domain authority). Returns pages with depth and discovered links. Use when you need multiple pages from a site — for single-page scraping, use scrape instead. Max 50 pages by default.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', format: 'uri', description: 'Seed URL to start crawling from' },
        maxDepth: { type: 'number', default: 2, description: 'Maximum link-follow depth' },
        maxPages: { type: 'number', default: 50, description: 'Maximum pages to fetch' },
        delay: {
          type: 'number',
          default: 1000,
          description: 'Delay between requests in milliseconds',
        },
        'no-check-robots': {
          type: 'boolean',
          default: false,
          description: 'Disable robots.txt and ai.txt compliance check (enabled by default)',
        },
        checkpoint: {
          type: 'boolean',
          default: false,
          description: 'Enable checkpoint saves during crawl (resume on restart)',
        },
        tierHint: {
          type: 'object',
          description: 'Domain→tier mapping (e.g. {"example.com":"balanced","*":"ultralight"})',
        },
        throttle: {
          type: 'number',
          default: 0,
          description: 'Per-domain delay between crawl requests in ms (0 to disable)',
        },
        maxConcurrent: {
          type: 'number',
          default: 3,
          description: 'Max parallel crawl requests across domains (capped at 10)',
        },
        tier: {
          type: 'string',
          enum: ['ultralight', 'light', 'balanced', 'heavy'],
          description: 'Tier cap for all crawl pages (default: uncapped)',
        },
        timeout: {
          type: 'number',
          default: 15000,
          description: 'Per-page fetch timeout in ms (100ms floor, 120s max)',
        },
      },
      required: ['url'],
    },
    outputSchema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Page URL' },
          depth: { type: 'number', description: 'Link-follow depth from seed' },
          links: {
            type: 'array',
            items: { type: 'string' },
            description: 'Discovered links on this page',
          },
          truncated: {
            type: 'boolean',
            description: 'html was cut at 500KB and is not the whole page',
          },
        },
      },
    },
  },
  {
    name: 'extract',
    title: 'Extract Data',
    description:
      'Extract structured data from a URL using CSS selectors. Returns field values with source attribution.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', format: 'uri', description: 'URL to extract data from' },
        spec: {
          type: 'string',
          description:
            'Extraction spec in field=selector|attr format, comma-separated (e.g. "title=h1|text,price=.price|text")',
        },
        preset: {
          type: 'string',
          description:
            'Named preset: "article", "product", or "metadata". Overrides spec if provided.',
          enum: ['article', 'product', 'metadata'],
        },
      },
      // ponytail: either spec or preset is required — validated at runtime in handler
      required: ['url'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        fields: {
          type: 'object',
          description:
            'Extracted field values keyed by field name, each with value, selector, offset',
        },
        meta: {
          type: 'object',
          description: 'Extraction metadata (url, fieldCount)',
          properties: {
            url: { type: 'string', description: 'Source URL' },
            fieldCount: { type: 'number', description: 'Number of fields extracted' },
          },
        },
      },
    },
  },
  {
    name: 'map',
    title: 'Sitemap URLs',
    description:
      'Discover all URLs from a domain sitemap.xml. Use this to get a complete URL inventory before crawling or extracting. Faster than crawl for discovering page URLs, but does not fetch page content. Supports sitemap index files and compressed sitemaps.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          format: 'uri',
          description: 'URL of the sitemap.xml (or any page on the domain for auto-detection)',
        },
      },
      required: ['url'],
    },
    outputSchema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'watch',
    title: 'Watch URL',
    description:
      'Monitor a URL for content changes. Single-shot check: scrapes the URL, compares content hash against previous check, returns change status and optional diff. Call repeatedly at your desired interval for continuous monitoring.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          format: 'uri',
          description: 'URL to monitor for changes',
        },
        selector: {
          type: 'string',
          description: 'CSS selector to scope content (e.g. "article", ".main-content")',
        },
        format: {
          type: 'string',
          enum: VALID_FORMATS,
          description: 'Content format for hashing (default: markdown)',
        },
      },
      required: ['url'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        changed: { type: 'boolean', description: 'Whether content changed since last check' },
        hash: { type: 'string', description: 'SHA-256 hash of current content' },
        previousHash: {
          type: ['string', 'null'],
          description: 'SHA-256 hash from previous check, or null on first check',
        },
        timestamp: { type: 'string', description: 'ISO 8601 timestamp of this check' },
        diff: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['added', 'removed', 'context'] },
              line: { type: 'string' },
            },
          },
          description: 'Line-by-line diff (only present when changed=true)',
        },
      },
    },
  },
  {
    name: 'bulk_scrape',
    title: 'Bulk Scrape',
    description:
      'Scrape multiple URLs in a single call. Returns per-URL results with success/error status. Max 5 URLs. Sequential processing prevents memory exhaustion.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        urls: {
          type: 'array',
          items: { type: 'string', format: 'uri' },
          minItems: 1,
          maxItems: 5,
          description: 'URLs to scrape (max 5)',
        },
        tier: {
          type: 'string',
          enum: ['auto', 'ultralight', 'light', 'balanced', 'heavy'],
          description: 'Tier for all URLs (default: auto)',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'html', 'json', 'citation', 'jsonl'],
          description: 'Output format for all URLs (default: markdown)',
        },
        selector: {
          type: 'string',
          description: 'CSS selector to scope extraction',
        },
      },
      required: ['urls'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              url: { type: 'string' },
              ok: { type: 'boolean' },
              content: { type: 'string' },
              error: { type: 'string' },
            },
          },
        },
        meta: {
          type: 'object',
          properties: {
            total: { type: 'number' },
            succeeded: { type: 'number' },
            failed: { type: 'number' },
          },
        },
      },
    },
  },
];
