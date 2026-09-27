// SPDX-License-Identifier: MIT
// ─── CHALLENGE AUTO-RECOVERY ───────────────────────────────────────────────────
// Automatic challenge detection and recovery integrated with the auto-escalation
// pipeline. Handles CAPTCHA, Cloudflare challenges, cookie gates, and other
// soft blocks by attempting solver strategies and escalating tiers when needed.

import { detectCaptcha } from './captcha.mjs';
import { detectSoftBlock } from './quality.mjs';
import { detectWaf } from './waf.mjs';
import { assessContentQuality } from './quality.mjs';
import { attemptCaptchaSolve } from './captcha-solver.mjs';
import { handleCloudflareChallenge } from './turnstile.mjs';
import { PagehaulError, CONTENT_BLOCKED } from './errors.mjs';
import { redactUrl } from './ssrf.mjs';

/**
 * Challenge detection result with recovery metadata.
 * @typedef {Object} ChallengeDetection
 * @property {boolean} detected - Whether a challenge was detected
 * @property {string} type - Challenge type: 'captcha'|'cloudflare'|'cookie-gate'|'waf'|'login-wall'|'unknown'
 * @property {string} subtype - Specific subtype (e.g., 'Cloudflare Turnstile', 'reCAPTCHA')
 * @property {number} confidence - Detection confidence 0-1
 * @property {boolean} recoverable - Whether auto-recovery is possible
 * @property {string[]} recoveryStrategies - Available recovery strategies
 */

/**
 * Detects all challenge types in HTML content and returns recovery metadata.
 * @param {string} html - HTML content to analyze
 * @param {string} [tier] - Current tier (for tier-aware recovery decisions)
 * @returns {ChallengeDetection}
 */
export function detectChallenge(html, tier) {
  if (!html || typeof html !== 'string') {
    return {
      detected: false,
      type: null,
      subtype: null,
      confidence: 0,
      recoverable: false,
      recoveryStrategies: [],
    };
  }

  const lower = html.toLowerCase();

  // Check for CAPTCHA FIRST - this catches Turnstile, reCAPTCHA, hCaptcha
  // Must come before interstitial check because Turnstile fixture has cf-challenge-running
  const captcha = detectCaptcha(html);
  if (captcha.detected) {
    const isCloudflare = captcha.type === 'Cloudflare Turnstile';
    return {
      detected: true,
      type: 'captcha',
      subtype: captcha.type,
      confidence: isCloudflare ? 0.95 : 0.8,
      recoverable: isCloudflare || captcha.type === 'reCAPTCHA' || captcha.type === 'hCaptcha',
      recoveryStrategies: isCloudflare
        ? ['turnstile-solver', 'tier-escalation']
        : ['token-service-solver', 'tier-escalation'],
    };
  }

  // Check for Cloudflare interstitial (non-Turnstile challenge pages)
  // Only matches when there's a challenge form with cf_chl_opt (actual interstitial)
  const cfInterstitial = /challenge-stage|_cf_chl_opt/i.test(html);
  if (cfInterstitial) {
    return {
      detected: true,
      type: 'cloudflare',
      subtype: 'interstitial',
      confidence: 0.9,
      recoverable: true,
      recoveryStrategies: ['turnstile-solver', 'tier-escalation', 'bounded-retry'],
    };
  }

  // Check for cookie gate - specific patterns that indicate content blocking
  // (not generic cookie consent banners which are handled by cleanHtml)
  const isCookieGate =
    /cookies?\s+are\s+required|this\s+site\s+requires\s+cookies|enable\s+cookies/i.test(lower);
  if (isCookieGate) {
    return {
      detected: true,
      type: 'cookie-gate',
      subtype: 'cookie-required',
      confidence: 0.85,
      recoverable: true,
      recoveryStrategies: ['bounded-retry', 'tier-escalation'],
    };
  }

  // Check for WAF
  const waf = detectWaf(html);
  if (waf?.detected) {
    return {
      detected: true,
      type: 'waf',
      subtype: waf.vendor,
      confidence: 0.9,
      recoverable: tier !== 'heavy', // Can't recover if already on heaviest tier
      recoveryStrategies: tier === 'heavy' ? [] : ['tier-escalation', 'proxy-rotation'],
    };
  }

  // Check for soft blocks (generic challenge pages, AWS WAF, etc.)
  const softBlock = detectSoftBlock(html);
  if (softBlock.detected) {
    return {
      detected: true,
      type: 'soft-block',
      subtype: 'generic-challenge',
      confidence: 0.85,
      recoverable: true,
      recoveryStrategies: ['tier-escalation', 'proxy-rotation'],
    };
  }

  // Check for login walls
  const loginWall =
    /sign\s*in\s*to\s*(continue|view|access|read)|log\s*in\s*to\s*(continue|view|access|read)/i.test(
      html,
    );
  if (loginWall) {
    return {
      detected: true,
      type: 'login-wall',
      subtype: 'authentication-required',
      confidence: 0.9,
      recoverable: false, // Cannot auto-recover from login walls
      recoveryStrategies: [],
    };
  }

  // Check for quality issues that might indicate a challenge (fallback only)
  const quality = assessContentQuality(html);
  if (quality.captchaDetected) {
    return {
      detected: true,
      type: 'captcha',
      subtype: quality.captchaType || 'unknown',
      confidence: 0.8,
      recoverable: quality.captchaType === 'Cloudflare Turnstile',
      recoveryStrategies:
        quality.captchaType === 'Cloudflare Turnstile'
          ? ['turnstile-solver', 'tier-escalation']
          : ['tier-escalation'],
    };
  }

  return {
    detected: false,
    type: null,
    subtype: null,
    confidence: 0,
    recoverable: false,
    recoveryStrategies: [],
  };
}

