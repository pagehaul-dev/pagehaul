// SPDX-License-Identifier: MIT
// ─── Tier Walk / Escalation ─────────────────────────────────────────────────────
// Shared tier engine: TIER_ORDER resolution, the auto-escalation loop, and
// tier-hint validation. The outcome gate (assessFinalOutput) lives in
// outcome-gate.mjs. tier-decision.mjs is the barrel re-exporting both.
//
// Imports leaf modules only, never the barrel — keeps the graph acyclic:
//   tier-decision(barrel) ← tier-walk ← quality/captcha/waf/retry/ssrf/errors/strategy-advisor/robots/constants
//   tier-decision(barrel) ← outcome-gate ← tier-walk (for _visibleText) ← quality/waf/constants

import {
  TIER_ORDER,
  VISIBLE_CONTENT_THRESHOLD,
  TOO_SHORT_THRESHOLD,
  CF_RETRY_DELAY_MS,
  MAX_TIER_HINT_ENTRIES,
} from './constants.mjs';

import { assessContentQuality } from './quality.mjs';
import { detectCaptcha } from './captcha.mjs';
import { detectWaf } from './waf.mjs';
import { withRetry } from './retry.mjs';
import { redactUrl, redactUrlsInText } from './ssrf.mjs';
import {
  PagehaulError,
  ERROR_CODES,
  CONTENT_BLOCKED,
  INVALID_TIER,
  TIER_EXCEEDED,
  ROBOTS_BLOCKED,
  WAF_BLOCKED,
  INVALID_PROXY_URL,
  SSRF_BLOCKED,
  INVALID_URL,
  MAX_BODY_EXCEEDED,
  MAX_HOPS_EXCEEDED,
  BROWSER_NOT_FOUND,
  CRAWL_ABORTED,
  PROXY_UNKNOWN_STRATEGY,
  SESSION_INVALID_NAME,
} from './errors.mjs';
import { getStrategy, recordScrapeResult, recordFetchOutcome } from './strategy-advisor.mjs';
import { checkRobotsAndAiTxt } from './robots.mjs';

// Terminal tier errors are verdicts, not retryable tier failures: rethrow them
// immediately so the caller sees the real code instead of it being swallowed
// into tierErrors, escalated into Chromium tiers, and masked as TIER_EXCEEDED.
// WAF_BLOCKED and TIMEOUT_ERROR are excluded — they keep escalating by design.
// ERROR_CODES.ABORTED (not a raw string literal) keeps this in sync with errors.mjs.
const TERMINAL_TIER_CODES = new Set([
  CONTENT_BLOCKED,
  SSRF_BLOCKED,
  INVALID_URL,
  INVALID_PROXY_URL,
  ROBOTS_BLOCKED,
  PROXY_UNKNOWN_STRATEGY,
  SESSION_INVALID_NAME,
  MAX_BODY_EXCEEDED,
  MAX_HOPS_EXCEEDED,
  BROWSER_NOT_FOUND,
  CRAWL_ABORTED,
  ERROR_CODES.ABORTED,
]);

// Lazy-import browser.mjs — avoids loading patchright-core on HTTP tiers
let _browserMod = null;
async function _loadBrowser() {
  return _browserMod || (_browserMod = await import('./browser.mjs'));
}

/**
 * Check if browser tier should be skipped due to memory pressure.
 * @returns {boolean} true if browser tier should be skipped
 */
async function _shouldSkipBrowserTier() {
  const browserMod = await _loadBrowser();
  return !browserMod.canAdmitBrowser();
}

// F15/F6/F30: visible-text extraction — strip <script>/<style> + tags for
// acceptance decisions. Avoids FPs from script-interior config blobs and
// gives a fair length check on what the user actually sees.
// NOTE: content heuristic for the outcome gate, NOT a security boundary — no
// attacker-controlled output is produced, so regex stripping is acceptable.
// Kept as regex (not Cheerio) because this runs on the hot per-page path.
export function _visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Check if quality passes the acceptance criteria for a tier.
 */
