// SPDX-License-Identifier: MIT
// ─── SHARED TIER ENGINE ─────────────────────────────────────────────────────
// why: scrape.mjs and serve.mjs both need TIER_ORDER, TIER_FETCH, and the
// auto-escalation loop. Extracting here avoids duplicating ~60 lines.

import { fetchUltraLight, fetchLight } from './fetch.mjs';
import { assessContentQuality, detectSoftBlock } from './quality.mjs';
import { detectCaptcha } from './captcha.mjs';
import { detectWaf } from './waf.mjs';
import { withRetry } from './retry.mjs';
import { redactUrl, redactUrlsInText } from './ssrf.mjs';
import {
  PagehaulError,
  CONTENT_BLOCKED,
  INVALID_TIER,
  TIER_EXCEEDED,
  ROBOTS_BLOCKED,
} from './errors.mjs';
import {
  TIER_ORDER,
  VISIBLE_CONTENT_THRESHOLD,
  TOO_SHORT_THRESHOLD,
  SMALL_VALID_MIN_CHARS,
  SMALL_VALID_MAX_CHARS,
  SMALL_VALID_MIN_SCORE,
  RACE_THRESHOLD_MS,
  STRUCTURAL_POOR_LENGTH,
  STRUCTURAL_LONG_LINE,
  PARAGRAPH_MIN_CHARS,
  COOKIE_RETRY_TIMEOUT_MS,
  DNS_FAIL_TTL_MS,
  MAX_TIER_HINT_ENTRIES,
} from './constants.mjs';
import { getStrategy, recordScrapeResult, recordFetchOutcome } from './strategy-advisor.mjs';
import { checkRobotsAndAiTxt } from './robots.mjs';

// Module-level regex constants — hoisted to avoid per-call compilation in hot path
// why: these were compiled inside rule functions on every assessFinalOutput call
const PARAGRAPH_MIN_CHARS_REGEX = PARAGRAPH_MIN_CHARS - 1; // regex uses {n,} which is n+1 chars
const _P_TAG_REGEX = new RegExp(`<p[^>]*>\\s*[^<\\s][^<]{${PARAGRAPH_MIN_CHARS_REGEX},}</p>`, 'i');
const _HTML_TAG_REGEX = new RegExp(
  `<[^>]*>\\s*[^<\\s][^<]{${PARAGRAPH_MIN_CHARS_REGEX},}</[a-z]`,
  'i',
);

// ponytail: lazy-import browser.mjs — avoids loading patchright-core on HTTP tiers
let _browserMod = null;
async function _loadBrowser() {
  return _browserMod || (_browserMod = await import('./browser.mjs'));
}

// F15/F6/F30: visible-text extraction — strip <script>/<style> + tags for
// acceptance decisions. Avoids FPs from script-interior config blobs and
// gives a fair length check on what the user actually sees.
function _visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Check if browser tier should be skipped due to memory pressure.
 * @returns {boolean} true if browser tier should be skipped
 */
