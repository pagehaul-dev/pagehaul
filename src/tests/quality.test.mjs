// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLoginWall,
  detectCookieBanner,
  scoreContent,
  assessContentQuality,
} from '../lib/quality.mjs';
import { detectCaptcha } from '../lib/captcha.mjs';

// ─── Login Wall Detection ───────────────────────────────────────────────────

describe('detectLoginWall', () => {
  it('detects "sign in to continue"', () => {
    assert.ok(detectLoginWall('<div>Please sign in to continue reading this article</div>'));
  });

  it('detects "members only"', () => {
    assert.ok(detectLoginWall('<p>This content is members only.</p>'));
  });

  it('detects captcha pages', () => {
    assert.ok(detectLoginWall('<div>Please complete the captcha to verify you are human</div>'));
  });

  it('detects "subscribe to read"', () => {
    assert.ok(detectLoginWall('<h2>Subscribe to read this article</h2>'));
  });

  it('returns false for normal content', () => {
    assert.ok(
      !detectLoginWall(
        '<html><body><h1>Hello World</h1><p>This is normal content.</p></body></html>',
      ),
    );
  });

  it('strips scripts before checking (no false positive from attributes)', () => {
    assert.ok(
      !detectLoginWall('<script>var signInButton = true;</script><body>Normal content</body>'),
    );
  });
});

describe('detectCookieBanner', () => {
  it('detects OneTrust banner', () => {
    assert.ok(detectCookieBanner('<div id="onetrust-banner-sdk">Accept cookies</div>'));
  });

  it('detects CookieBot dialog', () => {
    assert.ok(detectCookieBanner('<div id="CybotCookiebotDialog">We use cookies</div>'));
  });

  it('detects Osano consent', () => {
    assert.ok(detectCookieBanner('<div id="osano-cm-dialog">Cookie consent</div>'));
  });

  it('detects TrustArc tracker', () => {
    assert.ok(detectCookieBanner('<div id="truste-consent-track">Privacy settings</div>'));
  });

  it('detects Quantcast Choice', () => {
    assert.ok(detectCookieBanner('<div class="qc-cmp2-container">Consent</div>'));
  });

  it('detects Didomi', () => {
    assert.ok(detectCookieBanner('<div id="didomi-host">Cookie notice</div>'));
  });

  it('detects Complianz', () => {
    assert.ok(detectCookieBanner('<div id="cmplz-cookiebanner-container">Accept</div>'));
  });

  it('returns false for normal page content', () => {
    assert.ok(!detectCookieBanner('<html><body><p>Real article content</p></body></html>'));
  });

  it('returns false for empty input', () => {
    assert.ok(!detectCookieBanner(''));
  });
});

// ─── Content Scoring ────────────────────────────────────────────────────────

describe('scoreContent', () => {
  it('scores article-like HTML high', () => {
    const article = `<html><body>
      <h1>How to Build a Web Scraper</h1>
      <p>Web scraping is the process of extracting data from websites.
      It involves fetching HTML content and parsing it to extract useful information.
      Modern scrapers use headless browsers to handle JavaScript-rendered pages.
      The extracted data can be used for research, monitoring, and automation.
      This comprehensive guide covers everything from basic HTTP requests
      to advanced browser automation techniques.</p>
      <a href="/home">Home</a>
      <a href="/about">About</a>
    </body></html>`;
    const score = scoreContent(article);
    assert.ok(score >= 40, `Expected score >= 40, got ${score}`);
  });

  it('scores nav-heavy HTML low', () => {
    const nav = `<html><body>
      <nav><a href="/a">A</a><a href="/b">B</a><a href="/c">C</a><a href="/d">D</a></nav>
      <a href="/link1">Link 1</a><a href="/link2">Link 2</a><a href="/link3">Link 3</a>
    </body></html>`;
    const score = scoreContent(nav);
    assert.ok(score < 40, `Expected score < 40, got ${score}`);
  });

  it('returns 0 for empty body', () => {
    assert.equal(scoreContent('<html><body></body></html>'), 0);
  });
});

