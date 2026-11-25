// SPDX-License-Identifier: MIT
/* globals document */
// ─── CAPTCHA SOLVER ABSTRACTION ────────────────────────────────────────────────
// RESERVED, NOT WIRED (hosted-arm decision, 2026-11-25 council): --solve-cf is
// accepted by the CLI but has no effect — extractFromContext does not call
// attemptCaptchaSolve. The solver is kept as a reference implementation of the
// 2captcha-compatible submit→poll API shape (hardened Phase 0.2: API key in
// POST body, never query string).
// DELETION TRIGGER: 2027-02-23 — if no hosted arm has shipped by then, delete
// this file + turnstile.mjs + captcha-solver.test.mjs and remove --solve-cf from
// KNOWN_FLAGS/SUBCOMMAND_FLAGS (update surface-cli-flags.test.mjs pins).
// ─── CAPTCHA SOLVER ABSTRACTION ────────────────────────────────────────────────
// Pluggable solver registry over the captcha.mjs detection types. Detection is
// free; solving is attempted only when a provider can actually fire:
// - TurnstileSolver: real, wraps turnstile.mjs (browser tier, Playwright page)
// - RecaptchaV2/V3/HCaptchaSolver: 2captcha-compatible token service, gated on
//   PAGEHAUL_CAPTCHA_KEY (no key → honest {success:false, reason} — solving
//   these requires a paid service; never silently no-ops when configured)
// Priority = registry order. attemptCaptchaSolve() walks solvers supporting
// the detected type and returns the first success.

import { assertUrlSafe, redactUrlsInText } from './ssrf.mjs';
import { detectCloudflareChallenge, solveTurnstileChallenge } from './turnstile.mjs';

/**
 * @interface CaptchaSolver
 * @property {string} name - Solver identifier
 * @property {string[]} types - captcha.mjs detection types this solver serves
 * @property {(input: CaptchaSolveInput) => Promise<CaptchaSolveResult>} solve
 */

/** @typedef {{
 *   page: Object,
 *   type: string,
 *   sitekey?: string|null,
 *   pageurl?: string,
 *   timeout?: number,
 *   log?: Function,
 * }} CaptchaSolveInput */

/** @typedef {{
 *   token: string|null,
 *   success: boolean,
 *   reason?: string,
 * }} CaptchaSolveResult */

// ─── Sitekey extraction ────────────────────────────────────────────────────────

/** data-sitekey attribute covers reCAPTCHA (.g-recaptcha), hCaptcha, Turnstile. */
const SITEKEY_SELECTORS = [
  '.g-recaptcha[data-sitekey]',
  '.h-captcha[data-sitekey]',
  'div[data-sitekey]',
  '[data-sitekey]',
];

/**
 * Extract the CAPTCHA sitekey from the page DOM (first match wins).
 * @param {Object} page - Playwright page
 * @returns {Promise<string|null>}
 */
export async function extractSitekey(page) {
  try {
    return await page.evaluate((selectors) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el) return el.getAttribute('data-sitekey');
      }
      return null;
    }, SITEKEY_SELECTORS);
  } catch {
    // ponytail: evaluate failure = no sitekey — providers report it honestly
    return null;
  }
}

// ─── Token-service solver (2captcha-compatible API) ────────────────────────────
// API shape: POST {service}/in.php  (form-encoded: key, method, …)  → "OK|<jobid>"
//            POST {service}/res.php (form-encoded: key, action=get, id) → "OK|<token>"
//            "CAPCHA_NOT_READY" while pending, "ERROR_<slug>" on failure.
// 2captcha, rucaptcha, and anti-captcha all serve this shape.
// Security: endpoint validated via assertUrlSafe.

// how long to wait for the service to solve, and how often to poll (ms)
const SOLVE_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 5_000;