async function _shouldSkipBrowserTier() {
  const browserMod = await _loadBrowser();
  return !browserMod.canAdmitBrowser();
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
  ultralight: fetchUltraLight,
  light: fetchLight,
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
 * Run robots.txt + ai.txt compliance check.
 * @param {string} url - URL to check
 * @param {boolean} checkRobots - Whether to perform the check
 * @param {Function} log - Logger function
 * @throws {PagehaulError} ROBOTS_BLOCKED if disallowed
 */
async function _runComplianceCheck(url, checkRobots, log) {
  if (!checkRobots) return;
  try {
    const compliance = await checkRobotsAndAiTxt(url);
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
  const fetchOpts = advisorProfile ? { ...options, tlsProfile: advisorProfile } : options;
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

    // T3b: Auto-tier outcome gate fix — run assessFinalOutput on browser-tier results.
    // If browser tier passes quality checks but fails outcome gate (e.g., <50 chars),
    // return bestHttpHtml instead if it exists.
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
      await new Promise((r) => setTimeout(r, 5000));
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
  if (err?.code === CONTENT_BLOCKED) throw err;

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
    const isLast = idx === tiers.length - 1;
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

      // ─── Speculative Tier Racing ──────────────────────────────────────────
      // Source: Firecrawl scrapeURLLoop, Scrapling fetcher architecture.
      // When light tier is slow (>2s), start balanced speculatively in parallel.
      // First success wins. Prevents 5s+ latency on SPA sites that light can't render.
      if (tier === 'light' && idx + 1 < tiers.length && tiers[idx + 1] === 'balanced') {
        const html = await _raceWithBalanced(
          url,
          fetchOpts,
          fetchFn,
          log,
          tierStart,
          maxTierIdx,
          tenantId,
        );
        if (html) return html;
        // racing failed — fall through to sequential escalation
        continue;
      }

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
 * @param {Object} [options] - Options forwarded to all tiers (timeout, waitUntil, proxy, impersonate)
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
  await _runComplianceCheck(url, checkRobots, log);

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

// ─── Speculative Tier Racing Implementation ──────────────────────────────────
// why: imported from constants.mjs — single source of truth for race threshold

/**
 * Race light-tier HTTP against balanced-tier browser. First good result wins.
 * @returns {string|null} HTML if race succeeded, null if both failed
 */
// why no `retries` param: both branches inside call withRetry(..., 0) explicitly —
// the loser of a race is cancelled, and withRetry's backoff would re-launch a branch
// that is already dead. The parameter was carried but never read, which invited a
// future caller to pass getRetryCount('balanced') and silently reintroduce the stall.
async function _raceWithBalanced(url, options, lightFetchFn, log, tierStart, maxTierIdx, tenantId) {
  // Gate: skip race if browser tier excluded by user config.
  // why: without this the race launches balanced Chromium even when the user
  // capped maxTierIdx to an HTTP tier (flag ignored + 200MB wasted).
  if ((maxTierIdx ?? TIER_ORDER.length - 1) < 2) return null;
  // AbortController cancels the loser
  const ac = new AbortController();
  const raceOptions = { ...options, signal: ac.signal };

  // retries: 0 — the loser of a race is CANCELLED, and withRetry does not treat an
  // AbortError as terminal: an aborted fetch falls into the retry branch and burns
  // 1s + 2s of backoff. Promise.all below waits for BOTH promises, so every successful
  // race stalled ~3s after the winner's HTML was already in hand — the feature built to
  // prevent 5s+ latency was adding 3s to it.
  //
  // The sequential escalation loop in autoEscalate owns retry policy; a cancelled race
  // branch is not a failure to retry, and re-running it against the dead signal would
  // fail anyway. ponytail: if within-tier retry in a race is ever wanted, short-circuit
  // withRetry on an already-aborted signal rather than raising this back to N.
  const lightPromise = withRetry(() => lightFetchFn(url, raceOptions), 'light', 0)
    .then((html) => {
      const elapsed = Date.now() - tierStart;
      const quality = assessContentQuality(html);
      // ponytail: WAF detection in race — don't waste balanced launch on WAF-blocked pages
      const waf = detectWaf(html);
      if (waf?.detected || quality.captchaDetected || quality.likelySPA) {
        log(`[auto] light raced ${elapsed}ms — WAF/SPA/CAPTCHA, yielding to balanced`);
        return null; // let balanced win
      }
      if (quality.qualityPassed) {
        log(
          `[auto] light won race — ${html.length} chars, score ${quality.contentScore}, ${elapsed}ms`,
        );
        ac.abort(); // cancel balanced
        try {
          recordScrapeResult(url, {
            tier: 'light',
            success: true,
            latencyMs: elapsed,
            tenantId,
            // read from opts, not the caller's advisorProfile — this is a
            // separate function and that binding is not in scope here.
            profile: options.tlsProfile,
          });
        } catch (e) {
          // M4: fire-and-forget logging — advisor/store failures must never affect
          // the tier walk, but silent failures made debugging impossible. Log and continue.
          log?.(`[self-heal] record failed: ${redactUrlsInText(e.message)}`);
        }
        return html;
      }
      log(`[auto] light raced ${elapsed}ms — score ${quality.contentScore}, yielding to balanced`);
      return null;
    })
    .catch(() => null);

  // Start balanced after threshold if light hasn't finished
  let balancedLaunched = false;
  const balancedPromise = new Promise((resolve) => {
    const timer = setTimeout(async () => {
      balancedLaunched = true;
      // ponytail: abort check — light may have already won; don't spawn 200MB Chromium for nothing
      if (ac.signal.aborted || !(await _loadBrowser()).canAdmitBrowser()) {
        resolve(null);
        return;
      }
      try {
        // retries: 0 — same reason as the light branch above: a cancelled race branch
        // is not a retryable failure, and retrying it drained ~3s into Promise.all.
        const html = await withRetry(() => TIER_FETCH.balanced(url, raceOptions), 'balanced', 0);
        const elapsed = Date.now() - tierStart;
        const quality = assessContentQuality(html);
        // why V2r: captchaDetected race result never wins — qualityPassed already suppresses
        // on captcha (quality.mjs), but hasRealContent is raw length and a browser-tier
        // challenge page passes it. Losing the race falls through to sequential escalation,
        // where the CAPTCHA branch refuses honestly.
        if (quality.qualityPassed || (quality.hasRealContent && !quality.captchaDetected)) {
          log(
            `[auto] balanced won race — ${html.length} chars, score ${quality.contentScore}, ${elapsed}ms`,
          );
          ac.abort(); // cancel light
          try {
            recordScrapeResult(url, {
              tier: 'balanced',
              success: true,
              latencyMs: elapsed,
              tenantId,
              profile: options.tlsProfile, // see note on the light-race sibling
            });
          } catch (e) {
            log?.(`[self-heal] record failed: ${redactUrlsInText(e.message)}`);
          }
          resolve(html);
        } else {
          resolve(null);
        }
      } catch (err) {
        // why R1: domain-intel must learn balanced-tier failures — without this
        // the advisor biases toward browser tiers on repeat requests.
        try {
          recordFetchOutcome(
            err,
            { url, tier: 'balanced', tenantId },
            {
              latencyMs: Date.now() - tierStart,
            },
          );
        } catch (e) {
          // M4: fire-and-forget logging — advisor/store failures must never affect
          // the tier walk, but silent failures made debugging impossible. Log and continue.
          log?.(`[self-heal] record failed: ${redactUrlsInText(e.message)}`);
        }
        resolve(null);
      }
    }, RACE_THRESHOLD_MS);
    // cancel timer if light finishes first
    lightPromise.then((r) => {
      if (!balancedLaunched) {
        clearTimeout(timer);
        // CRITICAL-4: the timer callback is the only other resolver of
        // balancedPromise — cancelling it without resolving leaves
        // Promise.all awaited forever below (Node exits 0, empty output).
        // Double-resolve is a no-op per Promise spec, so this cannot conflict
        // with a concurrently firing timer callback.
        // FL-14: resolve with the light result (HTML if won, null if lost) so
        // a fast light win pays no launch floor — the race settles immediately.
        resolve(r);
      }
    });
  });

  const [lightResult, balancedResult] = await Promise.all([lightPromise, balancedPromise]);
  // Unconditional: the winner aborts the loser on its own path, but the
  // both-failed path (quality reject, throw, WAF) returns without aborting.
  // Costs nothing once both settled, and keeps the "race always cancels the
  // loser" invariant total for any future signal consumer.
  ac.abort();
  // return whichever won
  return lightResult || balancedResult || null;
}

/**
 * Resolve maxTierIdx from a tier hint map for a given URL.
 * Uses exact hostname match — 'example.com' does NOT match 'blog.example.com'.
 * Supports '*' as default fallback.
 * @param {string} url - URL to resolve tier for
 * @param {Record<string, string>} [tierHint={}] - domain → tier name mapping
 * @returns {number} maxTierIdx (0-3), default 3 (allow all tiers)
 */
export function resolveTier(url, tierHint = {}) {
  try {
    const hostname = new URL(url).hostname;
    // SEC: suffix check returns tierHint[matchKey] (the VALUE), not matchKey (the KEY).
    // Without this, `blog.example.com` with `{ 'example.com': 'balanced' }` would
    // resolve to 'example.com' (unknown tier name) instead of 'balanced'.
    const matchKey = Object.keys(tierHint).find((k) => hostname.endsWith('.' + k));
    const tierName = tierHint[hostname] ?? (matchKey ? tierHint[matchKey] : null) ?? tierHint['*'];
    if (tierName) {
      const idx = TIER_ORDER.indexOf(tierName);
      // ponytail: fail-conservative — unknown tier name defaults to cheapest (0), not heaviest (3).
      // Prevents accidentally running heavy tier due to a typo in tierHint config.
      if (idx < 0) return 0;
      return idx;
    }
  } catch {
    /* invalid URL — allow all tiers */
  }
  return 3;
}

// ─── Outcome Gate ────────────────────────────────────────────────────────────
// why: campaign failure mode — engine.mjs:121 scores pre-conversion HTML; a 6KB
// Cloudflare challenge scores 94-100 while the user gets 20 chars of markdown + exit 0.
// This gate runs AFTER formatOutput on the CONVERTED output, so challenge pages
// that survive conversion are caught. Structural corroboration prevents false-positives
// on pages that QUOTE challenge text (e.g. en.wikipedia.org/wiki/Cloudflare).

/** Structural poverty: short output with no paragraphs. */
function _isStructurallyPoor(output) {
  if (output.length >= STRUCTURAL_POOR_LENGTH) return false;
  // Check for at least one real paragraph (line >80 chars with sentence-like content)
  const lines = output.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 3) return true;
  const hasLongLine = lines.some((l) => l.length > STRUCTURAL_LONG_LINE && /[.!?]\s/.test(l));
  return !hasLongLine;
}

/** Check if output has paragraph structure — at least one <p> tag wrapping real text. */
function _hasParagraphStructure(output) {
  // why 30-char floor: short status messages ("Checking connection...") can match loose regexes
  return _P_TAG_REGEX.test(output);
}

/**
 * Extract the human-meaningful payload the gate should score.
 * why: --format=json wraps content in an envelope that is ALWAYS >50 chars of
 * keys/URL metadata, so Rule 4 and the poverty check never fired for identical
 * content that fails as markdown — exit code depended on format.
 * - json: the `content` field (markdown inside the envelope)
 * - html: tag-stripped text (challenge HTML has no real paragraphs)
 * - markdown/citation/jsonl: the output as-is
 */
function _gatePayload(output, format) {
  if (format === 'json') {
    try {
      const parsed = JSON.parse(output);
      return typeof parsed?.content === 'string' ? parsed.content : output;
    } catch {
      return output;
    }
  }
  if (format === 'html') return output.replace(/<[^>]*>/g, ' ');
  return output;
}

/**
 * Rule 1: WAF challenge detection with structural poverty corroboration.
 * Bare detectWaf hits are NOT sufficient — long articles about WAFs quote challenge text.
 * @param {string} output - Raw output from fetch
 * @param {boolean} lengthGate - True if structural poverty detected and no selector
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkWafChallenge(output, lengthGate) {
  const wafResult = detectWaf(output);
  if (wafResult?.detected && lengthGate) {
    return { ok: false, reason: 'waf-challenge' };
  }
  return null;
}

/**
 * Rule 2: Soft block detection with structural poverty corroboration.
 * @param {string} output - Raw output from fetch
 * @param {boolean} lengthGate - True if structural poverty detected and no selector
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkSoftBlock(output, lengthGate) {
  const softBlock = detectSoftBlock(output);
  if (softBlock.detected && lengthGate) {
    return { ok: false, reason: 'waf-challenge' };
  }
  return null;
}

/**
 * Rule 3: Captcha and login-wall detection with structural poverty corroboration.
 * @param {string} output - Raw output from fetch
 * @param {boolean} lengthGate - True if structural poverty detected and no selector
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkCaptchaLoginWall(output, lengthGate) {
  const lower = output.toLowerCase();
  if (/captcha|recaptcha|verify\s*you\s*are\s*a?\s*human/i.test(lower) && lengthGate) {
    return { ok: false, reason: 'captcha' };
  }
  if (
    /sign\s*in\s*to\s*(continue|view|access|read)|log\s*in\s*to\s*(continue|view|access|read)/i.test(
      lower,
    ) &&
    lengthGate
  ) {
    return { ok: false, reason: 'login-wall' };
  }
  return null;
}

/**
 * Rule 3.5: Small-valid gate for HTTP tiers.
 * Accepts HTTP-tier results with structural content:
 * - Visible text 300-5000 chars
 * - Has <p> structure
 * - contentScore >= 35
 * Runs AFTER marker rules (markers refuse at any size).
 * @param {string} output - Raw output from fetch
 * @param {Object} opts - Options { tier, selector, format }
 * @param {string} payload - Gated payload from _gatePayload
 * @returns {{ok: boolean, reason: string}|null} Success result or null to continue
 */
function _checkSmallValidHttpGate(output, opts, payload) {
  const { tier } = opts;
  // Resolved tier used by Rules 3.5 and 4 — 'auto' counts as browser-strict (V3)
  const resolvedTier =
    tier === 'balanced' || tier === 'heavy' || tier === 'auto' ? 'browser' : 'http';

  if (resolvedTier === 'http') {
    const quality = assessContentQuality(output);
    const visibleLen = _visibleText(output).length;
    if (
      visibleLen >= SMALL_VALID_MIN_CHARS &&
      visibleLen <= SMALL_VALID_MAX_CHARS &&
      _hasParagraphStructure(output) &&
      quality.contentScore >= SMALL_VALID_MIN_SCORE
    ) {
      return { ok: true, reason: null };
    }
  }
  return null;
}

/**
 * Rule 4a: Small-valid pages for JSON format.
 * Parseable envelope with string content field = valid at any size.
 * Runs AFTER marker rules (markers refuse at any size).
 * @param {string} output - Raw output from fetch
 * @returns {{ok: boolean, reason: string}|null} Success result or null to continue
 */
function _checkSmallValidJson(output) {
  try {
    const parsed = JSON.parse(output);
    if (typeof parsed?.content === 'string') return { ok: true, reason: null };
  } catch {
    /* fall through — malformed JSON hits size gates below */
  }
  return null;
}

/**
 * Rule 4b: Small-valid pages for HTML format.
 * DOM-structured visible text (≥1 element wrapping ≥30 chars of real text) = valid.
 * Runs AFTER marker rules (markers refuse at any size).
 * @param {string} output - Raw output from fetch
 * @returns {{ok: boolean, reason: string}|null} Success result or null to continue
 */
function _checkSmallValidHtml(output) {
  const visible = _visibleText(output);
  // why H1: test raw `output`, not `visible` — _visibleText strips all tags,
  // so the tag-structure regex can never match stripped text (dead-code before this fix).
  if (visible.length >= PARAGRAPH_MIN_CHARS && _HTML_TAG_REGEX.test(output)) {
    return { ok: true, reason: null };
  }
  return null;
}

/**
 * Rule 4c: Browser tier too-short check.
 * Browser tier + visible text length < 50 → too-short (unless selector).
 * Length NEVER fires alone — HTTP tiers are exempt (detector-leads rule).
 * why V3: 'auto' must be gated as browser-strict — autoEscalate may have
 * escalated to balanced/heavy and returned a near-empty browser render.
 * why V4: use _visibleText(payload).length for browser tiers — a browser-tier
 * challenge page can have large raw HTML but no visible content (JS shell/WAF).
 * @param {string} output - Raw output from fetch
 * @param {string} resolvedTier - 'browser' or 'http'
 * @param {string|undefined} selector - CSS selector if provided
 * @param {string} payload - Gated payload from _gatePayload
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkBrowserTooShort(output, resolvedTier, selector, payload) {
  if (
    resolvedTier === 'browser' &&
    _visibleText(payload).length < TOO_SHORT_THRESHOLD &&
    !selector
  ) {
    return { ok: false, reason: 'too-short' };
  }
  return null;
}

/**
 * Rule 5: No-prose output rejection at ANY tier.
 * imdb serves plain fetch a 202 with an empty body: 0 raw chars convert to
 * '# \n\n' and escaped at explicit HTTP tiers via the detector-leads
 * exemption. Heading markers stripped + whitespace collapsed → zero means
 * the page has no prose AT ALL (only a title survived). A 2-char 'OK' status
 * page still passes — there are words, just few.
 * @param {string} payload - Gated payload from _gatePayload
 * @param {string|undefined} selector - CSS selector if provided
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkNoProse(payload, selector) {
  if (!selector && payload.replace(/^#+\s*/gm, '').replace(/\s+/g, '').length === 0) {
    return { ok: false, reason: 'too-short' };
  }
  return null;
}

