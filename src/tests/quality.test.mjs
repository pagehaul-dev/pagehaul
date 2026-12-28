// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLoginWall,
  detectCookieBanner,
  scoreContent,
  assessContentQuality,
  detectPaywallType,
  detectInfiniteScroll,
  detectWebComponents,
  detectSoftBlock,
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

// ─── Paywall Detection ────────────────────────────────────────────────────────

describe('detectPaywallType', () => {
  const CASES = [
    // metered
    {
      name: 'metered: articles remaining',
      html: '<p>You have 3 articles remaining this month</p>',
      expected: 'metered',
    },
    {
      name: 'metered: free articles left',
      html: '<p>2 free articles left</p>',
      expected: 'metered',
    },
    {
      name: 'metered: you have read X articles',
      html: "<p>You've read 5 articles this month</p>",
      expected: 'metered',
    },
    {
      name: 'metered: metered paywall',
      html: '<div class="metered-paywall">Content locked</div>',
      expected: 'metered',
    },

    // hard
    {
      name: 'hard: subscribe to continue',
      html: '<p>Subscribe to continue reading</p>',
      expected: 'hard',
    },
    {
      name: 'hard: subscription required',
      html: '<div>Subscription required</div>',
      expected: 'hard',
    },
    { name: 'hard: paywall', html: '<div class="paywall">Premium content</div>', expected: 'hard' },
    { name: 'hard: premium content', html: '<p>This is premium content</p>', expected: 'hard' },
    { name: 'hard: subscriber only', html: '<p>Subscriber only article</p>', expected: 'hard' },
    { name: 'hard: member exclusive', html: '<p>Member exclusive content</p>', expected: 'hard' },
    {
      name: 'hard: unlock this article',
      html: '<button>Unlock this article</button>',
      expected: 'hard',
    },

    // lead-gen
    {
      name: 'lead-gen: enter email',
      html: '<p>Enter your email to continue</p>',
      expected: 'lead-gen',
    },
    {
      name: 'lead-gen: email address to read',
      html: '<input placeholder="Email address to read">',
      expected: 'lead-gen',
    },
    {
      name: 'lead-gen: sign up to read',
      html: '<p>Sign up to read this article</p>',
      expected: 'lead-gen',
    },
    {
      name: 'lead-gen: create account to read',
      html: '<p>Create an account to read</p>',
      expected: 'lead-gen',
    },
    {
      name: 'lead-gen: register to continue',
      html: '<p>Register to continue reading</p>',
      expected: 'lead-gen',
    },

    // none
    {
      name: 'none: normal content',
      html: '<html><body><h1>Article</h1><p>Normal content here</p></body></html>',
      expected: 'none',
    },
    { name: 'none: empty', html: '', expected: 'none' },
  ];

  for (const tc of CASES) {
    it(`detects ${tc.name}`, () => {
      assert.equal(detectPaywallType(tc.html), tc.expected, `Failed for: ${tc.name}`);
    });
  }
});

// ─── Infinite Scroll Detection ────────────────────────────────────────────────

describe('detectInfiniteScroll', () => {
  const CASES = [
    {
      name: 'intersection observer',
      html: '<script>new IntersectionObserver(...)</script>',
      expected: true,
    },
    {
      name: 'data-infinite-scroll',
      html: '<div data-infinite-scroll="true">Content</div>',
      expected: true,
    },
    {
      name: 'infinite scroll class',
      html: '<div class="infinite-scroll">Items</div>',
      expected: true,
    },
    { name: 'load more', html: '<button>Load more</button>', expected: true },
    { name: 'endless scroll', html: '<div class="endless-scroll">Feed</div>', expected: true },
    {
      name: 'virtual scroller react-window',
      html: '<script>import { FixedSizeList } from "react-window"</script>',
      expected: true,
    },
    {
      name: 'virtual scroller react-virtualized',
      html: '<script>import { List } from "react-virtualized"</script>',
      expected: true,
    },
    {
      name: 'virtual scroller vue',
      html: '<script>import VueVirtualScroller from "vue-virtual-scroller"</script>',
      expected: true,
    },
    {
      name: 'normal page',
      html: '<html><body><p>Normal article content</p></body></html>',
      expected: false,
    },
    { name: 'empty', html: '', expected: false },
  ];

  for (const tc of CASES) {
    it(`detects ${tc.name}`, () => {
      assert.equal(detectInfiniteScroll(tc.html), tc.expected, `Failed for: ${tc.name}`);
    });
  }
});

