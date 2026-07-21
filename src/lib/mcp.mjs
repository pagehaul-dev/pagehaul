#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul MCP server — Model Context Protocol tools over stdio.
 *
 * Exposes 4 tools (scrape, crawl, extract, map) for LLM agents (Claude, GPT, etc.)
 * via JSON-RPC 2.0 over stdin/stdout (MCP stdio transport).
 *
 * Usage:
 *   node lib/mcp.mjs
 *   npm run mcp
 *
 * MCP config (add to your MCP client config):
 *   { "command": "node", "args": ["src/lib/mcp.mjs"] }
 */

import { scrapeUrl } from './scrape.mjs';
import { VERSION } from './version.mjs';
import { validateUrl, redactUrl } from './ssrf.mjs';
import { PagehaulError } from './errors.mjs';

// why: lazy imports in each handler — crawl, fetch, extract, robots modules
// are imported dynamically when first called, not at module load time. This avoids
// test runner hangs caused by static imports of heavy dependencies (cheerio, etc.).
// ssrf.mjs (validateUrl, redactUrl) is imported statically — it has no heavy deps.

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
          enum: ['markdown', 'html', 'json'],
          description:
            'Output format. "markdown" (default) returns clean Markdown. "html" returns sanitized HTML. "json" returns structured data with title, text, links, and metadata.',
        },
        selector: {
          type: 'string',
          description:
            'CSS selector to scope extraction to a specific element (e.g., "article", ".main-content").',
        },
      },
      required: ['url'],
    },
    outputSchema: {
      type: 'object',
      properties: { content: { type: 'string' }, tier: { type: 'string' } },
    },
  },
  {
    name: 'crawl',
    title: 'BFS Crawl',
    description:
      'BFS crawl starting from a seed URL, returns pages with raw HTML, depth, and discovered links.',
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
        checkRobots: {
          type: 'boolean',
          default: false,
          description: 'Respect robots.txt directives',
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
      },
      required: ['url'],
    },
    outputSchema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          html: { type: 'string' },
          depth: { type: 'number' },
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
      },
      required: ['url', 'spec'],
    },
    outputSchema: {
      type: 'object',
      properties: { fields: { type: 'object' }, meta: { type: 'object' } },
    },
  },
  {
    name: 'map',
    title: 'Sitemap URLs',
    description: 'Get sitemap URLs for a domain. URLs are validated against SSRF protection.',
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
];

// ─── JSON-RPC 2.0 helpers ─────────────────────────────────────────────────────

function rpcResult(id, result) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function rpcError(id, code, message) {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

// ─── Request handler ──────────────────────────────────────────────────────────

async function handleRequest(msg) {
  const { method, params, id } = msg;

  // why: MCP initialize handshake — required before any tool calls
  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'pagehaul', version: VERSION },
    });
  }

  // why: notification — no response needed (no id)
  if (method === 'notifications/initialized') return null;

  // why: tool discovery — client calls this to list available tools
  if (method === 'tools/list') {
    return rpcResult(id, { tools: TOOLS });
  }

  // why: tool execution — the core entry point
  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    const handler = TOOL_HANDLERS[name];
    if (!handler) {
      return rpcError(id, -32602, `Unknown tool`);
    }
    return _withTimeout(handler(args, id));
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

// ─── TIMEOUT WRAPPER ──────────────────────────────────────────────────────────
// why: MCP tool calls run in stdio transport — a stuck handler blocks ALL subsequent
// requests (readline is sequential). 120s matches the browser tier's default timeout.
const _withTimeout = (promise, ms = 120000) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Tool timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// ─── Tool handlers ───────────────────────────────────────────────────────────

// SEC-051: sanitized error responses — err.message may leak internal paths/details
// ponytail: log full error server-side, return only action + URL to client
const _mcpError = (action, redacted, err) => {
  console.error(`[mcp] ${action} failed (url: ${redacted}): ${err.message}`);
  const code = err instanceof PagehaulError ? err.code : undefined;
  const codePrefix = code ? `${code}: ` : '';
  const safeMsg = `${codePrefix}Error: ${action} failed — ${redacted}`;
  return { content: [{ type: 'text', text: safeMsg }], isError: true };
};

async function _ssrfGuard(url, id) {
  if (await validateUrl(url)) return null;
  return rpcResult(id, {
    content: [
      { type: 'text', text: `SSRF_BLOCKED: URL blocked by SSRF protection — ${redactUrl(url)}` },
    ],
    isError: true,
  });
}