/**
 * Recovery attempt result.
 * @typedef {Object} RecoveryResult
 * @property {boolean} success - Whether recovery succeeded
 * @property {string} strategy - Strategy that was attempted
 * @property {string} [content] - Recovered content (if successful)
 * @property {string} [reason] - Failure reason (if failed)
 * @property {boolean} shouldEscalate - Whether to escalate to next tier
 */

/**
 * Attempts to recover from a challenge using available strategies.
 * @param {Object} params - Recovery parameters
 * @param {import('patchright-core').Page} params.page - Playwright page (for browser-tier recovery)
 * @param {string} params.url - Original URL
 * @param {ChallengeDetection} params.challenge - Challenge detection result
 * @param {Object} [params.options] - Additional options
 * @param {Function} [params.options.log] - Logger function
 * @param {number} [params.options.maxAttempts=3] - Max recovery attempts
 * @param {number} [params.options.timeBudget=30000] - Total time budget in ms
 * @returns {Promise<RecoveryResult>}
 */
export async function attemptChallengeRecovery({ page, url, challenge, options = {} }) {
  const { log = () => {}, maxAttempts = 3, timeBudget = 30000 } = options;
  const startTime = Date.now();

  log(
    `[recovery] challenge detected: ${challenge.type}/${challenge.subtype} (confidence: ${challenge.confidence})`,
  );

  if (!challenge.recoverable) {
    log(`[recovery] challenge not recoverable, escalating tier`);
    return { success: false, strategy: 'none', reason: 'not recoverable', shouldEscalate: true };
  }

  for (const strategy of challenge.recoveryStrategies) {
    // Budget check
    if (Date.now() - startTime >= timeBudget) {
      log(`[recovery] time budget exhausted (${timeBudget}ms)`);
      break;
    }

    log(`[recovery] attempting strategy: ${strategy} (attempt 1/${maxAttempts})`);

    try {
      let result;
      switch (strategy) {
        case 'turnstile-solver':
          result = await _recoverViaTurnstile(page, url, {
            log,
            maxAttempts,
            timeBudget: timeBudget - (Date.now() - startTime),
          });
          break;
        case 'token-service-solver':
          result = await _recoverViaTokenService(page, url, challenge.subtype, { log });
          break;
        case 'bounded-retry':
          result = await _recoverViaBoundedRetry(page, url, {
            log,
            timeBudget: timeBudget - (Date.now() - startTime),
          });
          break;
        case 'tier-escalation':
          log(`[recovery] tier escalation requested`);
          return {
            success: false,
            strategy,
            reason: 'escalate to next tier',
            shouldEscalate: true,
          };
        case 'proxy-rotation':
          log(`[recovery] proxy rotation requested`);
          return { success: false, strategy, reason: 'rotate proxy', shouldEscalate: true };
        default:
          log(`[recovery] unknown strategy: ${strategy}`);
          continue;
      }

      if (result?.success) {
        log(`[recovery] strategy ${strategy} succeeded`);
        return { success: true, strategy, content: result.content, shouldEscalate: false };
      }

      log(`[recovery] strategy ${strategy} failed: ${result?.reason || 'unknown'}`);
    } catch (err) {
      log(`[recovery] strategy ${strategy} threw: ${err.message}`);
    }
  }

  log(`[recovery] all strategies exhausted, escalating tier`);
  return {
    success: false,
    strategy: 'exhausted',
    reason: 'all recovery strategies failed',
    shouldEscalate: true,
  };
}

