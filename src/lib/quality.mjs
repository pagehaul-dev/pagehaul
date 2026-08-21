// SPDX-License-Identifier: MIT
// ─── CONTENT QUALITY ASSESSMENT ──────────────────────────────────────────────
// Determines whether scraped HTML contains real content or is broken/SPA/paywalled.
// Used by auto-mode to decide whether to escalate tiers.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// ponytail: lazy cheerio — ~5MB saved on import, loaded on first use
let _cheerio = null;
function _getCheerio() {
  return _cheerio || (_cheerio = require('cheerio'));
}
import { detectCaptcha } from './captcha.mjs';

const MIN_VALID_HTML_LENGTH = 500;

const SPA_PATTERNS = [
  /id="[^"]*app[^"]*"/i,
  /id="[^"]*root[^"]*"/i,
  /<script[^>]+type="module"/,
  /data-reactroot/i,
  /ng-app/i,
  /ng-version/i,
  /wp-content/i,
  /__NEXT_DATA__/i,
  /__NUXT__/i,
];

const LOGIN_WALL_PATTERNS = [
  /sign\s*in\s*to\s*(continue|view|access|read)/i,
  /log\s*in\s*to\s*(continue|view|access|read)/i,
  /please\s*(log|sign)\s*in/i,
  /member[s']?\s*(only|content|area)/i,
  /subscribe\s*to\s*(read|continue|view)/i,
  /captcha|recaptcha|verify\s*you\s*are\s*a?\s*human/i,
  /access\s*denied.*log\s*in/i,
];

// why: raw HTML attribute values (no CSS #/. prefixes) for fixed-string matching.
// Each pattern targets the id or class attribute value in the actual HTML source.
const COOKIE_BANNER_MARKERS = [
  'onetrust-banner-sdk', // OneTrust
  'cybotcookiebotdialog', // CookieBot (case-insensitive via toLowerCase)
  'osano-cm-dialog', // Osano
  'truste-consent-track', // TrustArc
  'qc-cmp2-container', // Quantcast Choice
  'didomi-host', // Didomi
  'cmplz-cookiebanner-container', // Complianz
  'cc-window', // Cookie Consent by Insites
  'cookie-law-info-bar', // Cookie Law Info
];

/**
 * Detect login walls, captchas, and paywalls in HTML content.
 * Strips scripts before checking to avoid false positives from attribute values.
 * @param {string} html - Raw HTML to check
 * @returns {boolean} True if a login/paywall pattern is detected
 */
export function detectLoginWall(html) {
  // Strip tags/scripts to avoid false positives from attributes/metadata
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]*>/g, ' ');
  return LOGIN_WALL_PATTERNS.some((p) => p.test(text));
}

/**
 * Detect cookie consent banners from known CMP providers.
 * Uses fixed-string selector matching (fast, no regex needed).
 * @param {string} html - Raw HTML to check
 * @returns {boolean} True if a cookie consent banner is detected
 */
export function detectCookieBanner(html) {
  const lower = html.toLowerCase();
  return COOKIE_BANNER_MARKERS.some((marker) => lower.includes(marker));
}

/**
 * Score HTML content quality (0–100).
 * Uses text-to-link ratio (70%) and content length (30%) to distinguish
 * real articles from nav-heavy/boilerplate pages.
 * @param {string} html - Raw HTML to score
 * @returns {number} Quality score 0–100 (40+ = real content)
 */
export function scoreContent(html) {
  const $ = _getCheerio().load(html);
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  const linkText = $('a').text().replace(/\s+/g, ' ').trim();
  const contentTextLen = bodyText.length > linkText.length ? bodyText.length - linkText.length : 0;
  const ratio = bodyText.length > 0 ? contentTextLen / bodyText.length : 0;
  const lengthScore = Math.min(bodyText.length / 500, 1);
  // why: 70/30 split — link-to-text ratio catches nav-heavy pages (ratio=0),
  // length bonus ensures short-but-real pages still pass. 40 threshold is
  // empirical: below 40 = mostly boilerplate/nav, above = actual article text.
  return Math.round(ratio * 70 + lengthScore * 30);
}

/**
 * Full quality assessment of scraped HTML.
 * Combines structural checks (doctype, html/body tags), login wall detection,
 * SPA pattern matching, content scoring, and broken content detection.
 * Used by auto-mode to decide whether to escalate tiers.
 * @param {string} html - Raw HTML from a fetch tier
 * @returns {Object} Assessment with qualityPassed, loginWall, likelySPA, contentScore, etc.
 */
export function assessContentQuality(html) {
  const length = html.length;
  const lower = html.toLowerCase();
  const hasDoctype = lower.includes('<!doctype');
  const hasHtmlTag = lower.includes('<html');
  const hasBodyTag = lower.includes('<body');
  const hasRealContent = length > MIN_VALID_HTML_LENGTH;
  const hasSpaPattern = SPA_PATTERNS.some((p) => p.test(html));
  const hasEmptyBody = /<body[^>]*>\s*<\/body>/i.test(html);
  const loginWall = detectLoginWall(html);
  const captcha = detectCaptcha(html);
  const cookieBanner = detectCookieBanner(html);
  const contentScore = hasRealContent ? scoreContent(html) : 0;

  return {
    length,
    hasDoctype,
    hasHtmlTag,
    hasBodyTag,
    hasRealContent,
    hasSpaPattern,
    hasEmptyBody,
    loginWall,
    captchaDetected: captcha.detected,
    captchaType: captcha.type,
    cookieBannerDetected: cookieBanner,
    contentScore,
    likelyBroken: !hasDoctype && !hasHtmlTag && !hasRealContent,
    likelySPA: hasSpaPattern || (hasEmptyBody && !hasRealContent),
    // why: cookie banner does NOT auto-escalate — browser won't help (needs JS click).
    // cheerio post-processing in cleanHtml() handles removal.
    qualityPassed: contentScore >= 40 && !loginWall && !hasEmptyBody && !captcha.detected,
  };
}
