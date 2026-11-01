// SPDX-License-Identifier: MIT
// ─── Browser Content Extraction ────────────────────────────────────────────────
// extractFromContext, SSRF route, screenshot, stealth, cleanup

import { validateUrl, redactUrl, redactUrlsInText, validatePath } from './ssrf.mjs';
import { randomUA, DEFAULT_USER_AGENT, matchUAVersion } from './ua.mjs';
import { MAX_BODY_SIZE } from './constants.mjs';
import { detectSoftBlock } from './quality.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  MEMORY_LIMIT,
  BROWSER_TIMEOUT,
  BROWSER_CRASH,
  BROWSER_UNAVAILABLE,
  CONTENT_BLOCKED,
} from './errors.mjs';
import { injectBehavioralFingerprint } from './behavioral-fingerprint.mjs';
import { checkAndRecoverChallenge } from './challenge-recovery.mjs';

/**
 * Setup SSRF route interceptor on a Playwright browser context.
 * Uses context.route() so the interceptor covers ALL pages including popups
 * created via window.open() or target=_blank links.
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

  // why: context-level routeWebSocket blocks WebSockets on current and ALL future pages.
  // This covers pre-existing CDP pages that context.on('page') would miss (FL-03)
  // routeWebSocket may not be available in all Playwright/Patchright versions — guard defensively
  // routeWebSocket returns a Promise; await to catch rejections (e.g., "this.doExposeBinding is not a function")
  if (typeof context.routeWebSocket === 'function') {
    try {
      await context.routeWebSocket('**', (route) => {
        const wsUrl = route.request().url;
        // Block non-ws/wss WebSocket schemes. The no-op handler blocks all by
        // not calling connectToServer. For ws:// and wss://, we still don't
        // call connectToServer — effectively blocking all WebSocket tunnels.
        if (!wsUrl.startsWith('ws://') && !wsUrl.startsWith('wss://')) {
          return route.abort('blockedbyclient');
        }
      });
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
  try {
    await Promise.race([
      page.evaluate(async () => {
        if (!navigator.serviceWorker) return 0;
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) await reg.unregister();
        return regs.length;
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('SW cleanup timeout')), 3000)),
    ]);
  } catch {
    /* non-fatal — page.close() tears down context regardless */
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
    noRotateUA,
    canvasNoise,
    behavioralFingerprint,
    solveCf,
    session,
    captureXhr,
    signal,
    tier,
  } = opts;
  // DEBUG
  console.error('[DEBUG] extractFromContext received timeout:', timeout);
  // null-coalesce, NOT destructure default — config.mjs defaults waitUntil to null
  const waitUntil = opts.waitUntil ?? 'domcontentloaded';

  const page = await context.newPage();
  if (signal) {
    const _onAbort = () => {
      page.close().catch(() => {});
    };
    signal.addEventListener('abort', _onAbort, { once: true });
    page.on('close', () => signal.removeEventListener('abort', _onAbort));
  }
  try {
    await page.setViewportSize(DEFAULT_VIEWPORT);

    // Behavioral fingerprinting must be injected before any navigation
    // Includes base stealth scripts + behavioral enhancements
    if (behavioralFingerprint || canvasNoise) {
      await injectBehavioralFingerprint(page);
    }

    const ua = noRotateUA ? matchUAVersion(DEFAULT_USER_AGENT) : matchUAVersion(randomUA());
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
      const content = await Promise.race([
        page.content(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('page.content() timeout')), 8000),
        ),
      ]).catch(() => null);
      if (content && content.length > 100) {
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
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked: redirected to ${new URL(resolvedUrl).hostname}`,
      );
    }

    // XHR settle
    if (xhrCapture) {
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    }

    // Cloudflare Turnstile solver (opt-in)
    if (solveCf) {
      try {
        const { handleCloudflareChallenge } = await import('./turnstile.mjs');
        await handleCloudflareChallenge(page, url, { log: console.error });
      } catch {
        /* non-fatal */
      }
      // Solver registry (Phase 0.2)
      try {
        const { detectCaptcha } = await import('./captcha.mjs');
        const { attemptCaptchaSolve } = await import('./captcha-solver.mjs');
        const challenge = detectCaptcha(await page.content());
        if (challenge.detected) {
          await attemptCaptchaSolve(page, challenge.type, { pageurl: url, log: console.error });
        }
      } catch {
        /* solver failure is non-fatal — engine refusal covers it */
      }
    }

    // Re-validate URL after Turnstile solve
    const postSolveUrl = page.url();
    if (postSolveUrl !== url && !(await validateUrl(postSolveUrl))) {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked after Turnstile: ${redactUrl(postSolveUrl)}`,
      );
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
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
        finalHtml = await page.content();
      } catch {
        /* best-effort */
      }
    }

    let resultFinalUrl = resolvedUrl;
    if (finalHtml !== html) {
      try {
        resultFinalUrl = page.url();
      } catch {
        /* page may be closed */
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
  if (/timeout|Navigation timeout/i.test(msg)) {
    return new PagehaulError(BROWSER_TIMEOUT, redactUrlsInText(err.message), { cause: err });
  }
  if (
    /crashed|has been closed|Target (?:page|context)|target closed|Session closed|out of memory|ERR_TIMED_OUT/i.test(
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
  return err;
}
