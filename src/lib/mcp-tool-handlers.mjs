// SPDX-License-Identifier: MIT
// MCP tool handlers: TOOL_HANDLERS object (6 handlers: scrape, crawl, extract,
// map, watch, bulk_scrape) plus _ssrfGuard. Imports the TOOLS array and JSON-RPC
// helpers (_frameContent, _truncateJsonFields, _structuralTruncateJson,
// safeId, rpcResult, rpcError) from mcp-tool-defs.mjs. Re-exported intact via
// mcp-tools.mjs so no consumer surface changes.
import { scrapeUrl } from './scrape.mjs';
import {
  validateUrl,
  redactUrl,
  redactUrlsInText,
  stripBidiChars,
  stripBidiFromResult,
} from './ssrf.mjs';
import { sanitizeForLog } from './logger.mjs';
import { PagehaulError } from './errors.mjs';
import { scrapeSemaphore } from './serve-helpers.mjs';
import {
  _frameContent,
  _sliceByUtf8Bytes,
  _structuralTruncateJson,
  _truncateJsonFields,
  _truncateJsonlLines,
  rpcResult,
  config,
} from './mcp-tool-defs.mjs';

// GATE: cap concurrent scrapeUrl calls so concurrent clients can't
// launch unbounded Chromium instances → OOM within the 2.7GB budget.
// scrapeSemaphore (serve-helpers.mjs) is ONE shared instance (cap 2) used by
// both the HTTP scrape/extract endpoints and this MCP scrape tool — 2+2 cannot
// become 4 concurrent browser scrapes.
const MCP_TENANT_ID = process.env.PAGEHAUL_TENANT_ID || 'mcp';

// ─── Guard: per-request error responses ───────────────────────────────────────

// SEC-051: sanitized error responses — log full error server-side, return only
// action + redacted URL to client. err.message may embed the full request URL
// (query string + userinfo) and attacker-controlled ANSI/OSC sequences in HTTP
// reason-phrases — redact first, strip escapes second; the two concerns are
// orthogonal, not competing.
const _redact = (url) => {
  try {
    return redactUrl(url);
  } catch {
    return 'unknown';
  }
};

const _mcpError = (action, redacted, err) => {
  // SEC-AUDIT (CLI-4/MCP-5): sanitize err.message — attacker-controlled HTTP
  // status reason-phrase can embed ANSI/OSC sequences that bypass the logger.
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

// ─── Tool handlers ───────────────────────────────────────────────────────────

export const TOOL_HANDLERS = {
  scrape: async (args, id) => {
    try {
      const blocked = await _ssrfGuard(args.url, id);
      if (blocked) return blocked;
      const format = args.format || config.format || 'markdown';
      // Compliance check: default on, opt-out via no-check-robots
      const checkRobots = !args['no-check-robots'];
      const release = await scrapeSemaphore.acquire(args.signal);
      try {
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
            tlsProfile: args.tlsProfile,
            signal: args.signal, // propagate abort signal for timeout cancellation
            checkRobots,
          },
        );
        // `truncated` from scrapeUrl is the per-fetch cut signal; `isTruncated` is
        // mutable because the output-size gate below may set it too.
        let isTruncated = Boolean(truncated);
        let output = content;
        if (format === 'json') {
          output = _truncateJsonFields(output);
        }
        // why: truncate BEFORE framing — slicing after _frameContent orphans the END delimiter
        // Compare in UTF-8 bytes (Buffer.byteLength), not UTF-16 .length, so a multi-byte
        // character can't push the real byte size over budget invisibly.
        const MAX_OUTPUT_BYTES = 500 * 1024;
        if (Buffer.byteLength(output, 'utf8') > MAX_OUTPUT_BYTES) {
          isTruncated = true;
          if (format === 'json') {
            output = _structuralTruncateJson(output, MAX_OUTPUT_BYTES);
          } else if (format === 'jsonl') {
            // jsonl is one JSON object per line, each independently parseable: keep
            // whole lines within the byte budget, never split a line mid-object.
            output = _truncateJsonlLines(output, MAX_OUTPUT_BYTES);
          } else {
            output =
              _sliceByUtf8Bytes(output, MAX_OUTPUT_BYTES) +
              '\n\n[TRUNCATED: output exceeded 500KB]';
          }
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
            ...(isTruncated ? { truncated: true } : {}),
          },
        });
      } catch (err) {
        return rpcResult(id, _mcpError('scrape', _redact(args.url), err));
      } finally {
        release();
      }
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
        // SEC: strip bidi override chars from discovered links AND the result url — shared via item 4.
        stripBidiFromResult(stripped);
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

      // SEC: strip bidi override chars from extract field values — shared via item 4.
      stripBidiFromResult(result);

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
