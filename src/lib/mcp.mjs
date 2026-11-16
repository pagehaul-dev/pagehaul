#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul MCP server — Model Context Protocol tools over stdio.
 *
 * Exposes 6 tools (scrape, crawl, extract, map, watch, bulk_scrape) for LLM agents (Claude, GPT, etc.)
 * via JSON-RPC 2.0 over stdin/stdout (MCP stdio transport).
 *
 * Usage:
 *   node lib/mcp.mjs
 *   npm run mcp
 *
 * MCP config (add to your MCP client config):
 *   { "command": "node", "args": ["src/lib/mcp.mjs"] }
 */

import dns from 'node:dns';
// IPv4-first DNS: undici (native fetch) breaks on dual-stack hosts without IPv6.
dns.setDefaultResultOrder('ipv4first');

import { randomUUID } from 'node:crypto';
import { scrapeUrl } from './scrape.mjs';
import { VERSION } from './version.mjs';
import { validateUrl, redactUrl, redactUrlsInText, stripBidiChars } from './ssrf.mjs';
import { sanitizeForLog } from './logger.mjs';
import { TraceContext, createTelemetryLogger } from './observability.mjs';
import { PagehaulError, SCRAPE_TIMEOUT } from './errors.mjs';
import { loadConfig } from './config.mjs';
import { formatCliError } from './cli-utils.mjs';
import { VALID_FORMATS } from './constants.mjs';

// why: lazy imports in each handler — crawl, fetch, extract, robots modules
// are imported dynamically when first called, not at module load time. This avoids
// test runner hangs caused by static imports of heavy dependencies (cheerio, etc.).
// ssrf.mjs (validateUrl, redactUrl) is imported statically — it has no heavy deps.

// why the catch: this is MODULE SCOPE, so a throw from loadConfig crashes the
// server at import with a raw stack over stdio. T29 made a malformed config file
// throw CONFIG_INVALID rather than silently reverting to defaults — which is
// correct — but the operator's whole error surface was a stack trace.
// Fail-closed is unchanged: the server still refuses to start on a broken config.
// Only the surface changes, to the same format every other fatal path uses.
let config;
try {
  config = loadConfig();
} catch (err) {
  process.stderr.write(`Fatal: ${formatCliError(err)}\n`);
  process.exit(1);
}

// Tenant resolution for MCP — derive from session/client identity or use default
const MCP_TENANT_ID = process.env.PAGEHAUL_TENANT_ID || 'mcp';

// MCP observability: structured JSONL logger to stderr (stdout is JSON-RPC)
const _mcpLogger = createTelemetryLogger({ module: 'mcp', output: 'stderr' });

// Per-tool latency tracking (in-memory, exposed via getMcpMetricsSnapshot)
const _toolLatencies = new Map(); // toolName -> number[] (ms)
function _recordToolLatency(toolName, ms, outcome) {
  if (!_toolLatencies.has(toolName)) _toolLatencies.set(toolName, []);
  _toolLatencies.get(toolName).push(ms);
  // Keep bounded (last 1000 per tool)
  const arr = _toolLatencies.get(toolName);
  if (arr.length > 1000) arr.splice(0, arr.length - 1000);
}

// Exported for observability coverage tests / metrics
export function getMcpMetricsSnapshot() {
  const out = {};
  for (const [name, arr] of _toolLatencies.entries()) {
    const sorted = [...arr].sort((a, b) => a - b);
    out[name] = {
      count: sorted.length,
      p50: sorted.length ? sorted[Math.ceil(0.5 * sorted.length) - 1] : 0,
      p95: sorted.length ? sorted[Math.ceil(0.95 * sorted.length) - 1] : 0,
      p99: sorted.length ? sorted[Math.ceil(0.99 * sorted.length) - 1] : 0,
    };
  }
  return out;
}

// why: cache hints on the tools/list result. The tool registry is static and
// identical for every user, so it is public; ttlMs is a CLIENT-side freshness hint for
// the registry, NOT the HTML cache TTL (do not confuse the two).
const _STATIC_RESULT_TTL_MS = 300_000; // why: 5 min — the spec's own tools/list example value

