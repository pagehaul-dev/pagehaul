// SPDX-License-Identifier: MIT
// ─── Browser Content Extraction ────────────────────────────────────────────────
// extractFromContext, SSRF route, screenshot, cleanup

import { validateUrl, redactUrl, redactUrlsInText, validateHeader, validatePath } from './ssrf.mjs';
import { randomUA, DEFAULT_USER_AGENT, matchUAVersion } from './ua.mjs';
import { MAX_BODY_SIZE, COOKIE_RETRY_TIMEOUT_MS } from './constants.mjs';
import { detectSoftBlock } from './quality.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  MEMORY_LIMIT,
  BROWSER_TIMEOUT,
  BROWSER_CRASH,
  BROWSER_UNAVAILABLE,
  CONTENT_BLOCKED,
  ERROR_CODES,
} from './errors.mjs';
import { checkAndRecoverChallenge } from './challenge-recovery.mjs';

/**
 * Setup SSRF route interceptor on a Playwright browser context.
 * Uses context.route() so the interceptor covers ALL pages including popups
 * created via window.open() or target=_blank links.
 * Uses context.routeWebSocket() to block WebSocket connections at the context level.
 * @param {import('playwright-core').BrowserContext} context
 */
export async function setupSsrfRoute(context) {
  const { isTrackerDomain } = await import('./ad-blocklist.mjs');

  await context.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) {
      return route.abort('blockedbyclient');
    }
    try {
      const hostname = new URL(reqUrl).hostname;
      if (await isTrackerDomain(hostname)) {
        return route.abort('blockedbyclient');
      }
      // why in the try: validateUrl rethrows DNS_LOOKUP_FAILED (ssrf.mjs:301) rather
      // than returning false. Awaited outside a try, that rejection escaped this route
      // handler uncaught — an unhandled rejection inside a Playwright route callback,
      // and neither abort nor continue ran, so the request was left hanging.
      if (!(await validateUrl(reqUrl))) {
        return route.abort('blockedbyclient');
      }
    } catch {
      // fail-closed: a malformed URL, a tracker hit, OR a DNS failure all abort
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  // Block WebSocket connections at context level (not per-page) — covers all pages
  // including popups. context.routeWebSocket() available in Playwright 1.30+.
  // why: routeWebSocket may not be available in all Playwright/Patchright versions — guard defensively
  // routeWebSocket returns a Promise; await to catch rejections (e.g., "this.doExposeBinding is not a function")
  if (typeof context.routeWebSocket === 'function') {
    try {
      await context.routeWebSocket('**', (ws) => ws.abort('blockedbyclient'));
    } catch {
      // routeWebSocket not supported in this version — continue without WebSocket blocking
    }
  }
}

/**
 * Capture a full-page screenshot to disk.
 * @param {import('playwright-core').Page} page
 * @param {string} url - Page URL for filename
 * @param {string|boolean} screenshot - Directory path or true for cwd
 * @returns {Promise<{content: string, finalUrl: string}|null>}
 */