// ─── Web Component Detection ──────────────────────────────────────────────────

describe('detectWebComponents', () => {
  const CASES = [
    {
      name: 'customElements.define',
      html: '<script>customElements.define("my-el", MyEl)</script>',
      expected: true,
    },
    {
      name: 'shadowRoot',
      html: '<script>element.attachShadow({mode: "open"})</script>',
      expected: true,
    },
    {
      name: 'attachShadow',
      html: '<script>this.attachShadow({mode: "open"})</script>',
      expected: true,
    },
    {
      name: 'lit- prefix',
      html: '<script>import { LitElement } from "lit-element"</script>',
      expected: true,
    },
    {
      name: 'stencil- prefix',
      html: '<script>import { Component } from "@stencil/core"</script>',
      expected: true,
    },
    {
      name: 'hybrids- prefix',
      html: '<script>import { define } from "hybrids"</script>',
      expected: true,
    },
    {
      name: 'polymer- prefix',
      html: '<script>import { PolymerElement } from "@polymer/polymer"</script>',
      expected: true,
    },
    { name: 'custom element tag', html: '<my-custom-element></my-custom-element>', expected: true },
    { name: 'another custom tag', html: '<foo-bar>Content</foo-bar>', expected: true },
    {
      name: 'normal page',
      html: '<html><body><p>Normal article content</p></body></html>',
      expected: false,
    },
    { name: 'empty', html: '', expected: false },
  ];

  for (const tc of CASES) {
    it(`detects ${tc.name}`, () => {
      assert.equal(detectWebComponents(tc.html), tc.expected, `Failed for: ${tc.name}`);
    });
  }
});

// ─── Soft Block Detection ─────────────────────────────────────────────────────

describe('detectSoftBlock', () => {
  it('detects image-less wall-of-text (no structure, long words)', () => {
    const garbled =
      '<html><body>' + 'aaaaaaaaaaaa bbbbbbbbbbbb cccccccccccc '.repeat(200) + '</body></html>';
    const result = detectSoftBlock(garbled);
    assert.ok(result.detected, 'image-less garbled wall-of-text must be soft-block');
    assert.ok(result.reason?.includes('wall-of-text'));
  });

  it('does not false-positive on CJK/no-space image-less article', () => {
    const cjk =
      '<html><body>' +
      'これはサンプルテキストです。これは日本語の記事です。'.repeat(200) +
      '</body></html>';
    const result = detectSoftBlock(cjk);
    assert.ok(!result.detected, 'no-space CJK article must not be flagged as soft-block');
  });

  it('does not false-positive on CJK page with short ASCII word and spaces', () => {
    const cjk = 'これはサンプルテキストです。これは日本語の記事です。'.repeat(150);
    const html =
      '<html><body>' + cjk + ' Check the new iPhone model today. ' + cjk + '</body></html>';
    const result = detectSoftBlock(html);
    assert.ok(
      !result.detected,
      'CJK page with short ASCII word must not be flagged as wall-of-text',
    );
  });

  it('does not false-positive on benign image-less structured page', () => {
    const page =
      '<html><body><h1>Title</h1><p>Real paragraph content here with enough words to be a normal article but without images.</p></body></html>';
    const result = detectSoftBlock(page);
    assert.ok(!result.detected, 'benign structured page must not be soft-block');
  });

  it('still detects challenge markers without images (Check 1)', () => {
    const result = detectSoftBlock(
      '<html><body><p>Please wait while we are checking your browser...</p></body></html>',
    );
    assert.ok(result.detected, 'challenge marker must be detected regardless of images');
  });
});