// why: new env var names (2captcha-specific) with deterministic precedence over legacy
function _getCaptchaCredentials() {
  const newKey = process.env.PAGEHAUL_2CAPTCHA_KEY;
  const legacyKey = process.env.PAGEHAUL_CAPTCHA_KEY;
  const newUrl = process.env.PAGEHAUL_2CAPTCHA_URL;
  const legacyUrl = process.env.PAGEHAUL_CAPTCHA_URL;

  let apiKey = newKey;
  if (!apiKey && legacyKey) {
    process.stderr.write(
      '[deprecation] PAGEHAUL_CAPTCHA_KEY is deprecated, use PAGEHAUL_2CAPTCHA_KEY\n',
    );
    apiKey = legacyKey;
  }

  let serviceUrl = newUrl;
  if (!serviceUrl && legacyUrl) {
    process.stderr.write(
      '[deprecation] PAGEHAUL_CAPTCHA_URL is deprecated, use PAGEHAUL_2CAPTCHA_URL\n',
    );
    serviceUrl = legacyUrl;
  }

  return { apiKey, serviceUrl: (serviceUrl || 'https://2captcha.com').replace(/\/+$/, '') };
}

// why: per-type submit params — the only difference between the 3 providers
function _submitParams(type) {
  if (type === 'reCAPTCHA v3') {
    return { method: 'userrecaptcha', keyParam: 'googlekey', version: 'v3' };
  }
  if (type === 'hCaptcha') {
    return { method: 'hcaptcha', keyParam: 'sitekey' };
  }
  return { method: 'userrecaptcha', keyParam: 'googlekey' }; // reCAPTCHA v2 default
}

/**
 * Solve via a 2captcha-compatible token service: submit job, poll for token.
 * @param {CaptchaSolveInput} input
 * @param {Object} [deps] - injection seam for tests ({ _fetch })
 * @returns {Promise<CaptchaSolveResult>}
 */
async function _solveViaTokenService(input, deps = {}) {
  const _fetch = deps._fetch || globalThis.fetch;
  const { apiKey, serviceUrl } = _getCaptchaCredentials();

  if (!apiKey) {
    return {
      token: null,
      success: false,
      reason:
        'no solver service configured — set PAGEHAUL_2CAPTCHA_KEY (2captcha-compatible API key) to enable',
    };
  }
  if (!input.sitekey) {
    return { token: null, success: false, reason: 'no sitekey found in page DOM' };
  }
  if (!input.pageurl) {
    return { token: null, success: false, reason: 'no pageurl available for solver service' };
  }
  const params = _submitParams(input.type);
  const submitUrl = new URL(`${serviceUrl}/in.php`);
  // SEC (review): the API key travels in the POST body, never the query string —
  // proxies and TLS terminators log the URL line. 2captcha accepts form-encoded
  // POST on both in.php and res.php.
  const submitBody = new URLSearchParams();
  submitBody.set('key', apiKey);
  submitBody.set('method', params.method);
  submitBody.set(params.keyParam, input.sitekey);
  submitBody.set('pageurl', input.pageurl);
  if (params.version) {
    submitBody.set('version', params.version);
    submitBody.set('action', input.action || 'verify');
  }
  submitBody.set('json', '0');

  // SSRF: validate the service endpoint before any fetch (llm-client contract)
  await assertUrlSafe(submitUrl.toString());

  const timeoutMs = input.timeout || SOLVE_TIMEOUT_MS;
  const maxPolls = Math.max(1, Math.ceil(timeoutMs / POLL_INTERVAL_MS));

  try {
    const submitRes = await _fetch(submitUrl, {
      method: 'POST',
      body: submitBody,
      signal: AbortSignal.timeout(10_000),
    });
    const submitText = (await submitRes.text()).trim();
    if (!submitText.startsWith('OK|')) {
      return {
        token: null,
        success: false,
        reason: `solver service submit failed: ${submitText.slice(0, 100)}`,
      };
    }
    const jobId = submitText.slice(3);

    const pollUrl = new URL(`${serviceUrl}/res.php`);
    // why: same per-fetch-site rule the submit path follows, and the poll is the one that
    // matters more — it carries the API key in its body and fires POLL_INTERVAL_MS (5s) after
    // submit, i.e. exactly one DNS_CACHE_TTL (5s) later, so a rebind in that window would ship
    // the key to the new address with no validateUrl in between. Guarding only the submit
    // site leaves this window open.
    await assertUrlSafe(pollUrl.toString());
    const pollBody = new URLSearchParams();
    pollBody.set('key', apiKey);
    pollBody.set('action', 'get');
    pollBody.set('id', jobId);

    for (let i = 0; i < maxPolls; i++) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      const pollRes = await _fetch(pollUrl, {
        method: 'POST',
        body: pollBody,
        signal: AbortSignal.timeout(10_000),
      });
      const pollText = (await pollRes.text()).trim();
      if (pollText.startsWith('OK|')) {
        return { token: pollText.slice(3), success: true };
      }
      if (pollText !== 'CAPCHA_NOT_READY') {
        return {
          token: null,
          success: false,
          reason: `solver service poll failed: ${pollText.slice(0, 100)}`,
        };
      }
    }
    return {
      token: null,
      success: false,
      reason: `solver service did not solve within ${timeoutMs}ms`,
    };
  } catch (err) {
    return {
      token: null,
      success: false,
      reason: `solver service request failed: ${redactUrlsInText(err.message)}`,
    };
  }
}

