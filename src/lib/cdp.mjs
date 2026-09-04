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
  // SEC: localhost-only — remote CDP endpoints are a security boundary (out of scope)
  if (!endpoint.startsWith('ws://localhost:') && !endpoint.startsWith('ws://127.0.0.1:')) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `CDP endpoint must be localhost (got: ${redactUrl(endpoint)})`,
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
  const { default: browserModule } = await import('./browser.mjs');
  const contexts = browser.contexts();
  for (const ctx of contexts) {
    await browserModule._setupSsrfRoute(ctx);
  }

  return {
    browser,
    contexts: () => browser.contexts(),
    isConnected: () => browser.isConnected(),
    close: () => browser.close(),
  };
}

export { connectCdp as _connectCdp };
