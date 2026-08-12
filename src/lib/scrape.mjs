// SPDX-License-Identifier: MIT
// ─── SCRAPE ORCHESTRATION ──────────────────────────────────────────────────
// Shared scrapeUrl used by HTTP handler, MCP server, and programmatic API.
// why: extracted from serve.mjs (P1-07) — lib modules must not import from server entry points.

import { validateUrl, redactUrl } from './ssrf.mjs';
import { getEnvProxy } from './proxy.mjs';
import { TIER_FETCH, autoEscalate, getRetryCount, VALID_FORMATS } from './engine.mjs';
import { withRetry } from './retry.mjs';
import { formatOutput } from './format.mjs';
import { detectWaf } from './waf.mjs';
import { PagehaulError, SSRF_BLOCKED, INVALID_TIER, FORMAT_INVALID } from './errors.mjs';

async function scrapeUrl(url, tier, format, { selector, proxy } = {}) {
  // why: SSRF validation at the orchestration layer — both HTTP handler and MCP server
  // route through scrapeUrl, so one check covers all entry points.
  if (!(await validateUrl(url)))
    throw new PagehaulError(SSRF_BLOCKED, `URL blocked by SSRF protection — ${redactUrl(url)}`);
  // SEC-AUDIT: validate format BEFORE fetch — fail-fast prevents wasting
  // a full fetch+browser launch on invalid format from MCP/programmatic path.
  const validFormat = format || 'markdown';
  if (!VALID_FORMATS.includes(validFormat))
    throw new PagehaulError(
      FORMAT_INVALID,
      `Invalid format '${validFormat}' — use: ${VALID_FORMATS.join(', ')}`,
    );
  const proxyUrl = proxy || getEnvProxy(new URL(url).hostname);
  let html;
  if (tier === 'auto') {
    html = await autoEscalate(url, { proxy: proxyUrl });
  } else {
    const fetchFn = TIER_FETCH[tier];
    if (!fetchFn) throw new PagehaulError(INVALID_TIER, `Unknown tier: ${tier}`);
    const retries = getRetryCount(tier);
    html = await withRetry(() => fetchFn(url, { proxy: proxyUrl }), tier, retries);
  }
  // WAF detection: body-only (fetch functions return HTML, not headers)
  const waf = detectWaf(html);
  return { content: await formatOutput(html, url, validFormat, { selector }), tier, waf };
}

export { scrapeUrl };