/**
 * Recover via Cloudflare Turnstile solver (browser-tier only).
 */
async function _recoverViaTurnstile(page, url, options) {
  const { log, maxAttempts = 3, timeBudget = 30000 } = options;
  const startTime = Date.now();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (Date.now() - startTime >= timeBudget) break;

    try {
      const html = await handleCloudflareChallenge(page, url, {
        maxAttempts: 1, // We control the outer loop
        timeBudget: Math.min(10000, timeBudget - (Date.now() - startTime)),
        log,
      });

      // Verify recovery worked
      const quality = assessContentQuality(html);
      if (quality.qualityPassed && !quality.captchaDetected) {
        return { success: true, content: html };
      }

      log(
        `[recovery] turnstile solve attempted but quality check failed (score: ${quality.contentScore})`,
      );
    } catch (err) {
      log(`[recovery] turnstile solve error: ${err.message}`);
    }
  }

  return { success: false, reason: 'turnstile solver exhausted' };
}

/**
 * Recover via token service solver (reCAPTCHA/hCaptcha).
 */
async function _recoverViaTokenService(page, url, captchaType, options) {
  const { log } = options;

  try {
    const result = await attemptCaptchaSolve(page, captchaType, { pageurl: url, log });
    if (result.success) {
      // After token solve, we'd need to submit the token and reload
      // For now, return success and let the page continue
      const html = await page.content();
      const quality = assessContentQuality(html);
      if (quality.qualityPassed && !quality.captchaDetected) {
        return { success: true, content: html };
      }
      return { success: true, content: html }; // Token submitted, page may need reload
    }
    return { success: false, reason: result.reason };
  } catch (err) {
    return { success: false, reason: `token service error: ${err.message}` };
  }
}

/**
 * Recover via bounded retry (for cookie gates, transient issues).
 */
async function _recoverViaBoundedRetry(page, url, options) {
  const { timeBudget = 10000 } = options;

  try {
    // Wait for network idle to let cookies set
    await page
      .waitForLoadState('networkidle', { timeout: Math.min(3000, timeBudget) })
      .catch(() => {});

    // Re-navigate
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: Math.min(15000, timeBudget) });

    const html = await page.content();
    const quality = assessContentQuality(html);

    if (quality.qualityPassed && !quality.captchaDetected) {
      return { success: true, content: html };
    }

    // Check if it's still a cookie gate
    const challenge = detectChallenge(html);
    if (challenge.type === 'cookie-gate') {
      return { success: false, reason: 'cookie gate persists after retry' };
    }

    return { success: false, reason: 'bounded retry did not resolve challenge' };
  } catch (err) {
    return { success: false, reason: `bounded retry error: ${err.message}` };
  }
}