function _qualityPasses(tier, quality, html) {
  const visibleLen = _visibleText(html).length;
  return (
    quality.qualityPassed ||
    (tier === 'balanced' && visibleLen >= VISIBLE_CONTENT_THRESHOLD && !quality.captchaDetected)
  );
}

/**
 * Check graceful degradation: browser tier passes quality but fails outcome gate.
 * @returns {string|null} bestHttpHtml if degradation should happen, null otherwise
 */
function _checkGracefulDegradation(tier, html, bestHttpHtml) {
  if ((tier === 'balanced' || tier === 'heavy') && bestHttpHtml) {
    const visibleHtml = _visibleText(html).length;
    if (visibleHtml < TOO_SHORT_THRESHOLD) {
      return bestHttpHtml;
    }
  }
  return null;
}

/**
 * Record scrape result with error handling.
 */
async function _recordSuccess(url, tier, elapsed, tenantId, profile, log) {
  try {
    await recordScrapeResult(url, {
      tier,
      success: true,
      latencyMs: elapsed,
      tenantId,
      profile,
    });
  } catch (e) {
    log?.(`[self-heal] record failed: ${redactUrlsInText(e.message)}`);
  }
}

/**
 * Handle WAF detection and SPA detection tier jumping.
 * @returns {Promise<{shouldJump: boolean, jumpIdx?: number}>}
 */
async function _handleWafAndSpa(tier, idx, quality, html, tiers, log) {
  // WAF detection — skip to browser tier
  const waf = detectWaf(html);
  if (waf?.detected) {
    log(`[auto] WAF detected: ${waf.vendor} — skipping to browser tier`);
    const nextBrowserIdx = tiers.findIndex((t) => t === 'balanced');
    if (nextBrowserIdx > idx) {
      return { shouldJump: true, jumpIdx: nextBrowserIdx - 1 };
    }
  }

  // SPA detection — skip to browser tier
  if (quality.likelySPA) {
    const nextBrowserIdx = tiers.findIndex((t) => t === 'balanced');
    if (nextBrowserIdx > idx) {
      log(`[auto] ${tier} SPA detected, skipping to browser tier...`);
      return { shouldJump: true, jumpIdx: nextBrowserIdx - 1 };
    }
  }

  return { shouldJump: false };
}

/**
 * Handle tier failure: record fetch outcome and check for tier-jump signals.
 * @returns {Promise<{shouldJump: boolean, jumpIdx?: number}>}
 */
async function _handleTierFailure(url, tier, idx, err, elapsed, tiers, fetchOpts, tenantId, log) {
  // Record fetch outcome for domain intelligence
  try {
    const signal = await recordFetchOutcome(
      err,
      { url, tier, tenantId },
      { latencyMs: elapsed, profile: fetchOpts.tlsProfile },
    );
    // Tier-skip intelligence: waf-block/rate-limit/content-block → jump to browser tier
    if (signal && ['waf-block', 'rate-limit', 'content-block'].includes(signal.type)) {
      const browserIdx = tiers.findIndex((t) => t === 'balanced');
      if (browserIdx > idx) {
        log(
          `[auto] ${tier} ${signal.type} (${redactUrlsInText(err.message)}), jumping to browser tier, ${elapsed}ms`,
        );
        return { shouldJump: true, jumpIdx: browserIdx - 1 };
      }
    }
  } catch (e) {
    log?.(`[self-heal] record failed: ${redactUrlsInText(e.message)}`);
  }
  return { shouldJump: false };
}

export const TIER_FETCH = {
  ultralight: async (url, opts) => {
    const { fetchUltraLight } = await import('./fetch.mjs');
    return fetchUltraLight(url, opts);
  },
  light: async (url, opts) => {
    const { fetchLight } = await import('./fetch.mjs');
    return fetchLight(url, opts);
  },
  balanced: async (url, opts) => {
    const { launchBrowser } = await _loadBrowser();
    return launchBrowser(url, { tier: 'balanced', ...opts });
  },
  heavy: async (url, opts) => {
    const { launchBrowser } = await _loadBrowser();
    return launchBrowser(url, { tier: 'heavy', ...opts });
  },
};

