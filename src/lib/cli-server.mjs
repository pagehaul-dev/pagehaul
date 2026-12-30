// SPDX-License-Identifier: MIT
// ─── CLI SERVER / MAP / EXTRACT MODES ─────────────────────────────────────────
// Extracted from cli-handlers.mjs (Task 8 decomposition).
// Acyclic: imports only leaf modules (ssrf, cli-utils, errors, constants, extract);
// serve.mjs, robots.mjs, proxy.mjs are loaded lazily inside handlers.

import { formatCliError, log, sanitizeControlChars } from './cli-utils.mjs';
import {
  validateUrl,
  redactUrl,
  assertUrlSafe,
  stripBidiFromResult,
  stripBidiChars,
} from './ssrf.mjs';
import { fetchAndExtract } from './extract.mjs';
import { PagehaulError, SSRF_BLOCKED, MISSING_FIELD } from './errors.mjs';
import { normalizeTimeout } from './constants.mjs';

/**
 * Start the HTTP server mode.
 * @param {Object} merged - Merged config+CLI args
 */
async function runServer(merged) {
  const { startServer } = await import('../serve.mjs');
  const port = merged.port ?? process.env.PAGEHAUL_PORT ?? 7717;
  const host = merged.host ?? process.env.PAGEHAUL_HOST ?? '127.0.0.1';
  await startServer({ port, host });
}

/**
 * Report a sitemap failure and exit. F24: propagate coded errors (WAF_BLOCKED,
 * DNS_LOOKUP_FAILED) — blocked ≠ absent.
 *
 * why this is a function and not inline at both call sites: it was `console.error(err.fullMessage)`
 * twice, and fullMessage is deliberately NOT redacted (errors.mjs owns the code prefix for
 * programmatic consumers). Those two lines were the only CLI error sinks bypassing
 * formatCliError, so a FETCH_FAILED carrying a transport message — which embeds the full
 * request URL, query string and userinfo included — reached the terminal in the clear.
 * The two sites were identical, so they are one function.
 */
function _sitemapFail(err) {
  console.error(formatCliError(err));
  process.exit(1);
}

/**
 * Fetch and output URLs from a sitemap.
 * @param {Object} merged - Merged config+CLI args
 * @param {(chunk: string) => unknown} [write] - Sink for the URL lines.
 *   Defaults to process.stdout.write resolved at CALL time, so a caller that swaps
 *   the global still gets it — but BOUND, which is load-bearing. `process.stdout.write`
 *   extracted and invoked bare throws `Cannot read properties of undefined
 *   (reading '_writableState')` on Node 25: the receiver is gone. The old inline
 *   `process.stdout.write(...)` was a method call and never had that problem, so
 *   an unbound default would have been a fresh crash on every successful
 *   `pagehaul map`. Injectable because stdout is the only thing this function
 *   emits: a test that wants to observe it had no other option than replacing
 *   process.stdout.write process-wide, which corrupts node:test's own reporting —
 *   two of three sibling tests silently dropped out of the run's `tests`/`pass`
 *   tally, and a hard assert.fail() inside the affected describe reported as
 *   `fail 0`. Only the URL lines go through here; the console.error paths are
 *   untouched and remain observable another way.
 */
