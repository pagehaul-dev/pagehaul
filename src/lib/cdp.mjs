// SPDX-License-Identifier: MIT
// why: CDP connection to existing browser — separate lifecycle, no warm-pool participation
// Security: localhost-only endpoints, SSRF route applied to all contexts

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

import { PagehaulError, SSRF_BLOCKED } from './errors.mjs';
import { redactUrl } from './ssrf.mjs';
import { createLogger } from './logger.mjs';

const _cdpLog = createLogger({ module: 'cdp' });

/**
 * Connect to an existing browser via Chrome DevTools Protocol.
 * Returns a managed handle with SSRF route applied to all contexts.
 * Excluded from warm pool — externally-owned browsers cannot be killed by circuit breaker.
 *
 * @param {string} endpoint - ws:// URL (localhost only)
 * @param {object} [opts]
 * @param {boolean} [opts.canvasNoise] - Inject stealth scripts on new contexts
 * @returns {Promise<{browser, contexts: Function, isConnected: Function, close: Function}>}
 */
export async function connectCdp(endpoint, _opts = {}) {
  // SEC-AUDIT (BROWSER-20): parse URL properly — rejects userinfo (ws://localhost:9222@evil.com:9223)
  // which bypasses the prior startsWith prefix check
  if (!endpoint.startsWith('ws://localhost:') && !endpoint.startsWith('ws://127.0.0.1:')) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `CDP endpoint must be a ws://localhost URL (got: ${redactUrl(endpoint)})`,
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

  const { chromium } = require('patchright-core');
  let browser;
  try {
    browser = await chromium.connectOverCDP(endpoint);
  } catch (err) {
    throw new PagehaulError(
      'CDP_ENDPOINT',
      `Failed to connect to CDP endpoint: ${redactUrl(endpoint)} — ${err.message}`,
    );
  }

  _cdpLog.info(`connected to CDP endpoint: ${redactUrl(endpoint)}`);

  // SEC: apply SSRF route to all existing contexts
  try {
    const { default: browserModule } = await import('./browser.mjs');
    const contexts = browser.contexts();
    for (const ctx of contexts) {
      await browserModule._setupSsrfRoute(ctx);
    }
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
