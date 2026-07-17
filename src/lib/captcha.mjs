// SPDX-License-Identifier: MIT
// ─── CAPTCHA / CHALLENGE DETECTION ───────────────────────────────────────────
// Detects common CAPTCHA and bot-challenge systems in HTML content.
// Reports what was found — does NOT attempt to solve (that requires paid services).
// Used by auto-mode to fail explicitly instead of returning garbage content.

/**
 * CAPTCHA detection patterns — ordered from most specific to most generic.
 * Each pattern has a name (for reporting) and a test function.
 * @type {Array<{name: string, test: function(string): boolean}>}
 */
const PATTERNS = [
  {
    name: 'reCAPTCHA',
    test: (html) => /g-recaptcha|recaptcha\/api\.js|google\.com\/recaptcha/i.test(html),
  },
  {
    name: 'hCaptcha',
    test: (html) => /h-captcha|hcaptcha\.com/i.test(html),
  },
  {
    name: 'Cloudflare Turnstile',
    test: (html) => /cf-turnstile|challenges\.cloudflare\.com|challenge-platform/i.test(html),
  },
  {
    name: 'Generic CAPTCHA',
    test: (html) =>
      /captcha|verify you are (a )?human|prove you.{0,10}human|bot.?check/i.test(html),
  },
];

/**
 * Detect CAPTCHA or bot-challenge pages in HTML content.
 * Checks raw HTML (including script tags) for known CAPTCHA frameworks and keywords.
 * @param {string} html - Raw HTML to check
 * @returns {{ detected: boolean, type: string|null }} Detection result
 */
export function detectCaptcha(html) {
  if (!html || typeof html !== 'string') return { detected: false, type: null };
  for (const pattern of PATTERNS) {
    if (pattern.test(html)) return { detected: true, type: pattern.name };
  }
  return { detected: false, type: null };
}
