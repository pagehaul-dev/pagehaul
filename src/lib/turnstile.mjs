// SPDX-License-Identifier: MIT
/* globals document, window */
// ─── CLOUDFLARE TURNSTILE / INTERSTITIAL SOLVER ──────────────────────────────
// Best-effort Cloudflare challenge detection and solving via Playwright.
// CF updates their challenge system frequently — this is NOT a guarantee of bypass.
// Uses Playwright CDP only — no new npm dependencies.

import { redactUrl } from './ssrf.mjs';

// ─── Detection ──────────────────────────────────────────────────────────────

// why: interstitial selectors — CF challenge pages use these IDs/classes
// Checked in order from most specific to least.
const INTERSTITIAL_SELECTORS = [
  '#challenge-running',
  '#challenge-stage',
  '#cf-challenge-running',
  'div[id^="cf-challenge"]',
  '#challenge-form',
  '#challenge-body-text',
];

// why: Turnstile widget — detected by iframe src or container class
const TURNSTILE_SELECTORS = [
  'iframe[src*="challenges.cloudflare.com"]',
  'div.cf-turnstile',
  'div[data-sitekey]',
];

/**
 * Detect if a page is showing a Cloudflare challenge.
 * Uses Playwright page.evaluate() to inspect the DOM — no network requests.
 * @param {import('patchright-core').Page} page - Playwright page
 * @returns {Promise<{type: 'interstitial'|'turnstile'|null, selector: string|null}>}
 */
export async function detectCloudflareChallenge(page) {
  try {
    const result = await page.evaluate(
      ({ interstitial, turnstile }) => {
        // Check interstitial first — it's a full-page challenge
        for (const sel of interstitial) {
          if (document.querySelector(sel)) return { type: 'interstitial', selector: sel };
        }
        // Check Turnstile widget
        for (const sel of turnstile) {
          if (document.querySelector(sel)) return { type: 'turnstile', selector: sel };
        }
        // why: script-based detection — CF injects window._cf_chl_opt on challenge pages
        if (window._cf_chl_opt) return { type: 'interstitial', selector: 'window._cf_chl_opt' };
        return { type: null, selector: null };
      },
      { interstitial: INTERSTITIAL_SELECTORS, turnstile: TURNSTILE_SELECTORS },
    );

    return result;
  } catch {
    // ponytail: evaluate failure = no detection — don't break the pipeline
    return { type: null, selector: null };
  }
}

// ─── Solve ──────────────────────────────────────────────────────────────────

/**
 * Human-like random delay between min and max ms.
 * @param {number} min - Minimum delay
 * @param {number} max - Maximum delay
 * @returns {Promise<void>}
 */
function _humanDelay(min = 200, max = 800) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((r) => setTimeout(r, ms));
}

// why: checkbox selectors — CF interstitial uses various checkbox implementations
const CHECKBOX_SELECTORS = [
  '#challenge-stage input[type="checkbox"]',
  'input[type="checkbox"]',
  '#challenge-stage label',
  'label.cb-lb',
  '.mark',
];

/**
 * Attempt to solve a Cloudflare interstitial challenge by clicking the verification checkbox.
 * @param {import('patchright-core').Page} page - Playwright page (must be on challenge page)
 * @returns {Promise<boolean>} True if solve appeared to succeed (page content changed)
 */