/**
 * Score converted output for content quality gates.
 * Runs AFTER formatOutput — the output is markdown/html/json, not raw HTML.
 * Every marker rule requires structural corroboration to avoid false-positives
 * on pages that QUOTE challenge text (e.g. Wikipedia articles about Cloudflare).
 * @param {string} output - final converted output
 * @param {{format?: string, tier?: string, selector?: string}} opts
 * @returns {{ok: boolean, reason: 'waf-challenge'|'captcha'|'login-wall'|'too-short'|null}}
 */
export function assessFinalOutput(output, opts = {}) {
  const { tier, selector, format } = opts;
  // why: gate the human-meaningful payload, not the format wrapper —
  // a JSON envelope is always >50 chars regardless of content
  const payload = _gatePayload(output, format);
  const poor = _isStructurallyPoor(payload);
  // Selector exemption: a .price selector legitimately yields 8 chars
  const lengthGate = !selector && poor;

  // Rule 1: WAF challenge detection
  const wafResult = _checkWafChallenge(output, lengthGate);
  if (wafResult) return wafResult;

  // Rule 2: Soft block detection
  const softBlockResult = _checkSoftBlock(output, lengthGate);
  if (softBlockResult) return softBlockResult;

  // Rule 3: Captcha and login-wall detection
  const captchaResult = _checkCaptchaLoginWall(output, lengthGate);
  if (captchaResult) return captchaResult;

  // Resolved tier used by Rules 3.5, 4, and 5 — 'auto' counts as browser-strict (V3)
  const resolvedTier =
    tier === 'balanced' || tier === 'heavy' || tier === 'auto' ? 'browser' : 'http';

  // Rule 3.5: Small-valid gate for HTTP tiers
  const httpGateResult = _checkSmallValidHttpGate(output, opts, payload);
  if (httpGateResult) return httpGateResult;

  // Rule 4a: Small-valid pages (JSON format)
  const jsonResult = _checkSmallValidJson(output);
  if (jsonResult) return jsonResult;

  // Rule 4b: Small-valid pages (HTML format)
  const htmlResult = _checkSmallValidHtml(output);
  if (htmlResult) return htmlResult;

  // Rule 4c: Browser tier too-short check
  const browserTooShortResult = _checkBrowserTooShort(output, resolvedTier, selector, payload);
  if (browserTooShortResult) return browserTooShortResult;

  // Rule 5: No-prose output rejection
  const noProseResult = _checkNoProse(payload, selector);
  if (noProseResult) return noProseResult;

  return { ok: true, reason: null };
}