// ─── Providers ────────────────────────────────────────────────────────────────

export const TurnstileSolver = {
  name: 'turnstile',
  types: ['Cloudflare Turnstile'],

  /** @param {CaptchaSolveInput} input @returns {Promise<CaptchaSolveResult>} */
  async solve(input) {
    const { page, log = () => {} } = input;
    // turnstile.mjs owns detection + solving (interstitial checkbox click,
    // widget wait/click). Detection here supplies the selector solveTurnstileChallenge
    // needs — solving without it always fails (page.$(undefined) throws).
    const detect = await detectCloudflareChallenge(page);
    if (!detect?.type) {
      // why ?.: a page evaluate returning null passes detectCloudflareChallenge's
      // catch untouched — treat it as no-challenge, never crash the walker
      return { token: null, success: false, reason: 'no Cloudflare challenge visible on page' };
    }
    const solved = await solveTurnstileChallenge(page, detect.type, detect.selector);
    if (!solved) {
      return {
        token: null,
        success: false,
        reason: 'turnstile solve attempted but challenge persists',
      };
    }
    // Extract the token the widget set (operators may need to submit it)
    let token = null;
    try {
      token = await page.evaluate(() => {
        const input =
          document.querySelector('input[name="cf-turnstile-response"]') ||
          document.querySelector('form input[name="cf-turnstile-response"]');
        return input?.value || null;
      });
    } catch {
      // token extraction is best-effort — solve already succeeded
    }
    log('[captcha-solver] turnstile solved');
    return { token, success: true };
  },
};

/** Shared shape for the 2captcha-backed providers. */
function _tokenServiceProvider(name, types) {
  return {
    name,
    types,

    /** @param {CaptchaSolveInput} input @returns {Promise<CaptchaSolveResult>} */
    async solve(input) {
      return _solveViaTokenService(input);
    },
  };
}

export const RecaptchaV2Solver = _tokenServiceProvider('recaptcha-v2', ['reCAPTCHA']);
export const RecaptchaV3Solver = _tokenServiceProvider('recaptcha-v3', ['reCAPTCHA v3']);
export const HCaptchaSolver = _tokenServiceProvider('hcaptcha', ['hCaptcha']);

// ─── Registry ────────────────────────────────────────────────────────────────

/**
 * Priority-ordered solver registry. Order matters: v2 before v3 for
 * 'reCAPTCHA' (v2 is the standard widget; v3 only fires when detection
 * reports the v3 type).
 * @type {Array<CaptchaSolver>}
 */
export const SOLVERS = [TurnstileSolver, RecaptchaV2Solver, RecaptchaV3Solver, HCaptchaSolver];

/**
 * Attempt to solve a detected CAPTCHA by walking the registry in priority
 * order. Returns the first success, or the last failure (every failed solve's
 * reason is preserved — never silently swallowed).
 * @param {Object} page - Playwright page
 * @param {string} type - captcha.mjs detection type
 * @param {CaptchaSolveInput} [options={}] - pageurl/timeout/log
 * @returns {Promise<CaptchaSolveResult>}
 */
export async function attemptCaptchaSolve(page, type, options = {}) {
  const candidates = SOLVERS.filter((s) => s.types.includes(type));
  if (candidates.length === 0) {
    return {
      token: null,
      success: false,
      reason: `no solver available for type "${type}" — detection-only`,
    };
  }
  const sitekey = options.sitekey !== undefined ? options.sitekey : await extractSitekey(page);
  const log = options.log || (() => {});
  let last = null;
  for (const solver of candidates) {
    const result = await solver.solve({ ...options, page, type, sitekey });
    if (result.success) return result;
    log(`[captcha-solver] ${solver.name} failed: ${result.reason || 'unknown reason'}`);
    last = result;
  }
  return last || { token: null, success: false, reason: 'no solver attempted' };
}