const TOOLS = [
  {
    name: 'scrape',
    title: 'Scrape URL',
    description:
      'Scrape a URL and return its content as Markdown, HTML, or JSON. Handles anti-bot detection, JavaScript rendering, and content extraction automatically.',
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
            'Scraping tier. "auto" (default) tries lightweight methods first and escalates. "ultralight" uses impit with anti-detection. "light" uses native fetch. "balanced" and "heavy" use a headless browser.',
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
        impersonate: {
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
            'TLS impersonation profile for anti-bot evasion (requires impit). Chrome profiles also send matching Client Hints headers.',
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
          enum: VALID_FORMATS,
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

// ─── JSON-RPC 2.0 helpers ─────────────────────────────────────────────────────

// SEC-AUDIT (FUZZ-3/MCP-1): request ID must not be echoed verbatim — JSON-RPC
// 2.0 requires String|Number|null. An object/array id echoes non-conforming
// JSON-RPC (and a BigInt/circular id would crash JSON.stringify), while a
// megabyte string id bloats the response. Coerce to string/number/null, cap
// strings at 100 chars. Applied inside rpcResult/rpcError so every response id
// is sanitized at the choke point, not at each call site.
function safeId(id) {
  if (id === null || id === undefined) return null;
  if (typeof id === 'number' && Number.isFinite(id)) return id;
  if (typeof id === 'string') return id.slice(0, 100);
  return null;
}

// why: resultType is injected at the ONE choke point every result passes through
// (rpcResult, :415 — all 19 result sites route through it). Every result response MUST
// carry it; a per-tool value would be an unrecognized ResultType and clients MUST treat
// that as invalid. Spreading `...result` AFTER the default lets a future interim
// (`input_required`) result override it.
function rpcResult(id, result) {
  return JSON.stringify({
    jsonrpc: '2.0',
    id: safeId(id),
    result: { resultType: 'complete', ...result },
  });
}

function rpcError(id, code, message) {
  return JSON.stringify({ jsonrpc: '2.0', id: safeId(id), error: { code, message } });
}

// ─── Request handler ──────────────────────────────────────────────────────────

async function handleRequest(msg) {
  const { method, params, id } = msg;

  // why: MCP initialize handshake — required before any tool calls
  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2026-07-28',
      capabilities: { tools: {} },
      serverInfo: { name: 'pagehaul', version: VERSION },
    });
  }

  // why: notification — no response needed (no id)
  if (method === 'notifications/initialized') return null;

  // why: tool discovery — client calls this to list available tools
  if (method === 'tools/list') {
    return rpcResult(id, { tools: TOOLS, ttlMs: _STATIC_RESULT_TTL_MS, cacheScope: 'public' });
  }

  // why: server/discover is a JSON-RPC METHOD (sibling of tools/list), not a tool.
  // DiscoverResult per spec 2026-07-28: supportedVersions is an ARRAY; capabilities uses
  // the standard capability names; serverInfo lives in the reserved _meta namespace.
  if (method === 'server/discover') {
    return rpcResult(id, {
      supportedVersions: ['2026-07-28'],
      capabilities: { tools: {} },
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'pagehaul', version: VERSION } },
      ttlMs: _STATIC_RESULT_TTL_MS,
      cacheScope: 'public',
    });
  }

  // why: tool execution — the core entry point
  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    // SEC-AUDIT (FUZZ-3/MCP-1): Object.hasOwn prevents __proto__/constructor/toString
    // from resolving to inherited Object.prototype methods (which are truthy but not handlers)
    const handler = Object.hasOwn(TOOL_HANDLERS, name) ? TOOL_HANDLERS[name] : undefined;
    if (!handler) {
      _mcpLogger.warn('unknown-tool', { tool: name || 'unknown', traceId: null });
      return rpcError(id, -32602, `Unknown tool`);
    }
    if (!args || typeof args !== 'object') {
      _mcpLogger.warn('invalid-args', { tool: name, traceId: null });
      return rpcError(id, -32602, `Invalid arguments for ${name || 'unknown tool'}`);
    }

    // MCP observability: trace context from params._meta (W3C traceparent) or generate
    const meta = (params && params._meta) || (msg && msg._meta) || {};
    let traceId;
    let spanId;
    const extracted = TraceContext.extract(meta);
    if (extracted) {
      traceId = extracted.traceId;
      spanId = extracted.spanId;
    } else if (typeof meta.traceId === 'string' && meta.traceId.length > 0) {
      traceId = meta.traceId;
      spanId = meta.spanId || TraceContext.generateSpanId();
    } else {
      traceId = TraceContext.generateTraceId();
      spanId = TraceContext.generateSpanId();
    }

    // Per-call logger with trace context so top-level traceId matches
    const callLogger = createTelemetryLogger({ module: 'mcp', traceId, spanId, output: 'stderr' });

    const start = Date.now();
    let outcome = 'ok';
    try {
      const result = await _withTimeout(handler, args, id);
      return result;
    } catch (err) {
      outcome = 'error';
      // Truncate redacted message to limit exposure of any residual sensitive content
      // (council-reviewed convention: sanitizeForLog + redactUrlsInText; +200-char cap here)
      const _errMsg = sanitizeForLog(redactUrlsInText(err?.message || ''));
      callLogger.error('tool-error', {
        tool: name,
        error: _errMsg.length > 200 ? _errMsg.slice(0, 200) + '…[TRUNCATED]' : _errMsg,
      });
      throw err;
    } finally {
      const ms = Date.now() - start;
      _recordToolLatency(name, ms, outcome);
      callLogger.info('tool-complete', { tool: name, latencyMs: ms, outcome });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

// ─── TIMEOUT WRAPPER ──────────────────────────────────────────────────────────
// why: MCP tool calls run in stdio transport — a stuck handler blocks ALL subsequent
// requests (readline is sequential). 120s matches the browser tier's default timeout.
// Uses AbortController to cancel underlying operations on timeout, preventing
// floating promises that consume browser/network resources after client timeout.
const _withTimeout = (handler, args, id, ms = 120000) => {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new PagehaulError(SCRAPE_TIMEOUT, `Tool timed out after ${ms / 1000}s`));
    }, ms);
  });
  const promise = handler({ ...args, signal: controller.signal }, id);
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// ─── CONTENT FRAMING ──────────────────────────────────────────────────────────
// SEC-AUDIT: defense-in-depth against indirect prompt injection in MCP results.
// Delimiters provide a clear boundary between tool results and external data,
// helping LLM agents distinguish system output from scraped content.
// ponytail: nonce per-call prevents forged frame boundaries across scrapes
const _frameContent = (text) => {
  const nonce = randomUUID();
  return `[BEGIN-${nonce}] UNTRUSTED EXTERNAL DATA\n${text}\n--END-${nonce}--`;
};

