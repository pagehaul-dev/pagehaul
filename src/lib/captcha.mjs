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
    // Only match actual Turnstile script/iframe/widget patterns, NOT the
    // challenge-platform URL which appears in Cloudflare interstitial form actions.
    // Cf. interstitial fixture: action="/cdn-cgi/challenge-platform/h/g"
    // Dropped third alternation: data-sitekey.*cf-turnstile is subsumed by the
    // leading cf-turnstile branch, and its unbounded .* backtracked
    // quadratically on repeated data-sitekey tokens without cf-turnstile.
    test: (html) => /cf-turnstile|challenges\.cloudflare\.com\/turnstile/i.test(html),
  },
  {
    name: 'Generic CAPTCHA',
    test: (html) =>
      /captcha|verify you are (a )?human|prove you.{0,10}human|bot.?check/i.test(html),
  },
];

// Strip <script> and <style> interiors to avoid false positives from
// config blobs, module names, and inline code (F15: MediaWiki wgConfirmEdit).
// Preserve src attribute URLs so external captcha framework detection
// (reCAPTCHA api.js, hCaptcha CDN) still works through the visible layer.
function _stripScripts(html) {
  return html
    .replace(
      /<script\b[^>]*\bsrc=["']([^"']*)["'][^>]*>[\s\S]*?<\/script>/gi,
      (match, src) => ` ${src} `,
    )
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
}

/**
 * Detect CAPTCHA or bot-challenge pages in HTML content.
 * Checks VISIBLE text (scripts/styles stripped) for known CAPTCHA frameworks
 * and keywords — avoids false positives from script-interior module names.
 * @param {string} html - Raw HTML to check
 * @returns {{ detected: boolean, type: string|null }} Detection result
 */
export function detectCaptcha(html) {
  if (!html || typeof html !== 'string') return { detected: false, type: null };
  const visible = _stripScripts(html);
  for (const pattern of PATTERNS) {
    if (pattern.test(visible)) return { detected: true, type: pattern.name };
  }
  return { detected: false, type: null };
}