/**
 * Validate tier hint map — reject prototype-polluted entries and invalid tier names.
 * @param {Record<string, string>} tierHint - domain → tier mapping
 * @throws {Error} if any tier name is not in TIER_ORDER
 */
export function validateTierHint(tierHint) {
  if (!tierHint || typeof tierHint !== 'object') return;
  // SEC-AUDIT: cap key count — prevents O(n) memory growth per request from attacker-controlled keys
  const keyCount = Object.keys(tierHint).length;
  if (keyCount > MAX_TIER_HINT_ENTRIES) {
    throw new PagehaulError(
      INVALID_TIER,
      `Invalid tier: tierHint has ${keyCount} entries — max ${MAX_TIER_HINT_ENTRIES}`,
    );
  }
  for (const [domain, tier] of Object.entries(tierHint)) {
    if (!Object.hasOwn(tierHint, domain)) continue;
    if (!TIER_ORDER.includes(tier)) {
      throw new PagehaulError(
        INVALID_TIER,
        `Invalid tier "${tier}" for domain "${domain}" — valid: ${TIER_ORDER.join(', ')}`,
      );
    }
  }
}

/**
 * Get retry count for a tier. HTTP tiers get 2 (fast, cheap), browser tiers get 1 (expensive).
 * @param {string} tier
 * @returns {number}
 */
export function getRetryCount(tier) {
  return tier === 'ultralight' || tier === 'light' ? 2 : 1;
}

/**
 * Resolve a tier index for a URL given a tierHint map.
 * SEC: returns tierHint[matchKey] (the VALUE, e.g. 'balanced'), not matchKey (the KEY).
 * Without this, `blog.example.com` with `{ 'example.com': 'balanced' }` would
 * resolve to 'example.com' (unknown tier name) instead of 'balanced'.
 * @param {string} url - URL to resolve tier for
 * @param {Object} [tierHint={}] - domain → tier name mapping, '*' is wildcard
 * @returns {number} tier index (0-3), defaults to 3 (heaviest) for invalid URL
 * @throws {Error} if any tier name in tierHint is not in TIER_ORDER
 */
export function resolveTier(url, tierHint = {}) {
  try {
    const hostname = new URL(url).hostname;
    // why: an empty key matches every hostname via endsWith('.'), and a bare-TLD
    // key (e.g. 'com') matches every domain under it — both silently misroute.
    // Require a non-empty, dot-containing key so only real domain suffixes take
    // part in suffix matching. Object.keys limits suffix matching to own keys.
    // Exact and wildcard lookups are guarded with Object.hasOwn so inherited
    // prototype keys (e.g. 'constructor', '*') cannot leak into tier resolution.
    const matchKey = Object.keys(tierHint).find(
      (k) => k.length > 0 && k.includes('.') && hostname.endsWith('.' + k),
    );
    const tierName =
      (Object.hasOwn(tierHint, hostname) ? tierHint[hostname] : null) ??
      (matchKey ? tierHint[matchKey] : null) ??
      (Object.hasOwn(tierHint, '*') ? tierHint['*'] : null);
    if (tierName) {
      // ponytail: fail-conservative — unknown tier name defaults to cheapest (0), not heaviest (3).
      // Prevents accidentally running heavy tier due to a typo in tierHint config.
      const idx = TIER_ORDER.indexOf(tierName);
      if (idx < 0) return 0;
      return idx;
    }
  } catch {
    /* invalid URL — allow all tiers */
  }
  return 3;
}