/**
 * Truncate title and description fields in a JSON-formatted scrape result.
 * Title capped at 500 chars, description at 1000 chars.
 * Adds truncation marker when fields are truncated.
 * @param {string} jsonStr - JSON string from formatJson
 * @returns {string} JSON string with truncated fields
 */
const _truncateJsonFields = (jsonStr) => {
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
};

// why: slicing a SERIALIZED JSON document mid-string yields invalid JSON — the exact
// defect fixed in format.mjs. Truncate structurally so the payload stays parseable.
const _structuralTruncateJson = (jsonStr, maxBytes) => {
  const parsed = JSON.parse(jsonStr);
  parsed._truncated = true;
  const over = () => JSON.stringify(parsed, null, 2).length > maxBytes;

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
};

// ─── Tool handlers ───────────────────────────────────────────────────────────

// SEC-051: sanitized error responses — err.message may leak internal paths/details
// ponytail: log full error server-side, return only action + URL to client
const _redact = (url) => {
  try {
    return redactUrl(url);
  } catch {
    return 'unknown';
  }
};

const _mcpError = (action, redacted, err) => {
  // SEC-AUDIT (CLI-4/MCP-5): sanitize err.message — attacker-controlled HTTP status
  // reason-phrase can embed ANSI/OSC sequences that bypass the logger.
  //
  // why redactUrlsInText UNDER sanitizeForLog: sanitizeForLog strips ANSI and control
  // chars but has never touched URLs, so a transport error's embedded request URL —
  // query string and userinfo included — went to stderr verbatim. The two concerns
  // are orthogonal, not competing: redact first, then strip the escape sequences a
  // hostile page could ride in on the reason-phrase. The MCP RESPONSE below is built
  // from `redacted`, not from err.message, so it was always clean; this is the stderr
  // twin of the bulk.mjs fix in e437b18.
  console.error(
    `[mcp] ${action} failed (url: ${redacted}): ${sanitizeForLog(redactUrlsInText(err.message))}`,
  );
  const code = err instanceof PagehaulError ? err.code : undefined;
  const codePrefix = code ? `${code}: ` : '';
  const safeMsg = `${codePrefix}Error: ${action} failed — ${redacted}`;
  return { content: [{ type: 'text', text: safeMsg }], isError: true };
};