// ─── Content Quality Assessment ─────────────────────────────────────────────

describe('assessContentQuality', () => {
  it('passes quality gate for real article content', () => {
    const html = `<!DOCTYPE html><html><body>
      <h1>Article Title</h1>
      <p>This is a substantial article with multiple paragraphs of real content.
      Web scraping is a technique used to extract data from websites programmatically.
      It involves making HTTP requests and parsing the HTML response.
      Many legitimate use cases exist for web scraping, including research and monitoring.
      The extracted data helps businesses make informed decisions.
      Modern web scraping frameworks handle JavaScript rendering, anti-bot measures,
      and rate limiting automatically. This makes it much easier for developers
      to collect data from modern web applications without writing boilerplate.</p>
      <a href="/home">Home</a>
      <a href="/about">About</a>
    </body></html>`;
    const result = assessContentQuality(html);
    assert.ok(result.qualityPassed, 'Should pass quality gate');
    assert.ok(result.hasDoctype);
    assert.ok(result.hasHtmlTag);
    assert.ok(!result.loginWall);
  });

  it('fails quality gate for login wall content', () => {
    const html = '<html><body><h1>Please sign in to continue</h1></body></html>';
    const result = assessContentQuality(html);
    assert.ok(!result.qualityPassed, 'Should fail quality gate');
    assert.ok(result.loginWall);
  });

  it('detects empty body', () => {
    const html = '<html><body></body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.hasEmptyBody);
    assert.ok(!result.qualityPassed);
  });

  it('detects likely SPA patterns', () => {
    const html =
      '<!DOCTYPE html><html><body><div id="app"></div><script type="module">...</script></body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.likelySPA);
  });

  it('detects broken content (no doctype, no html tag, short)', () => {
    const html = '<div>Hello</div>';
    const result = assessContentQuality(html);
    assert.ok(result.likelyBroken);
  });
});

// ─── CAPTCHA Detection ───────────────────────────────────────────────────────

describe('detectCaptcha', () => {
  it('detects reCAPTCHA', () => {
    const r = detectCaptcha('<div class="g-recaptcha"></div>');
    assert.ok(r.detected);
    assert.equal(r.type, 'reCAPTCHA');
  });

  it('detects hCaptcha', () => {
    const r = detectCaptcha('<iframe src="https://hcaptcha.com/..."></iframe>');
    assert.ok(r.detected);
    assert.equal(r.type, 'hCaptcha');
  });

  it('detects Cloudflare Turnstile', () => {
    const r = detectCaptcha('<div class="cf-turnstile"></div>');
    assert.ok(r.detected);
    assert.equal(r.type, 'Cloudflare Turnstile');
  });

  it('detects generic CAPTCHA keywords', () => {
    const r = detectCaptcha('<p>Verify you are a human</p>');
    assert.ok(r.detected);
    assert.equal(r.type, 'Generic CAPTCHA');
  });

  it('returns no detection for normal HTML', () => {
    const r = detectCaptcha('<html><body><p>Normal content</p></body></html>');
    assert.ok(!r.detected);
    assert.equal(r.type, null);
  });

  it('returns no detection for empty/null input', () => {
    assert.ok(!detectCaptcha(null).detected);
    assert.ok(!detectCaptcha('').detected);
  });
});

// ─── CAPTCHA Detection via assessContentQuality ─────────────────────────────

describe('assessContentQuality (CAPTCHA)', () => {
  it('detects CAPTCHA in quality assessment', () => {
    const html =
      '<html><body><div class="g-recaptcha"></div><p>Please verify you are human</p></body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.captchaDetected);
    assert.equal(result.captchaType, 'reCAPTCHA');
    assert.ok(!result.qualityPassed);
  });

  it('returns captchaDetected: false for normal content', () => {
    const html =
      '<!DOCTYPE html><html><body><p>Normal article content with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.ok(!result.captchaDetected);
    assert.equal(result.captchaType, null);
  });
});
