// SPDX-License-Identifier: MIT
// why: CDP connection to existing browser — separate lifecycle, no warm-pool participation
// Security: localhost-only endpoints (ws/wss), SSRF route on every context (existing +
// future via browser.on('context')), circuit breaker tracks connect attempts

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

import { PagehaulError, SSRF_BLOCKED } from './errors.mjs';
import { redactUrl, redactUrlsInText } from './ssrf.mjs';
import { createLogger } from './logger.mjs';

const _cdpLog = createLogger({ module: 'cdp' });

/**
 * Connect to an existing browser via Chrome DevTools Protocol.
 * Returns a managed handle with SSRF route applied to all contexts — including
 * future contexts (browser.on('context')). Excluded from warm pool —
 * externally-owned browsers cannot be killed by the circuit breaker (documented bypass).
 *
 * @param {string} endpoint - ws:// or wss:// URL (localhost only)
 * @param {object} [opts]
 * @param {string} [opts.caFile] - Not applicable at runtime: patchright's
 *   connectOverCDP accepts no CA option and Node's TLS root store is boot-time-only.
 *   Throws a guided error pointing at NODE_EXTRA_CA_CERTS (set before launch).
 * @returns {Promise<{browser, contexts: Function, isConnected: Function, close: Function}>}
 */
export async function connectCdp(endpoint, _opts = {}) {
  // SEC-AUDIT (BROWSER-20): parse URL properly — rejects userinfo (ws://localhost:9222@evil.com:9223)
  // which bypasses the prefix check. wss:// allowed for TLS-terminated CDP endpoints.
  if (!/^(ws|wss):\/\/(localhost|127\.0\.0\.1):/.test(endpoint)) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `CDP endpoint must be a ws:// or wss:// localhost URL (got: ${redactUrl(endpoint)})`,
    );
  }
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `CDP endpoint must be a valid URL (got: ${redactUrl(endpoint)})`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `CDP endpoint must not contain userinfo (got: ${redactUrl(endpoint)})`,
    );
  }

  // --cdp-ca-file: patchright's connectOverCDP accepts no CA option and Node's TLS root
  // store is boot-time-only (verified: setting NODE_EXTRA_CA_CERTS at runtime does not
  // extend tls.rootCertificates). Never silently ignore the flag — guided error.
  if (_opts.caFile) {
    throw new PagehaulError(
      'CDP_ENDPOINT',
      '--cdp-ca-file cannot be applied at runtime — set NODE_EXTRA_CA_CERTS=<ca-file> before launching pagehaul instead',
    );
  }

  // SEC: circuit breaker tracks CDP connect attempts — a dead endpoint is not hammered
  // (3 consecutive failures → OPEN, 60s cooldown, single HALF_OPEN probe). Per-engine
  // Map: a failing CDP endpoint doesn't block local Chromium launches.
  const { _checkCircuitBreaker, _recordBrowserFailure, _recordBrowserSuccess, _setupSsrfRoute } =
    await import('./browser.mjs');
  if (!_checkCircuitBreaker('cdp')) {
    throw new PagehaulError(
      'CDP_ENDPOINT',
      'CDP connect skipped: circuit breaker OPEN after repeated failures — retry in ~60s',
    );
  }

  const { chromium } = require('patchright-core');
  let browser;
  try {
    browser = await chromium.connectOverCDP(endpoint);
  } catch (err) {
    _recordBrowserFailure('cdp');
    throw new PagehaulError(
      'CDP_ENDPOINT',
      `Failed to connect to CDP endpoint: ${redactUrl(endpoint)} — ${redactUrlsInText(err.message)}`,
    );
  }
  _recordBrowserSuccess('cdp');

  _cdpLog.info(`connected to CDP endpoint: ${redactUrl(endpoint)}`);

  // SEC: apply SSRF route to all existing contexts AND every future context.
  // The explicit loop covers contexts attached at connect (their 'context' events
  // already fired during connectOverCDP init); browser.on('context') covers
  // contexts created afterwards (e.g. runScrape's fallback newContext()).
  try {
    const contexts = browser.contexts();
    for (const ctx of contexts) {
      await _setupSsrfRoute(ctx);
    }
    browser.on('context', (newCtx) => {
      _setupSsrfRoute(newCtx).catch((routeErr) => {
        // ponytail: externally-owned browser — never close() it from here; log and continue
        _cdpLog.error(
          `SSRF route setup failed on new CDP context: ${redactUrlsInText(routeErr.message)}`,
        );
        // Fail closed: close the unprotected context if we can; never close the
        // externally-owned browser itself (CDP browsers are not PageHaul-owned).
        newCtx.close().catch(() => {
          /* context may not be closable from CDP — route already failed */
        });
      });
    });
  } catch (routeErr) {
    // cleanup orphaned CDP connection before rethrowing
    try {
      await browser.close();
    } catch {
      /* best-effort */
    }
    throw routeErr;
  }

  return {
    browser,
    contexts: () => browser.contexts(),
    isConnected: () => browser.isConnected(),
    close: () => browser.close(),
  };
}