async function _ssrfGuard(url, id) {
  try {
    if (await validateUrl(url)) return null;
  } catch (err) {
    if (err?.code === 'DNS_LOOKUP_FAILED') {
      return rpcResult(id, {
        content: [
          { type: 'text', text: `DNS_LOOKUP_FAILED: DNS resolution failed — ${redactUrl(url)}` },
        ],
        isError: true,
      });
    }
    throw err;
  }
  return rpcResult(id, {
    content: [
      { type: 'text', text: `SSRF_BLOCKED: URL blocked by SSRF protection — ${redactUrl(url)}` },
    ],
    isError: true,
  });
}

export const TOOL_HANDLERS = {
  scrape: async (args, id) => {
    try {
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      const format = args.format || config.format || 'markdown';
      // Compliance check: default on, opt-out via no-check-robots
      const checkRobots = !args['no-check-robots'];
      const { content, tier, waf, degraded, truncated } = await scrapeUrl(
        args.url,
        args.tier || config.tier || 'auto',
        format,
        {
          selector: args.selector,
          timeout: args.timeout, // floor+clamp applied at scrapeUrl chokepoint
          _jar: new Map(), // SEC: per-request cookie isolation for multi-user MCP server
          skipThrottle: true, // single-scrape: throttle only matters for crawl politeness
          tenantId: MCP_TENANT_ID,
          impersonate: args.impersonate,
          signal: args.signal, // propagate abort signal for timeout cancellation
          checkRobots,
        },
      );
      let output = content;
      if (format === 'json') {
        output = _truncateJsonFields(output);
      }
      // why: truncate BEFORE framing — slicing after _frameContent orphans the END delimiter
      const MAX_OUTPUT_BYTES = 500 * 1024;
      if (output.length > MAX_OUTPUT_BYTES) {
        output =
          format === 'json' || format === 'jsonl'
            ? _structuralTruncateJson(output, MAX_OUTPUT_BYTES)
            : output.slice(0, MAX_OUTPUT_BYTES) + '\n\n[TRUNCATED: output exceeded 500KB]';
      }
      output = _frameContent(output);
      return rpcResult(id, {
        content: [{ type: 'text', text: output }],
        // why: metadata helps the agent decide if it needs to retry with a different tier
        // why: markdown is the default format and carries no in-band truncation field the agent can
        // read; without this an agent pasting `content` into its context has no idea it got a prefix.
        _meta: {
          tier,
          format,
          waf,
          ...(degraded ? { degraded: true } : {}),
          ...(truncated ? { truncated: true } : {}),
        },
      });
    } catch (err) {
      return rpcResult(id, _mcpError('scrape', _redact(args.url), err));
    }
  },

  crawl: async (args, id) => {
    try {
      const { crawl, normalizeCrawlParams } = await import('./crawl.mjs');
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      // SEC-044: memory cap — cap at 50 results or 10MB cumulative JSON, whichever hit first
      const results = [];
      const CRAWL_MAX_RESULTS = 50;
      const CRAWL_MAX_BYTES = 10 * 1024 * 1024;
      let totalBytes = 0;
      const {
        depth: maxDepth,
        maxPages,
        delay,
        throttle,
        maxConcurrent,
        checkRobots,
      } = normalizeCrawlParams({
        depth: args.maxDepth,
        maxPages: args.maxPages,
        delay: args.delay,
        throttle: args.throttle,
        maxConcurrent: args.maxConcurrent,
        // Default-on: use no-check-robots (inverted flag)
        'no-check-robots': args['no-check-robots'],
      });
      // SEC-052: prototype guard — reject inherited properties on tierHint
      let tierHint = null;
      if (args.tierHint && typeof args.tierHint === 'object') {
        const { validateTierHint } = await import('./tier-decision.mjs');
        try {
          validateTierHint(args.tierHint);
        } catch (err) {
          return rpcResult(id, _mcpError('crawl', _redact(args.url), err));
        }
        tierHint = args.tierHint;
      }
      for await (const page of crawl(args.url, {
        maxDepth,
        maxPages,
        delay,
        checkRobots: checkRobots ?? false,
        checkpoint: args.checkpoint ?? false,
        tierHint,
        tier: args.tier, // capped inside crawl() with Math.min; validated fail-closed
        timeout: args.timeout, // floor+clamp inside crawl() via normalizeTimeout
        throttle,
        maxConcurrent,
        _jar: new Map(), // SEC: per-request cookie isolation for multi-user MCP server
        tenantId: MCP_TENANT_ID,
        signal: args.signal, // propagate abort signal for timeout cancellation
      })) {
        // SEC-044: strip html field from crawl results to reduce memory
        const stripped = { ...page };
        delete stripped.html;
        // M1: strip bidi override chars from discovered links AND the result url
        if (Array.isArray(stripped.links)) {
          stripped.links = stripped.links.map(stripBidiChars);
        }
        if (typeof stripped.url === 'string') {
          stripped.url = stripBidiChars(stripped.url);
        }
        const json = JSON.stringify(stripped);
        totalBytes += json.length;
        if (results.length >= CRAWL_MAX_RESULTS || totalBytes > CRAWL_MAX_BYTES) break;
        results.push(stripped);
      }
      return rpcResult(id, {
        content: [{ type: 'text', text: _frameContent(JSON.stringify(results)) }],
      });
    } catch (err) {
      return rpcResult(id, _mcpError('crawl', _redact(args.url), err));
    }
  },

  extract: async (args, id) => {
    const spec = args.preset || args.spec;
    if (!spec) {
      return rpcResult(id, {
        content: [
          {
            type: 'text',
            text: 'Error: provide either spec (field=selector|attr) or preset (article|product|metadata)',
          },
        ],
        isError: true,
      });
    }
    // Explicit error for removed LLM extraction feature
    if (args.llmPrompt) {
      return rpcResult(id, {
        content: [
          {
            type: 'text',
            text: 'LLM_REMOVED: LLM extraction removed. Use CSS selectors with spec or preset.',
          },
        ],
        isError: true,
      });
    }
    try {
      const { fetchAndExtract } = await import('./extract.mjs');
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;

      const result = await fetchAndExtract(args.url, spec, {
        _jar: new Map(), // SEC: per-request cookie isolation for multi-user MCP server
        tenantId: MCP_TENANT_ID,
        signal: args.signal, // propagate abort signal for timeout cancellation
      });

      // M1: strip bidi override chars from extract field values
      if (result && typeof result === 'object' && result.fields) {
        for (const [key, value] of Object.entries(result.fields)) {
          if (typeof value === 'string') {
            result.fields[key] = stripBidiChars(value);
          }
        }
      }

      return rpcResult(id, {
        content: [{ type: 'text', text: _frameContent(JSON.stringify(result)) }],
      });
    } catch (err) {
      return rpcResult(id, _mcpError('extract', _redact(args.url), err));
    }
  },

  map: async (args, id) => {
    try {
      const { fetchSitemap, discoverSitemapUrl } = await import('./robots.mjs');
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      let sitemapUrls = await fetchSitemap(args.url, { signal: args.signal });
      // F8: if no URLs found, discover sitemap via robots.txt Sitemap: + /sitemap.xml probe
      if (sitemapUrls.length === 0) {
        const discovered = await discoverSitemapUrl(args.url);
        if (discovered && discovered !== args.url) sitemapUrls = await fetchSitemap(discovered);
      }
      // Security: every URL from the sitemap must be SSRF-validated before inclusion
      const validated = [];
      for (const u of sitemapUrls) {
        // SEC: skip URLs with DNS failures instead of crashing the entire sitemap
        try {
          if (await validateUrl(u)) {
            validated.push(u);
          }
        } catch {
          // DNS lookup failed for this URL — skip, don't abort the whole sitemap
        }
      }
      // M1: strip bidi override chars from map endpoint URLs
      const stripped = validated.map(stripBidiChars);
      return rpcResult(id, {
        content: [{ type: 'text', text: _frameContent(JSON.stringify(stripped)) }],
      });
    } catch (err) {
      return rpcResult(id, _mcpError('map', _redact(args.url), err));
    }
  },

  watch: async (args, id) => {
    try {
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      const { watchUrl } = await import('./watch.mjs');
      const result = await watchUrl(args.url, {
        format: args.format || 'markdown',
        selector: args.selector,
        tenantId: MCP_TENANT_ID,
        signal: args.signal, // propagate abort signal for timeout cancellation
      });
      return rpcResult(id, {
        content: [{ type: 'text', text: _frameContent(JSON.stringify(result)) }],
      });
    } catch (err) {
      return rpcResult(id, _mcpError('watch', _redact(args.url), err));
    }
  },

  bulk_scrape: async (args, id) => {
    try {
      const { bulkScrape } = await import('./bulk.mjs');
      const result = await bulkScrape(args.urls, {
        tier: args.tier || config.tier || 'auto',
        format: args.format || config.format || 'markdown',
        selector: args.selector,
        tenantId: MCP_TENANT_ID,
        signal: args.signal, // propagate abort signal for timeout cancellation
      });
      // M2: all-fail batches set isError so MCP clients see the failure —
      // partial success stays success-with-meta (§10 ruling)
      const allFailed = result.meta.failed === result.meta.total && result.meta.total > 0;
      return rpcResult(id, {
        content: [{ type: 'text', text: _frameContent(JSON.stringify(result)) }],
        ...(allFailed ? { isError: true } : {}),
      });
    } catch (err) {
      return rpcResult(id, _mcpError('bulk_scrape', 'bulk', err));
    }
  },
};