/**
 * Run robots.txt + ai.txt compliance check.
 * @param {string} url - URL to check
 * @param {boolean} checkRobots - Whether to perform the check
 * @param {Function} log - Logger function
 * @param {Object} [options] - { proxy, timeout } forwarded to checkRobotsAndAiTxt
 * @throws {PagehaulError} ROBOTS_BLOCKED if disallowed; INVALID_PROXY_URL / WAF_BLOCKED rethrown
 */
async function _runComplianceCheck(url, checkRobots, log, options = {}) {
  if (!checkRobots) return;
  try {
    const compliance = await checkRobotsAndAiTxt(url, undefined, {
      proxy: options.proxy,
      timeout: options.timeout,
    });
    if (!compliance.allowed) {
      log(
        `[auto] ${compliance.robotsState || compliance.aiTxtState || 'compliance'} blocked: ${redactUrl(url)}`,
      );
      throw new PagehaulError(
        ROBOTS_BLOCKED,
        `Request blocked by ${compliance.robotsState === 'disallowed' ? 'robots.txt' : 'ai.txt'} — ${redactUrl(url)}`,
        { meta: { robotsState: compliance.robotsState, aiTxtState: compliance.aiTxtState } },
      );
    }
  } catch (err) {
    if (err?.code === ROBOTS_BLOCKED) throw err;
    // INVALID_PROXY_URL / WAF_BLOCKED are blocking errors — rethrow, never swallow
    if (
      err instanceof PagehaulError &&
      (err.code === WAF_BLOCKED || err.code === INVALID_PROXY_URL)
    )
      throw err;
    // Compliance check failure is non-fatal — log and continue (ponytail: fail-open for compliance)
    log?.(
      `[auto] compliance check failed for ${redactUrl(url)}: ${redactUrlsInText(err.message)}, continuing`,
    );
  }
}

/**
 * Apply strategy advisor: get starting tier, delay, and TLS profile.
 * @param {string} url - URL to scrape
 * @param {number} maxTierIdx - Maximum tier index
 * @param {string} tenantId - Tenant ID
 * @param {Function} log - Logger function
 * @returns {Object} { startIdx, fetchOpts }
 */
async function _applyStrategyAdvice(url, maxTierIdx, tenantId, log, options) {
  let advisorResult;
  try {
    // why: _browserMod?. — _loadBrowser() is async (returns a Promise), so the
    // plan's `() => _loadBrowser().canAdmitBrowser()` lambda throws TypeError
    // (Promise has no such method) whenever a browser working-tier exists,
    // forcing a cold start and defeating tier-start learning. The cached-module
    // read is sync-safe: not-yet-loaded → admit (the loop's own memory gate
    // still skips browser tiers under pressure), loaded → real reading.
    advisorResult = getStrategy(url, {
      maxTierIdx,
      canAdmitBrowser: () => _browserMod?.canAdmitBrowser?.() ?? true,
      tenantId,
    });
  } catch {
    advisorResult = {
      startTierIdx: 0,
      delayMs: 0,
      profile: null,
      reasoning: 'advisor error — cold start',
    };
  }
  // why Math.max(0, …): getStrategy clamps the top (min(rawIdx, maxTierIdx))
  // but not the bottom — maxTierIdx=-1 yields startIdx=-1, which would ENTER
  // the loop body with tier=undefined instead of throwing TIER_EXCEEDED.
  const startIdx = Math.max(0, advisorResult.startTierIdx);
  // Apply strategy delay
  if (advisorResult.delayMs > 0) {
    log(`[auto] strategy delay ${advisorResult.delayMs}ms — ${advisorResult.reasoning}`);
    await new Promise((r) => setTimeout(r, advisorResult.delayMs));
  }
  // Adaptive TLS profile — the advisor's pick rides in the fetch opts. The real consumer is
  // _fetchUltraLightImpl → getTlsProfile(tlsProfile).impitProfile → impit `browser`. Copy,
  // never mutate `options` — it is the caller's object.
  const advisorProfile = advisorResult.profile || null;
  // CLI/MCP-sent tlsProfile takes priority; advisor only fills in when unset.
  const fetchOpts =
    advisorProfile && options.tlsProfile == null
      ? { ...options, tlsProfile: advisorProfile }
      : options;
  return { startIdx, fetchOpts };
}