async function _solveInterstitial(page) {
  await _humanDelay(500, 1500);

  for (const sel of CHECKBOX_SELECTORS) {
    try {
      const el = await page.$(sel);
      if (!el) continue;

      const box = await el.boundingBox();
      if (!box) continue;

      // why: randomized click offset within the element — avoids pattern detection
      const x = box.x + box.width * (0.3 + Math.random() * 0.4);
      const y = box.y + box.height * (0.3 + Math.random() * 0.4);

      await _humanDelay(100, 400);
      await page.mouse.move(x, y, { steps: 5 });
      await _humanDelay(50, 200);
      await page.mouse.click(x, y);

      // why: wait for challenge processing — CF verifies in the background
      await page
        .waitForFunction(() => !document.querySelector('#challenge-running'), { timeout: 10000 })
        .catch(() => {});
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Attempt to solve a Turnstile widget challenge.
 * Many Turnstile widgets auto-solve after a short delay — this waits for that.
 * @param {import('patchright-core').Page} page - Playwright page
 * @param {string} selector - CSS selector for the Turnstile element
 * @returns {Promise<boolean>} True if solve appeared to succeed
 */
async function _solveTurnstile(page, selector) {
  // why: wait up to 10s for the widget to auto-solve (most do)
  try {
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        // why: Turnstile sets a hidden input with the token when solved
        if (el) {
          const input =
            el.querySelector('input[name="cf-turnstile-response"]') ||
            el.closest('form')?.querySelector('input[name="cf-turnstile-response"]');
          if (input && input.value) return true;
        }
        // Also check if the widget container was replaced with success indicator
        const success = document.querySelector('.cf-turnstile-succeeded, [data-solved="true"]');
        return !!success;
      },
      selector,
      { timeout: 10000 },
    );
    return true;
  } catch {
    // why: auto-solve didn't happen — try clicking the widget as a last resort
    try {
      const el = await page.$(selector);
      if (el) {
        const box = await el.boundingBox();
        if (box) {
          await _humanDelay(200, 500);
          await page.mouse.click(
            box.x + box.width * (0.3 + Math.random() * 0.4),
            box.y + box.height * (0.3 + Math.random() * 0.4),
          );
          await _humanDelay(2000, 4000);
          return true;
        }
      }
    } catch {
      /* best-effort */
    }
    return false;
  }
}

/**
 * Attempt to solve a detected Cloudflare challenge.
 * @param {import('patchright-core').Page} page - Playwright page
 * @param {'interstitial'|'turnstile'} type - Challenge type
 * @param {string} selector - CSS selector of the challenge element
 * @returns {Promise<boolean>} True if solve appeared to succeed
 */
export async function solveTurnstileChallenge(page, type, selector) {
  if (type === 'interstitial') return _solveInterstitial(page);
  if (type === 'turnstile') return _solveTurnstile(page, selector);
  return false;
}

// ─── Full Pipeline ──────────────────────────────────────────────────────────

/**
 * Detect and attempt to solve a Cloudflare challenge on the current page.
 * Budget-limited: maxAttempts × timeBudget prevents infinite retry loops.
 * MUST be called from a context with SSRF route interceptor (extractFromContext).
 * @param {import('patchright-core').Page} page - Playwright page
 * @param {string} url - URL being scraped (for logging only)
 * @param {Object} [options]
 * @param {number} [options.maxAttempts=3] - Maximum solve attempts
 * @param {number} [options.timeBudget=30000] - Total ms allowed across all attempts
 * @param {Function} [options.log] - Logger function
 * @returns {Promise<string>} Final page HTML (whether solved or not)
 */
export async function handleCloudflareChallenge(page, url, options = {}) {
  const { maxAttempts = 3, timeBudget = 30000, log = () => {} } = options;

  const startTime = Date.now();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Budget check
    if (Date.now() - startTime >= timeBudget) {
      log(`[turnstile] time budget exhausted (${timeBudget}ms), stopping`);
      break;
    }

    const detect = await detectCloudflareChallenge(page);
    if (!detect.type) {
      if (attempt === 1) {
        // no challenge on first check — return current content
        return page.content();
      }
      // challenge resolved after previous solve attempt
      log('[turnstile] challenge resolved');
      return page.content();
    }

    log(
      `[turnstile] challenge detected (${detect.type}: ${detect.selector}), attempt ${attempt}/${maxAttempts}...`,
    );

    const solved = await solveTurnstileChallenge(page, detect.type, detect.selector);
    if (solved) {
      // why: wait briefly for page to settle after solve, then check if content improved
      await _humanDelay(1000, 2000);
      const stillChallenged = await detectCloudflareChallenge(page);
      if (!stillChallenged.type) {
        log('[turnstile] solve succeeded');
        return page.content();
      }
      log('[turnstile] solve attempted but challenge persists');
    } else {
      log(`[turnstile] solve failed for ${detect.type}`);
    }
  }

  // why: return whatever content we have — best-effort, not guaranteed bypass
  log(`[turnstile] giving up after ${maxAttempts} attempts (${redactUrl(url)})`);
  return page.content();
}