export {
  handleRequest,
  TOOLS,
  _withTimeout,
  _frameContent,
  _truncateJsonFields,
  _structuralTruncateJson,
};

// ─── Stdio transport ──────────────────────────────────────────────────────────
// why: MCP stdio transport reads newline-delimited JSON-RPC from stdin,
// writes responses to stdout. No HTTP server needed.
// Guard: only attach listeners when run as main entry point — prevents
// event loop hang when imported by tests or other modules.

import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';

// why: realpathSync handles npm bin symlinks — argv[1] may differ from import.meta.url
// pattern proven at scrape.mjs:383-395
const _selfPath = fileURLToPath(import.meta.url);
if (
  process.argv[1] &&
  (process.argv[1] === _selfPath ||
    (() => {
      try {
        return realpathSync(process.argv[1]) === _selfPath;
      } catch {
        return false;
      }
    })())
) {
  // why: graceful shutdown — close browser pool before exit to prevent orphaned Chromium processes
  // why: defined first because readline and signal handlers reference it
  let _shuttingDown = false;
  const gracefulShutdown = async () => {
    if (_shuttingDown) return;
    _shuttingDown = true;
    try {
      const { closeBrowserPool } = await import('./browser-pool.mjs');
      await closeBrowserPool();
    } catch {
      /* ponytail: pool may not be initialized */
    }
    process.exit(0);
  };
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);

  // why: readline processes lines sequentially — eliminates the _buffer race condition
  // where concurrent data events could interleave handleRequest() calls
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('error', gracefulShutdown);

  (async () => {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.length > 1_000_000) {
        console.error('[mcp] line too large, discarding');
        continue;
      }

      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        // SEC: JSON-RPC 2.0 requires -32700 (Parse error) with id: null
        process.stdout.write(rpcError(null, -32700, 'Parse error') + '\n');
        continue;
      }

      // SEC-AUDIT (FUZZ-3/MCP-1): reject non-object messages — null, arrays, primitives
      // kill the server via unhandled TypeError in handleRequest's blind destructure
      if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
        process.stdout.write(rpcError(null, -32600, 'Invalid Request') + '\n');
        continue;
      }

      // SEC-AUDIT (FUZZ-3/MCP-1): wrap handler dispatch in try/catch —
      // any bug in a handler must never take the readline loop down
      try {
        const response = await handleRequest(msg);
        if (response !== null) {
          process.stdout.write(response + '\n');
        }
      } catch (err) {
        console.error('[mcp] request handler error:', redactUrlsInText(err?.message || err));
        process.stdout.write(rpcError(msg?.id ?? null, -32603, 'Internal error') + '\n');
      }
    }
    // readline closes when stdin ends — trigger graceful shutdown
    gracefulShutdown();
  })();

  // SEC-AUDIT: prevent EPIPE crash when MCP client disconnects (e.g. killed process)
  // Without this, stdout.write() throws uncaught EPIPE on the next tool response
  process.stdout.on('error', (err) => {
    if (err.code !== 'EPIPE') console.error('[mcp] stdout error:', redactUrlsInText(err.message));
  });

  process.on('unhandledRejection', (err) => {
    console.error('[mcp] unhandled rejection:', redactUrlsInText(err));
  });
  process.on('uncaughtException', (err) => {
    console.error('[mcp] uncaught exception:', redactUrlsInText(err));
    process.exit(1);
  });
}