/**
 * Process a successful tier result: quality checks, WAF/SPA, CAPTCHA, graceful degradation.
 * @returns {Promise<{html: string|null, shouldContinue: boolean, jumpIdx?: number}>}
 *   html - the HTML to return if successful, null to continue
 *   shouldContinue - whether to continue the tier walk
 *   jumpIdx - if shouldContinue and tier jump needed, the index to jump to
 */
async function _processTierResult(
  tier,
  idx,
  html,
  elapsed,
  tiers,
  url,
  fetchOpts,
  bestHttpHtml,
  cfRetriedRef,
  log,
  tenantId,
) {
  // track best HTTP-tier result for graceful degradation under memory pressure
  // FL-22: skip CAPTCHA pages — they must not be emitted as graceful degradation
  if ((tier === 'ultralight' || tier === 'light') && html && !detectCaptcha(html).detected) {
    bestHttpHtml = html;
  }

  const quality = assessContentQuality(html);

  // WAF detection and SPA tier jumping
  const wafSpaResult = await _handleWafAndSpa(tier, idx, quality, html, tiers, log);
  if (wafSpaResult.shouldJump) {
    return { html: null, shouldContinue: true, jumpIdx: wafSpaResult.jumpIdx, bestHttpHtml };
  }

  // Quality acceptance check
  if (_qualityPasses(tier, quality, html)) {
    log(
      `[auto] ${tier} OK — ${html.length} chars (visible: ${_visibleText(html).length}), score ${quality.contentScore}, ${elapsed}ms`,
    );
    await _recordSuccess(url, tier, elapsed, tenantId, fetchOpts.tlsProfile || null, log);

    // T3b: Graceful degradation — on browser tier (balanced/heavy), if visible text is
    // below TOO_SHORT_THRESHOLD and bestHttpHtml exists, degrade to the HTTP-tier HTML.
    const degradationHtml = _checkGracefulDegradation(tier, html, bestHttpHtml);
    if (degradationHtml) {
      log(
        `[auto] ${tier} passes quality but fails outcome gate (${_visibleText(html).length} visible chars) — returning HTTP result (${degradationHtml.length} chars)`,
      );
      return { html: degradationHtml, shouldContinue: false, bestHttpHtml };
    }
    return { html, shouldContinue: false, bestHttpHtml };
  }

  // why: CAPTCHA detected — Cloudflare Turnstile sometimes serves challenge first, real page on retry.
  // Other CAPTCHAs (reCAPTCHA, hCaptcha, Generic) require user interaction — browser won't solve them.
  // V2r: a captchaDetected tier result is NEVER emitted as content — refuse immediately.
  if (quality.captchaDetected) {
    if (
      quality.captchaType === 'Cloudflare Turnstile' &&
      !cfRetriedRef.current &&
      (tier === 'ultralight' || tier === 'light')
    ) {
      log(`[auto] CF challenge on ${tier}, retrying in 5s...`);
      cfRetriedRef.current = true;
      await new Promise((r) => setTimeout(r, CF_RETRY_DELAY_MS));
      try {
        // fetchOpts, not options — the CF retry is a real fetch, so it must
        // carry the advisor's learned TLS profile like every other path.
        const retryHtml = await withRetry(() => TIER_FETCH[tier](url, fetchOpts), tier, 1);
        const retryQuality = assessContentQuality(retryHtml);
        if (retryQuality.qualityPassed) {
          log(`[auto] CF retry OK — ${retryHtml.length} chars, score ${retryQuality.contentScore}`);
          return { html: retryHtml, shouldContinue: false, bestHttpHtml };
        }
      } catch {
        // ponytail: retry failure is non-fatal — fall through to refusal
      }
    }
    // V2r: CAPTCHA contract — HTTP tiers continue walk, browser tiers refuse.
    // Never escalate to browser tier for CAPTCHA — browser cannot solve reCAPTCHA/hCaptcha/Turnstile.
    if (tier === 'balanced' || tier === 'heavy') {
      log(`[auto] CAPTCHA detected (${quality.captchaType}) on ${tier} — refusing`);
      throw new PagehaulError(
        CONTENT_BLOCKED,
        `captcha challenge (${quality.captchaType}) on ${tier} tier — refusing instead of returning the challenge page as content`,
        {
          suggestion:
            'already on browser tier — the site is blocking this client; retry later, use a proxy, or try a different URL',
        },
      );
    }
    // HTTP tiers (ultralight/light): continue walk — escalation may reach browser tier
    // or end with TIER_EXCEEDED if no browser available
    log(`[auto] CAPTCHA detected (${quality.captchaType}) on ${tier} — continuing walk`);
  }

  // why: SPA detected by HTTP tier — next HTTP tier can't render it either,
  // skip to first browser tier (balanced) to avoid a wasted roundtrip.
  if (quality.likelySPA) {
    const nextBrowserIdx = tiers.findIndex((t) => t === 'balanced');
    if (nextBrowserIdx > idx) {
      log(`[auto] ${tier} SPA detected, skipping to browser tier...`);
      return { html: null, shouldContinue: true, jumpIdx: nextBrowserIdx - 1, bestHttpHtml };
    }
  }

  // Log escalation reason
  const reason = quality.loginWall
    ? 'login wall'
    : quality.likelySPA
      ? 'SPA'
      : `low score (${quality.contentScore})`;
  log(`[auto] ${tier} ${reason}, score ${quality.contentScore}, ${elapsed}ms`);

  return { html: null, shouldContinue: true, bestHttpHtml };
}