const TOOL_HANDLERS = {
  scrape: async (args, id) => {
    try {
      const { content, tier, waf } = await scrapeUrl(
        args.url,
        args.tier || 'auto',
        args.format || 'markdown',
        { selector: args.selector },
      );
      return rpcResult(id, {
        content: [{ type: 'text', text: content }],
        // why: metadata helps the agent decide if it needs to retry with a different tier
        _meta: { tier, format: args.format || 'markdown', waf },
      });
    } catch (err) {
      let redacted = 'unknown';
      try {
        redacted = redactUrl(args.url);
      } catch {}
      return rpcResult(id, _mcpError('scrape', redacted, err));
    }
  },

  crawl: async (args, id) => {
    try {
      const { crawl } = await import('../lib/crawl.mjs');
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      // SEC-044: memory cap — cap at 50 results or 10MB cumulative JSON, whichever hit first
      const results = [];
      const CRAWL_MAX_RESULTS = 50;
      const CRAWL_MAX_BYTES = 10 * 1024 * 1024;
      let totalBytes = 0;
      // why: isNaN + negative guards — Number("-100") = -100 (truthy), bypasses || fallback
      let maxPages = Number(args.maxPages) || 50;
      if (isNaN(maxPages) || maxPages < 1) maxPages = 50;
      maxPages = Math.min(maxPages, 50);
      let maxDepth = Number(args.maxDepth) || 2;
      if (isNaN(maxDepth) || maxDepth < 0) maxDepth = 2;
      if (maxDepth > 10) maxDepth = 10;
      // why: isNaN guard — Number("-100") = -100 (truthy), bypasses || 1000 fallback.
      // Minimum 1000ms prevents SSRF amplification via rapid-fire requests.
      let delay = Number(args.delay) || 1000;
      if (isNaN(delay) || delay < 1000) delay = 1000;
      // SEC-052: prototype guard — reject inherited properties on tierHint
      let tierHint = null;
      if (args.tierHint && typeof args.tierHint === 'object') {
        const { TIER_ORDER } = await import('../lib/engine.mjs');
        for (const [domain, tier] of Object.entries(args.tierHint)) {
          if (!Object.hasOwn(args.tierHint, domain)) continue;
          if (!TIER_ORDER.includes(tier)) {
            return rpcResult(
              id,
              _mcpError(
                'crawl',
                args.url,
                new Error(
                  `Invalid tier "${tier}" for domain "${domain}" — valid: ${TIER_ORDER.join(', ')}`,
                ),
              ),
            );
          }
        }
        tierHint = args.tierHint;
      }
      let throttle = Number(args.throttle) || 0;
      if (isNaN(throttle) || throttle < 0) throttle = 0;
      let maxConcurrent = Number(args.maxConcurrent) || 3;
      if (isNaN(maxConcurrent) || maxConcurrent < 1) maxConcurrent = 3;
      maxConcurrent = Math.min(maxConcurrent, 10);
      for await (const page of crawl(args.url, {
        maxDepth,
        maxPages,
        delay,
        checkRobots: args.checkRobots ?? false,
        checkpoint: args.checkpoint ?? false,
        tierHint,
        throttle,
        maxConcurrent,
      })) {
        // SEC-044: strip html field from crawl results to reduce memory
        const stripped = { ...page };
        delete stripped.html;
        const json = JSON.stringify(stripped);
        totalBytes += json.length;
        if (results.length >= CRAWL_MAX_RESULTS || totalBytes > CRAWL_MAX_BYTES) break;
        results.push(stripped);
      }
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(results) }],
      });
    } catch (err) {
      let redacted = 'unknown';
      try {
        redacted = redactUrl(args.url);
      } catch {}
      return rpcResult(id, _mcpError('crawl', redacted, err));
    }
  },

  extract: async (args, id) => {
    if (!args.spec) {
      return rpcResult(id, {
        content: [
          {
            type: 'text',
            text: 'Error: spec parameter is required — use field=selector|attr format',
          },
        ],
        isError: true,
      });
    }
    try {
      const { fetchAndExtract } = await import('../lib/extract.mjs');
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      const result = await fetchAndExtract(args.url, args.spec);
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      });
    } catch (err) {
      let redacted = 'unknown';
      try {
        redacted = redactUrl(args.url);
      } catch {}
      return rpcResult(id, _mcpError('extract', redacted, err));
    }
  },

  map: async (args, id) => {
    try {
      const { fetchSitemap } = await import('../lib/robots.mjs');
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      const sitemapUrls = await fetchSitemap(args.url);
      // Security: every URL from the sitemap must be SSRF-validated before inclusion
      const validated = [];
      for (const u of sitemapUrls) {
        if (await validateUrl(u)) {
          validated.push(u);
        }
      }
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(validated) }],
      });
    } catch (err) {
      let redacted = 'unknown';
      try {
        redacted = redactUrl(args.url);
      } catch {}
      return rpcResult(id, _mcpError('map', redacted, err));
    }
  },
};

export { handleRequest, TOOLS, TOOL_HANDLERS, _withTimeout };

// ─── Stdio transport ──────────────────────────────────────────────────────────
// why: MCP stdio transport reads newline-delimited JSON-RPC from stdin,
// writes responses to stdout. No HTTP server needed.
// Guard: only attach listeners when run as main entry point — prevents
// event loop hang when imported by tests or other modules.

import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  // why: readline processes lines sequentially — eliminates the _buffer race condition
  // where concurrent data events could interleave handleRequest() calls
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('error', gracefulShutdown);

  (async () => {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        continue;
      }

      // why: notifications have no id — don't send a response
      const response = await handleRequest(msg);
      if (response !== null) {
        process.stdout.write(response + '\n');
      }
    }
    // readline closes when stdin ends — trigger graceful shutdown
    gracefulShutdown();
  })();

  process.on('unhandledRejection', (err) => {
    console.error('[mcp] unhandled rejection:', err);
  });
  process.on('uncaughtException', (err) => {
    console.error('[mcp] uncaught exception:', err);
    process.exit(1);
  });

  // why: graceful shutdown — close browser pool before exit to prevent orphaned Chromium processes
  let _shuttingDown = false;
  const gracefulShutdown = async () => {
    if (_shuttingDown) return;
    _shuttingDown = true;
    try {
      const { closeBrowserPool } = await import('../lib/browser-pool.mjs');
      await closeBrowserPool();
    } catch {
      /* ponytail: pool may not be initialized */
    }
    process.exit(0);
  };
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}