export async function captureScreenshot(page, url, screenshot) {
  const dir = typeof screenshot === 'string' ? screenshot : '.';
  let real;
  try {
    real = validatePath(dir);
  } catch {
    console.error('[screenshot] blocked — path is outside allowed directories');
    return { content: await page.content(), finalUrl: page.url() };
  }
  try {
    const domain = new URL(url).hostname.replace(/^www\./, '');
    const filePath = `${real}/${domain}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    await page.screenshot({ path: filePath, fullPage: true });
    console.error(`[screenshot] saved ${filePath}`);
  } catch (e) {
    console.error(`[screenshot] failed: ${redactUrlsInText(e.message)}`);
  }
  return null;
}

/**
 * Cleanup Service Workers in a persistent browser context.
 * @param {import('playwright-core').Page} page
 * @param {boolean} session - Whether this is a session-mode context
 */
export async function cleanupServiceWorkers(page, session) {
  if (!session) return;
  let swTimer;
  try {
    await Promise.race([
      page.evaluate(async () => {
        if (!navigator.serviceWorker) return 0;
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) await reg.unregister();
        return regs.length;
      }),
      new Promise((_, rej) => {
        swTimer = setTimeout(() => rej(new Error('SW cleanup timeout')), 3000);
      }),
    ]);
  } catch {
    /* non-fatal — page.close() tears down context regardless */
  } finally {
    if (swTimer) clearTimeout(swTimer);
  }
}

/**
 * Extract content from a URL using a borrowed browser context.
 * @param {BrowserContext} context - Incognito browser context
 * @param {string} url - URL to fetch
 * @param {Object} [opts] - Options
 * @returns {Promise<{content: string, finalUrl: string}>}
 */
/**
 * Build the page-level resource blocker (fast path for blocked resource types).
 *
 * why this is exported: the handler was an inline anonymous arrow, so no test
 * could reach it without re-typing a copy of the body — a pin on a copy is the
 * "green that does not check" this campaign exists to kill. Exporting the
 * factory is what lets a pin drive the REAL handler with a fake route object
 * and no browser.
 *
 * Note: the fast path aborts image/media/font/stylesheet but not script. With
 * the chain fallthrough in place, scripts from internal hosts now reach the
 * SSRF handler as intended — script was the exploitable resource type.
 *
 * @param {string[]} _blockPatterns - Accepted for call-site symmetry with the
 *   per-pattern routes registered just below; the fast path keys off
 *   resourceType only, so it does not read this.
 * @returns {(route: import('playwright-core').Route) => Promise<void>}
 */
export function makeResourceBlocker(_blockPatterns) {
  return (route) => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'media' || type === 'font' || type === 'stylesheet') {
      return route.abort();
    }
    // why: continue() sends the request straight to the network and never
    // invokes the next matching handler — including the context-level SSRF
    // interceptor registered by setupSsrfRoute. fallback() defers to it.
    // Page routes outrank context routes regardless of registration order
    // (patchright types.d.ts:4054-4056), so reordering the two calls does NOT
    // fix this; only falling through the chain does.
    return route.fallback();
  };
}

export async function extractFromContext(context, url, opts = {}) {
  const {
    timeout = 25000,
    blockPatterns = [],
    customHeaders = {},
    screenshot,
    rotateUA,
    session,
    captureXhr,
    signal,
    tier,
  } = opts;
  // null-coalesce, NOT destructure default — config.mjs defaults waitUntil to null
  const waitUntil = opts.waitUntil ?? 'domcontentloaded';

  const page = await context.newPage();
  if (signal) {
    const _onAbort = () => {
      page.close().catch(() => {});
    };
    // A signal that is already aborted will never fire 'abort' again, so close the
    // page and fail fast instead of leaving the scrape hanging on a listener that
    // can never fire.
    if (signal.aborted) {
      _onAbort();
      throw new PagehaulError(ERROR_CODES.ABORTED, 'scrape aborted before navigation started');
    }
    signal.addEventListener('abort', _onAbort, { once: true });
    page.on('close', () => signal.removeEventListener('abort', _onAbort));
  }
  try {
    await page.setViewportSize(DEFAULT_VIEWPORT);

    // tri-state: undefined = rotate (browser tiers keep a real browser UA — a TLS/UA
    // mismatch is itself a detection signal), false = fixed browser UA.
    const ua = rotateUA === false ? matchUAVersion(DEFAULT_USER_AGENT) : matchUAVersion(randomUA());
    // SEC: CRLF injection — validate every custom header before forwarding to Chromium.
    for (const [name, value] of Object.entries(customHeaders ?? {})) {
      validateHeader(name, String(value));
    }
    const headers = { 'User-Agent': ua, ...customHeaders };
    await page.setExtraHTTPHeaders(headers);

    // ResourceType fast path before glob patterns
    if (blockPatterns.length > 0) {
      await page.route('**/*', makeResourceBlocker(blockPatterns));
    }
    for (const pattern of blockPatterns) {
      await page.route(pattern, (r) => r.abort());
    }

    await setupSsrfRoute(context);

    let xhrCapture = null;
    if (captureXhr) {
      const { createXhrCapture } = await import('./xhr-capture.mjs');
      xhrCapture = createXhrCapture();
      xhrCapture.attach(page);
    }

    try {
      if (!(await validateUrl(url))) {
        throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: ${redactUrl(url)}`);
      }
      await page.goto(url, { waitUntil, timeout });
    } catch (err) {
      // If the error is a timeout/abort, don't recover partial content — re-throw
      // so the tier escalation logic can handle it properly.
      const isTimeout =
        err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timeout/i.test(err?.message);
      if (isTimeout) {
        throw err;
      }
      // For other errors (e.g., network errors), attempt to recover partial content
      let contentTimer;
      const content = await Promise.race([
        page.content(),
        new Promise((_, reject) => {
          contentTimer = setTimeout(() => reject(new Error('page.content() timeout')), 8000);
        }),
      ])
        .catch(() => null)
        .finally(() => clearTimeout(contentTimer));
      if (content && content.length > 100) {
        if (content.length > MAX_BODY_SIZE) {
          throw new PagehaulError(
            MEMORY_LIMIT,
            `recovered content exceeds ${MAX_BODY_SIZE / 1024 / 1024}MB limit`,
          );
        }
        const failedUrl = page.url();
        if (failedUrl && failedUrl !== url && !(await validateUrl(failedUrl))) {
          let hostname = '(unknown)';
          try {
            hostname = new URL(failedUrl).hostname || '(empty)';
          } catch {
            /* intentionally empty */
          }
          throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: redirected to ${hostname}`, {
            cause: err,
          });
        }
        return { content, finalUrl: failedUrl };
      }
      throw err;
    }

    // SSRF: validate final URL after browser navigation
    const resolvedUrl = page.url();
    if (resolvedUrl !== url && !(await validateUrl(resolvedUrl))) {
      let hostname = '(unknown)';
      try {
        hostname = new URL(resolvedUrl).hostname || '(empty)';
      } catch {
        /* intentionally empty */
      }
      throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: redirected to ${hostname}`);
    }

    // XHR settle
    if (xhrCapture) {
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    }

    const html = await page.content();

    if (html.length > MAX_BODY_SIZE)
      throw new PagehaulError(
        MEMORY_LIMIT,
        `DOM exceeds 50MB limit (${(html.length / 1024 / 1024).toFixed(1)}MB)`,
      );

    // Declared before any branch that may reassign it. The challenge-recovery
    // block assigns `finalHtml`, so a `let` declared below it lands in the TDZ
    // and throws ReferenceError — swallowed by the non-fatal catch below,
    // silently dropping every recovery. Pinned by
    // tests/challenge-recovery-order.test.mjs (static-order case).
    let finalHtml = html;

    // Challenge auto-recovery (browser tiers only)
    // Attempt to recover from CAPTCHA, Cloudflare, cookie gates, etc.
    if (tier && (tier === 'balanced' || tier === 'heavy')) {
      try {
        const recovery = await checkAndRecoverChallenge({
          html,
          tier,
          url,
          page,
          options: { log: console.error },
        });
        if (recovery.recovered && recovery.html) {
          // Use recovered content
          finalHtml = recovery.html;
        } else if (recovery.shouldEscalate) {
          // Signal that this tier should escalate. Name the DETECTED challenge
          // in the message, not recovery.reason — that is the recovery
          // strategy's control-flow prose ("escalate to next tier"), which
          // tells an operator nothing about what blocked the page.
          const what = recovery.challengeType
            ? `${recovery.challengeType}${recovery.challengeSubtype ? ` (${recovery.challengeSubtype})` : ''}`
            : 'challenge';
          throw new PagehaulError(
            CONTENT_BLOCKED,
            `${what} detected on ${tier} tier — recovery failed, refusing instead of returning the challenge page as content`,
            {
              suggestion:
                'the site is challenging this client — retry later, use a proxy, lower the tier, or solve the challenge manually',
            },
          );
        }
      } catch (err) {
        if (err?.code === CONTENT_BLOCKED) throw err;
        // Non-fatal: recovery check failed, continue with original content
        console.error(`[recovery] check failed: ${redactUrlsInText(err.message)}`);
      }
    }

    if (screenshot) {
      const r = await captureScreenshot(page, url, screenshot);
      if (r) return r;
    }

    // F16: bounded cookie-gate retry (fallback if recovery didn't handle it).
    // Checks `finalHtml`, not `html` — if recovery already replaced the content,
    // the soft-block detector should judge the recovered page, not the challenge.
    if (detectSoftBlock(finalHtml).detected) {
      await page
        .waitForLoadState('networkidle', { timeout: COOKIE_RETRY_TIMEOUT_MS })
        .catch(() => {});
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
        finalHtml = await page.content();
      } catch {
        /* best-effort */
      }
    }

    // Bound recovered content (challenge recovery or cookie-gate retry may have
    // replaced `finalHtml` with attacker-controlled body — fail closed on MEMORY_LIMIT).
    if (finalHtml.length > MAX_BODY_SIZE) {
      throw new PagehaulError(
        MEMORY_LIMIT,
        `recovered content exceeds ${MAX_BODY_SIZE / 1024 / 1024}MB limit`,
      );
    }

    let resultFinalUrl = resolvedUrl;
    if (finalHtml !== html) {
      try {
        resultFinalUrl = page.url();
      } catch {
        /* page may be closed */
      }
      // Re-validate the recovered page's final URL — a cookie-gate redirect must not
      // send the scrape back to an internal host (SSRF_BLOCKED, fail closed).
      if (resultFinalUrl !== resolvedUrl && !(await validateUrl(resultFinalUrl))) {
        let hostname = '(unknown)';
        try {
          hostname = new URL(resultFinalUrl).hostname || '(empty)';
        } catch {
          /* intentionally empty */
        }
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: recovered page redirected to ${hostname}`,
        );
      }
    }
    const result = { content: finalHtml, finalUrl: resultFinalUrl };
    if (xhrCapture) result.xhrResults = xhrCapture.getResults();
    return result;
  } finally {
    await cleanupServiceWorkers(page, session);
    await page.close().catch(() => {});
  }
}

// Import here to avoid circular dependency with browser-launch
import { DEFAULT_VIEWPORT } from './browser-launch.mjs';

/**
 * Normalize browser errors into PagehaulError codes.
 * @param {Error} err
 * @returns {Error}
 */
export function wrapBrowserError(err) {
  const msg = err?.message || '';
  if (/timeout|Navigation timeout|ERR_TIMED_OUT/i.test(msg)) {
    return new PagehaulError(BROWSER_TIMEOUT, redactUrlsInText(err.message), { cause: err });
  }
  if (
    /crashed|has been closed|Target (?:page|context)|target closed|Session closed|out of memory/i.test(
      msg,
    )
  ) {
    return new PagehaulError(BROWSER_CRASH, redactUrlsInText(err.message), { cause: err });
  }
  if (/launch|install|executable|not found|Failed to launch/i.test(msg)) {
    return new PagehaulError(BROWSER_UNAVAILABLE, redactUrlsInText(err.message), { cause: err });
  }
  // catch: TypeError from null browser.path or similar missing-browser failures
  if (/null|no browser|not installed/i.test(msg)) {
    return new PagehaulError(
      BROWSER_UNAVAILABLE,
      'No browser installed — browser tiers unavailable',
      {
        cause: err,
      },
    );
  }
  const redacted = redactUrlsInText(msg);
  if (redacted !== msg) {
    const re = new Error(redacted, { cause: err });
    if (err?.name) re.name = err.name;
    if (err?.code !== undefined) re.code = err.code;
    return re;
  }
  return err;
}