/**
 * Handle tier error: record failure, check for tier-jump signals.
 * @returns {Promise<{shouldContinue: boolean, jumpIdx?: number}>}
 */
async function _handleTierError(err, tier, idx, url, elapsed, tiers, fetchOpts, tenantId, log) {
  // why V2r: a captcha refusal is a verdict, not a tier failure — the CAPTCHA
  // branch already decided escalation is pointless. Rethrow so the caller sees
  // [CONTENT_BLOCKED] instead of the refusal being masked by TIER_EXCEEDED
  // ("all tiers failed" would itself be a dishonest code for "challenge served").
  // A caller-aborted signal (fetchOpts.signal.aborted) is a genuine abort; an
  // internal per-tier AbortController timeout is not — it must keep escalating.
  if (
    TERMINAL_TIER_CODES.has(err?.code) ||
    (err?.name === 'AbortError' && fetchOpts?.signal?.aborted)
  ) {
    throw err;
  }

  // Record tier error
  // tierErrors is handled by the caller

  // Handle tier failure and check for tier-jump signals
  const failureResult = await _handleTierFailure(
    url,
    tier,
    idx,
    err,
    elapsed,
    tiers,
    fetchOpts,
    tenantId,
    log,
  );
  if (failureResult.shouldJump) {
    return { shouldContinue: true, jumpIdx: failureResult.jumpIdx };
  }

  log(`[auto] ${tier} failed (${redactUrlsInText(err.message)}), ${elapsed}ms`);

  return { shouldContinue: true };
}

/**
 * Walk tiers from startIdx, processing each tier until success or exhaustion.
 * @returns {Promise<string>} HTML from successful tier
 */