async function runSitemap(merged, write = process.stdout.write.bind(process.stdout)) {
  const { fetchSitemap, discoverSitemapUrl } = await import('./robots.mjs');
  const sitemapUrl = typeof merged.sitemap === 'string' ? merged.sitemap : merged.url;
  // Security: validate sitemap URL before fetching — prevents SSRF via --sitemap
  if (!(await validateUrl(sitemapUrl))) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `Sitemap URL blocked by SSRF protection — ${redactUrl(sitemapUrl)}`,
    );
  }
  // why V4+V5: resolve the same proxy chain as runScrape — --proxy / env proxy
  // must apply to sitemap+robots fetches too, or they leak the real IP.
  const { getEnvProxy } = await import('./proxy.mjs');
  const envProxy = /^[a-z][a-z0-9+.-]*:\/\//i.test(sitemapUrl ?? '')
    ? getEnvProxy(new URL(sitemapUrl).hostname)
    : null;
  const opts = {
    proxy: merged.proxy || envProxy || undefined,
    // why: --timeout is advertised for map; drop to undefined so fetchSitemap's 10s default survives
    timeout: merged.timeout ? normalizeTimeout(merged.timeout) : undefined,
  };
  let urls;
  try {
    urls = await fetchSitemap(sitemapUrl, opts);
  } catch (err) {
    _sitemapFail(err);
  }
  // F8: if no URLs found, discover sitemap via robots.txt Sitemap: + /sitemap.xml probe
  if (urls.length === 0) {
    const discovered = await discoverSitemapUrl(sitemapUrl, opts);
    if (discovered && discovered !== sitemapUrl) {
      // SEC: explicitly validate the discovered sitemap URL before fetching —
      // robots.txt at sitemapUrl is attacker-controlled and could point to an
      // internal host (SSRF). fetchSitemap validates too, but silently (returns
      // []); make the block explicit with SSRF_BLOCKED.
      if (!(await validateUrl(discovered))) {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `Discovered sitemap URL blocked by SSRF protection — ${redactUrl(discovered)}`,
        );
      }
      try {
        urls = await fetchSitemap(discovered, opts);
      } catch (err) {
        _sitemapFail(err);
      }
    }
  }
  if (urls.length === 0) {
    console.error(`[sitemap] no URLs found in ${redactUrl(sitemapUrl)}`);
    process.exit(1);
  }
  // SEC: sanitize URLs before stdout — attacker-hosted sitemap.xml could include ANSI escape
  // codes or control characters in <loc> elements, causing terminal escape injection.
  for (const u of urls)
    write(
      stripBidiChars(
        u
          /* eslint-disable no-control-regex -- comprehensive ANSI strip */
          .replace(
            /\x1B(?:[\x40-\x5a\x5c-\x5f]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[P\\^_].*?(?:\x1b\\|\x07))/g,
            '',
          )
          /* eslint-enable no-control-regex */
          .replace(/[\x00-\x1f\x7f-\x9f]/g, '') + // eslint-disable-line no-control-regex
          '\n',
      ),
    );
}

/**
 * Run structured extraction mode — fetches HTML via HTTP tiers, runs extractStructured(), outputs JSON.
 * @param {Object} merged - Merged config+CLI args
 */
async function runExtract(merged, write = process.stdout.write.bind(process.stdout)) {
  if (!merged.url) throw new PagehaulError(MISSING_FIELD, 'URL is required for extraction');
  await assertUrlSafe(merged.url);

  // Explicit error for removed LLM extraction feature
  if (merged['llm-extract'] || merged['llm-fallback'] || merged['llm-model']) {
    throw new PagehaulError(
      'LLM_REMOVED',
      'LLM extraction removed. Use CSS selectors with --extract or --preset.',
    );
  }

  log(`[extract] fetching ${redactUrl(merged.url)}`);
  const startTime = Date.now();
  const spec = merged.preset || merged.extract;
  // Resolve the env proxy for this URL's host (HTTP_PROXY → HTTPS_PROXY → ALL_PROXY,
  // honoring NO_PROXY) and forward it down to both fetchLight and fetchUltraLight so
  // --extract honors the same proxy as every other entry point.
  const { getEnvProxy } = await import('./proxy.mjs');
  const proxy = getEnvProxy(new URL(merged.url).hostname);
  const result = await fetchAndExtract(merged.url, spec, {
    timeout: normalizeTimeout(merged.timeout),
    proxy,
  });
  log(`[extract] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
  // SEC: strip bidi override chars AND neutralize ANSI/C1 control chars from
  // extract field values before stdout JSON (item 1) — shared via item 4.
  stripBidiFromResult(result);
  if (result && typeof result === 'object' && result.fields) {
    for (const [key, value] of Object.entries(result.fields)) {
      if (typeof value === 'string') {
        result.fields[key] = sanitizeControlChars(value);
      }
    }
  }
  const json = JSON.stringify(result, null, 2);
  write(`${json}\n`);
}

export { runServer, runSitemap, runExtract };