// ─── Content Scoring ──────────────────────────────────────────────────────────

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

// ─── Content Quality Assessment ──────────────────────────────────────────────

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

  it('still detects exact SPA mount ids app/root/__next/__nuxt', () => {
    for (const mount of ['app', 'root', '__next', '__nuxt']) {
      const html = `<!DOCTYPE html><html><body><div id="${mount}"></div><script type="module">import x from "./x.js"</script></body></html>`;
      const result = assessContentQuality(html);
      assert.ok(result.likelySPA, `id="${mount}" must be detected as SPA`);
    }
  });

  it('does not flag WordPress wp-content as SPA (SSR, not SPA)', () => {
    const html =
      '<!DOCTYPE html><html><body><div class="wp-content"><p>Real article content here with enough text to pass the quality score threshold and some more words to make it a real page.</p></div></body></html>';
    const result = assessContentQuality(html);
    assert.ok(!result.likelySPA, 'wp-content must not be treated as an SPA pattern');
  });

  it('does not flag ids containing "app" as SPA (wrapper/application/apple-pay)', () => {
    const html =
      '<!DOCTYPE html><html><body><div id="wrapper"><p>Real article content here with enough text to pass the quality score threshold and some more words to make it a real page.</p></div><div id="apple-pay">Pay</div><p>More article content with enough text to pass the quality score threshold here.</p></body></html>';
    const result = assessContentQuality(html);
    assert.ok(!result.likelySPA, 'ids containing "app" must not be treated as SPA');
  });

  it('detects broken content (no doctype, no html tag, short)', () => {
    const html = '<div>Hello</div>';
    const result = assessContentQuality(html);
    assert.ok(result.likelyBroken);
  });

  it('detects genuinely unclosed tags as likelyBroken', () => {
    const html =
      '<!DOCTYPE html><html><body>' +
      '<li>One<li>Two<li>Three<li>Four<li>Five<li>Six<li>Seven<li>Eight<li>Nine<li>Ten<li>Eleven<li>Twelve' +
      '<p>Real paragraph content with enough text to exceed the real-content length floor and provide structure.</p>' +
      '</body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.likelyBroken, '12 unclosed li tags must mark likelyBroken');
  });

  it('does not false-positive on <link>/<track>/<thead> lookalike tags', () => {
    const html =
      '<!DOCTYPE html><html><body>' +
      '<link rel="stylesheet">'.repeat(12) +
      '<track>'.repeat(12) +
      '<p>Real paragraph content with enough text to exceed the real-content length floor and provide structure.</p>' +
      '</body></html>';
    const result = assessContentQuality(html);
    assert.ok(!result.likelyBroken, 'lookalike tags must not count as unclosed');
  });

  it('counts attribute-bearing <p class="..."> as opened tags', () => {
    const html =
      '<!DOCTYPE html><html><body>' +
      '<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed<p class="lead">Unclosed' +
      '<p>Real paragraph content with enough text to exceed the real-content length floor.</p>' +
      '</body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.likelyBroken, 'attribute-bearing unclosed p tags must mark likelyBroken');
  });

  it('does not flag properly-closed <p class="..."> as malformed', () => {
    const html =
      '<!DOCTYPE html><html><body>' +
      '<p class="lead">Real paragraph content with enough text to exceed the real-content length floor and provide structure.</p>' +
      '</body></html>';
    const result = assessContentQuality(html);
    assert.ok(
      !result.likelyBroken,
      'properly-closed paragraph with attribute must not be malformed',
    );
  });

  // ─── New enhanced fields ───────────────────────────────────────────────────

  it('detects metered paywall in assessment', () => {
    const html =
      '<!DOCTYPE html><html><body><p>You have 3 articles remaining this month</p><p>Article content here with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.equal(result.paywallType, 'metered');
  });

  it('detects hard paywall in assessment', () => {
    const html =
      '<!DOCTYPE html><html><body><p>Subscribe to continue reading</p><p>Article content here with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.equal(result.paywallType, 'hard');
  });

  it('detects lead-gen paywall in assessment', () => {
    const html =
      '<!DOCTYPE html><html><body><p>Enter your email to continue reading</p><p>Article content here with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.equal(result.paywallType, 'lead-gen');
  });

  it('detects no paywall in normal content', () => {
    const html =
      '<!DOCTYPE html><html><body><h1>Article</h1><p>Normal article content with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.equal(result.paywallType, 'none');
  });

  it('detects infinite scroll in assessment', () => {
    const html =
      '<!DOCTYPE html><html><body><div data-infinite-scroll="true"><p>Content that loads more</p></div><p>More article content with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.infiniteScroll);
  });

  it('detects web components in assessment', () => {
    const html =
      '<!DOCTYPE html><html><body><my-custom-element></my-custom-element><p>Article content with enough text to pass the quality score threshold.</p></body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.webComponents);
  });

  it('computes table density', () => {
    const html = `<!DOCTYPE html><html><body>
      <table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>
      <p>Article content with enough text to pass the quality score threshold and some more text here.</p>
    </body></html>`;
    const result = assessContentQuality(html);
    assert.ok(result.tableDensity > 0);
    assert.ok(result.structuralRichness.hasTables);
  });

  it('computes code density', () => {
    const html = `<!DOCTYPE html><html><body>
      <pre><code>function hello() { return "world"; }</code></pre>
      <p>Article content with enough text to pass the quality score threshold and some more text here.</p>
    </body></html>`;
    const result = assessContentQuality(html);
    assert.ok(result.codeDensity > 0);
    assert.ok(result.structuralRichness.hasCodeBlocks);
  });

  it('computes structural richness', () => {
    const html = `<!DOCTYPE html><html><body>
      <h1>Main Title</h1>
      <h2>Section</h2>
      <h3>Subsection</h3>
      <table><tr><td>Data</td></tr></table>
      <pre><code>code</code></pre>
      <cite>Reference</cite>
      <p>Article content with enough text to pass the quality score threshold and some more text here.</p>
    </body></html>`;
    const result = assessContentQuality(html);
    assert.ok(result.structuralRichness.hasTables);
    assert.ok(result.structuralRichness.hasCodeBlocks);
    assert.ok(result.structuralRichness.hasCitations);
    assert.equal(result.structuralRichness.headingDepth, 3);
  });

  it('computes extraction confidence for normal article', () => {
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
    assert.ok(
      result.extractionConfidence > 0.3,
      `Expected confidence > 0.3, got ${result.extractionConfidence}`,
    );
    assert.ok(result.extractionConfidence <= 1);
  });

  it('lowers extraction confidence for paywall', () => {
    const html = `<!DOCTYPE html><html><body>
      <h1>Article Title</h1>
      <p>Subscribe to continue reading this premium article.</p>
      <p>Some content here but paywall blocks it.</p>
    </body></html>`;
    const result = assessContentQuality(html);
    assert.ok(
      result.extractionConfidence < 0.5,
      `Expected confidence < 0.5 for paywall, got ${result.extractionConfidence}`,
    );
  });

  it('lowers extraction confidence for login wall', () => {
    const html = '<!DOCTYPE html><html><body><h1>Please sign in to continue</h1></body></html>';
    const result = assessContentQuality(html);
    assert.ok(
      result.extractionConfidence < 0.3,
      `Expected confidence < 0.3 for login wall, got ${result.extractionConfidence}`,
    );
  });

  it('lowers extraction confidence for soft block', () => {
    const html =
      '<!DOCTYPE html><html><body><p>Please wait while we are checking your browser...</p></body></html>';
    const result = assessContentQuality(html);
    assert.ok(result.softBlockDetected);
    assert.ok(
      result.extractionConfidence < 0.3,
      `Expected confidence < 0.3 for soft block, got ${result.extractionConfidence}`,
    );
  });
});

// ─── CAPTCHA Detection ────────────────────────────────────────────────────────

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

// ─── CAPTCHA Detection via assessContentQuality ──────────────────────────────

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