/**
 * Integration hook for engine.mjs autoEscalate.
 * Call this after a tier fetch to check for challenges and attempt recovery
 * before deciding to escalate.
 * @param {Object} params - Integration parameters
 * @param {string} params.html - HTML content from current tier
 * @param {string} params.tier - Current tier name
 * @param {string} params.url - URL being scraped
 * @param {import('patchright-core').Page} [params.page] - Page object (browser tiers only)
 * @param {Object} [params.options] - Options
 * @param {Function} [params.options.log] - Logger
 * @returns {Promise<{recovered: boolean, html?: string, shouldEscalate: boolean, reason?: string}>}
 */
export async function checkAndRecoverChallenge({ html, tier, url, page, options = {} }) {
  const { log = () => {} } = options;

  // Only attempt recovery on browser tiers (need Playwright page)
  const isBrowserTier = tier === 'balanced' || tier === 'heavy';
  if (!isBrowserTier || !page) {
    return {
      recovered: false,
      shouldEscalate: true,
      reason: 'HTTP tier - no browser for recovery',
    };
  }

  const challenge = detectChallenge(html, tier);
  if (!challenge.detected) {
    return { recovered: false, shouldEscalate: false };
  }

  log(`[recovery] ${challenge.type} detected on ${tier} tier for ${redactUrl(url)}`);

  // On heavy tier, CAPTCHA is final - refuse instead of returning garbage
  if (tier === 'heavy' && challenge.type === 'captcha') {
    throw new PagehaulError(
      CONTENT_BLOCKED,
      `captcha challenge (${challenge.subtype}) on heavy tier — refusing instead of returning the challenge page as content`,
      {
        suggestion:
          'already on heaviest tier — the site is blocking this client; retry later, use a proxy, or try a different URL',
      },
    );
  }

  const recovery = await attemptChallengeRecovery({ page, url, challenge, options });

  if (recovery.success && recovery.content) {
    // Verify the recovered content is actually good
    const quality = assessContentQuality(recovery.content);
    if (quality.qualityPassed && !quality.captchaDetected) {
      log(`[recovery] challenge recovered successfully on ${tier} tier`);
      return { recovered: true, html: recovery.content, shouldEscalate: false };
    }
    log(`[recovery] recovery claimed success but quality check failed`);
  }

  return {
    recovered: false,
    shouldEscalate: recovery.shouldEscalate,
    reason: recovery.reason,
    // why: `reason` is the strategy's control-flow prose ("escalate to next
    // tier"), which is useless in a user-facing refusal. Callers that turn
    // this into a CONTENT_BLOCKED error need to name what was actually
    // detected, so carry the detection through explicitly.
    challengeType: challenge.type,
    challengeSubtype: challenge.subtype,
  };
}

/**
 * Pre-flight challenge check - can be called before starting a scrape
 * to determine if a URL is likely to present challenges based on domain intel.
 * @param {string} _url - URL to check
 * @param {Object} [_domainIntel] - Domain intelligence from strategy-advisor
 * @returns {{likelyChallenged: boolean, expectedTypes: string[], recommendedTier: number}}
 */
export function preflightChallengeCheck(_url, _domainIntel = {}) {
  // ponytail: stub — conservative defaults until domain-intel records real
  // challenge history. Callers already treat a false return as "no preflight
  // signal", so the default is safe. Wire loadDomainIntel() in when
  // strategy-advisor starts persisting challenge outcomes per domain.
  return {
    likelyChallenged: false,
    expectedTypes: [],
    recommendedTier: 0, // Start at ultralight
  };
}