async function _walkTiers(tiers, startIdx, url, fetchOpts, log, maxTierIdx, tenantId) {
  const tierErrors = [];
  const cfRetriedRef = { current: false }; // ponytail: one-shot CF retry — prevents infinite loop
  let bestHttpHtml = null; // track best HTTP-tier result for graceful degradation

  for (let idx = startIdx; idx < tiers.length; idx++) {
    const tier = tiers[idx];
    const tierStart = Date.now();

    try {
      // Memory gate — skip browser tiers when RSS is critical (≥95%)
      if ((tier === 'balanced' || tier === 'heavy') && (await _shouldSkipBrowserTier())) {
        // graceful degradation: return best HTTP result instead of throwing TIER_EXCEEDED
        if (bestHttpHtml) {
          log(
            `[auto] ${tier} skipped — memory pressure, returning degraded HTTP result (${bestHttpHtml.length} chars)`,
          );
          return bestHttpHtml;
        }
        log(`[auto] ${tier} skipped — memory pressure, no HTTP result available`);
        continue;
      }

      const fetchFn = TIER_FETCH[tier];
      const retries = getRetryCount(tier);

      const html = await withRetry(() => fetchFn(url, fetchOpts), tier, retries);
      const elapsed = Date.now() - tierStart;

      const result = await _processTierResult(
        tier,
        idx,
        html,
        elapsed,
        tiers,
        url,
        fetchOpts,
        bestHttpHtml,
        cfRetriedRef,
        log,
        tenantId,
      );

      if (!result.shouldContinue) {
        return result.html;
      }
      if (result.jumpIdx !== undefined) {
        idx = result.jumpIdx;
        bestHttpHtml = result.bestHttpHtml;
        continue;
      }
      bestHttpHtml = result.bestHttpHtml;
    } catch (err) {
      const elapsed = Date.now() - tierStart;
      tierErrors.push({
        tier,
        message: redactUrlsInText(err.message),
        elapsed,
        retryAfter: err?.meta?.retryAfter,
      });

      const errorResult = await _handleTierError(
        err,
        tier,
        idx,
        url,
        elapsed,
        tiers,
        fetchOpts,
        tenantId,
        log,
      );
      if (errorResult.shouldContinue && errorResult.jumpIdx !== undefined) {
        idx = errorResult.jumpIdx;
        continue;
      }
    }
  }
  throw new PagehaulError(TIER_EXCEEDED, `All tiers failed for ${redactUrl(url)}`, {
    meta: { tierErrors },
  });
}

/**
 * Auto-detect the best tier by escalating through TIER_ORDER up to maxTierIdx.
 * Stops at the first tier that produces acceptable content.
 * @param {string} url - URL to scrape
 * @param {Object} [options] - Options forwarded to all tiers (timeout, waitUntil, proxy, tlsProfile)
 * @param {Object} [opts] - Engine options
 * @param {Function} [opts.log] - Logger function (msg) => void
 * @param {number} [opts.maxTierIdx=3] - Maximum tier index to attempt
 * @param {string} [opts.tenantId='default'] - Tenant ID for multi-tenant domain intelligence
 * @param {boolean} [opts.checkRobots=true] - Whether to check robots.txt/ai.txt compliance
 * @returns {Promise<string>} Raw HTML from the first successful tier
 */
export async function autoEscalate(
  url,
  options = {},
  { log = () => {}, maxTierIdx = 3, tenantId = 'default', checkRobots = true } = {},
) {
  const tiers = TIER_ORDER.slice(0, maxTierIdx + 1);

  // ─── Compliance check: robots.txt + ai.txt (default-on, opt-out via checkRobots=false) ──────
  await _runComplianceCheck(url, checkRobots, log, options);

  // ─── Strategy Advisor ───────────────────────────────────────────────────
  // why: domain-intel learns the working tier per domain — skip HTTP tiers the
  // advisor already knows will fail. Fire-and-forget: advisor/store failures
  // must never affect the tier walk, so every call is try/caught.
  const { startIdx, fetchOpts } = await _applyStrategyAdvice(
    url,
    maxTierIdx,
    tenantId,
    log,
    options,
  );

  // ─── Tier Walk ──────────────────────────────────────────────────────────
  return _walkTiers(tiers, startIdx, url, fetchOpts, log, maxTierIdx, tenantId);
}
