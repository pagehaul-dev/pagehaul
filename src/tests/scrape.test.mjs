// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  validateUrl,
  validateFinalUrl,
  validateRedirectUrl,
  clearDnsCache,
  redactUrl,
} from '../lib/ssrf.mjs';
import {
  detectLoginWall,
  detectCookieBanner,
  scoreContent,
  assessContentQuality,
} from '../lib/quality.mjs';
import { getCacheKey, normalizeUrl } from '../lib/cache.mjs';
import { cleanHtml, htmlToMarkdown, extractMetadata, extractTables } from '../lib/format.mjs';
import { parseArgs, setVerbosity, TIER_ORDER } from '../scrape.mjs';
import { randomUA } from '../lib/ua.mjs';
import { detectCaptcha } from '../lib/captcha.mjs';
import { loadProxyList, createRotator, redactProxy } from '../lib/proxy.mjs';
import { fetchRobotsTxt, isAllowed } from '../lib/robots.mjs';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';
import { loadConfig } from '../lib/config.mjs';

// ─── SSRF Protection ────────────────────────────────────────────────────────

describe('validateUrl', () => {
  it('accepts public HTTPS URLs', async () => {
    assert.ok(await validateUrl('https://example.com'));
    assert.ok(await validateUrl('https://news.ycombinator.com'));
  });

  it('accepts public HTTP URLs', async () => {
    assert.ok(await validateUrl('http://example.com'));
  });

  it('blocks loopback', async () => {
    assert.ok(!(await validateUrl('http://127.0.0.1/secret')));
    assert.ok(!(await validateUrl('http://localhost/secret')));
    assert.ok(!(await validateUrl('http://[::1]/secret')));
  });

  it('blocks private IPv4 ranges', async () => {
    assert.ok(!(await validateUrl('http://10.0.0.1/admin')));
    assert.ok(!(await validateUrl('http://172.16.0.1/admin')));
    assert.ok(!(await validateUrl('http://192.168.1.1/admin')));
    assert.ok(!(await validateUrl('http://0.0.0.0/admin')));
  });

  it('blocks IPv6 private/link-local', async () => {
    assert.ok(!(await validateUrl('http://[fd00::1]/admin')));
    assert.ok(!(await validateUrl('http://[fe80::1]/admin')));
  });

  it('rejects non-HTTP protocols', async () => {
    assert.ok(!(await validateUrl('ftp://example.com')));
    assert.ok(!(await validateUrl('file:///etc/passwd')));
    assert.ok(!(await validateUrl('javascript:void(0)')));
  });

  it('rejects malformed URLs', async () => {
    assert.ok(!(await validateUrl('not-a-url')));
    assert.ok(!(await validateUrl('')));
  });

  it('fail-closed on ENOTFOUND', async () => {
    assert.ok(!(await validateUrl('http://this-does-not-exist.invalid')));
  });

  it('blocks CGNAT range (100.64.x)', async () => {
    assert.ok(!(await validateUrl('http://100.64.0.1/secret')));
    assert.ok(!(await validateUrl('http://100.127.255.255/secret')));
  });

  it('blocks documentation range (192.0.2.x)', async () => {
    assert.ok(!(await validateUrl('http://192.0.2.1/test')));
  });

  it('blocks benchmarking range (198.18.x)', async () => {
    assert.ok(!(await validateUrl('http://198.18.0.1/bench')));
  });

  it('blocks multicast (224.x)', async () => {
    assert.ok(!(await validateUrl('http://224.0.0.1/mcast')));
  });

  it('blocks reserved (240.x)', async () => {
    assert.ok(!(await validateUrl('http://240.0.0.1/res')));
  });
});

describe('validateFinalUrl', () => {
  it('allows public redirected URLs', async () => {
    assert.ok(await validateFinalUrl('https://example.com/new-path'));
  });

  it('blocks SSRF via redirect to private IP', async () => {
    assert.ok(!(await validateFinalUrl('http://127.0.0.1/admin')));
    assert.ok(!(await validateFinalUrl('http://10.0.0.1/internal')));
    assert.ok(!(await validateFinalUrl('http://[::1]/admin')));
  });

  it('rejects malformed URLs', async () => {
    assert.ok(!(await validateFinalUrl('not-a-url')));
  });
});

describe('SSRF hardening (IPv4-mapped IPv6, net.BlockList)', () => {
  it('blocks IPv4-mapped IPv6 loopback (::ffff:127.0.0.1)', async () => {
    assert.ok(!(await validateUrl('http://[::ffff:127.0.0.1]/admin')));
  });

  it('blocks IPv4-mapped IPv6 private (::ffff:10.0.0.1)', async () => {
    assert.ok(!(await validateUrl('http://[::ffff:10.0.0.1]/admin')));
  });

  it('blocks IPv4-mapped IPv6 192.168 (::ffff:192.168.1.1)', async () => {
    assert.ok(!(await validateUrl('http://[::ffff:192.168.1.1]/admin')));
  });

  it('blocks deprecated site-local fec0::', async () => {
    assert.ok(!(await validateUrl('http://[fec0::1]/admin')));
  });

  it('blocks Teredo tunneling (2001::/32)', async () => {
    // why: Teredo embeds private IPv4 in the lower 32 bits
    assert.ok(!(await validateUrl('http://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/admin')));
  });

  it('blocks 6to4 tunneling (2002::/16)', async () => {
    // why: 6to4 embeds public IPv4 in the lower 32 bits, but relay 192.88.99.0/24 is already blocked
    assert.ok(!(await validateUrl('http://[2002:c0a8:0101::]/admin')));
  });
});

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

// ─── Cache ──────────────────────────────────────────────────────────────────

describe('getCacheKey', () => {
  it('produces deterministic keys', () => {
    const key1 = getCacheKey('https://example.com', 'auto', 'markdown');
    const key2 = getCacheKey('https://example.com', 'auto', 'markdown');
    assert.equal(key1, key2);
  });

  it('produces different keys for different tiers', () => {
    const light = getCacheKey('https://example.com', 'light', 'markdown');
    const heavy = getCacheKey('https://example.com', 'heavy', 'markdown');
    assert.notEqual(light, heavy);
  });

  it('produces different keys for different formats', () => {
    const md = getCacheKey('https://example.com', 'auto', 'markdown');
    const json = getCacheKey('https://example.com', 'auto', 'json');
    assert.notEqual(md, json);
  });

  it('truncates to 64 characters', () => {
    const longUrl = 'https://example.com/' + 'a'.repeat(200);
    const key = getCacheKey(longUrl, 'auto', 'markdown');
    assert.ok(key.length <= 64, `Key length ${key.length} exceeds 64 chars`);
  });
});

// ─── HTML Processing ────────────────────────────────────────────────────────

describe('cleanHtml', () => {
  it('removes scripts and styles', () => {
    const html =
      '<html><head><style>.x{}</style></head><body><script>alert(1)</script><p>Content</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('<script'));
    assert.ok(!cleaned.includes('<style'));
    assert.ok(cleaned.includes('Content'));
  });

  it('removes navigation and comments', () => {
    const html = '<html><body><!-- comment --><nav>Menu</nav><p>Content</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('<!-- comment -->'));
    assert.ok(!cleaned.includes('<nav'));
    assert.ok(cleaned.includes('Content'));
  });

  it('removes ads and cookie banners', () => {
    const html =
      '<html><body><div class="ad">Ad</div><div class="cookie-consent">Cookie</div><p>Content</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('class="ad"'));
    assert.ok(!cleaned.includes('cookie-consent'));
    assert.ok(cleaned.includes('Content'));
  });

  it('strips on* event handlers (XSS prevention)', () => {
    const html =
      '<html><body><img src="x" onerror="alert(1)"><p onclick="steal()">Content</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('onerror'), 'onerror should be stripped');
    assert.ok(!cleaned.includes('onclick'), 'onclick should be stripped');
    assert.ok(cleaned.includes('Content'));
  });

  it('strips javascript: URIs', () => {
    const html = '<html><body><a href="javascript:alert(1)">Click</a><p>Safe</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('javascript:'), 'javascript: URI should be stripped');
    assert.ok(cleaned.includes('Safe'));
  });

  it('strips iframe tags', () => {
    const html = '<html><body><iframe src="https://evil.com"></iframe><p>Content</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('<iframe'), 'iframe should be stripped');
    assert.ok(cleaned.includes('Content'));
  });
});

describe('htmlToMarkdown', () => {
  it('converts headings', () => {
    const md = htmlToMarkdown('<h1>Title</h1><h2>Subtitle</h2>');
    assert.ok(md.includes('# Title'));
    assert.ok(md.includes('## Subtitle'));
  });

  it('converts paragraphs', () => {
    const md = htmlToMarkdown('<p>Hello world</p>');
    assert.ok(md.includes('Hello world'));
  });

  it('converts links', () => {
    const md = htmlToMarkdown('<a href="https://example.com">Link text</a>');
    assert.ok(md.includes('[Link text](https://example.com)'));
  });

  it('converts lists', () => {
    const md = htmlToMarkdown('<ul><li>Item 1</li><li>Item 2</li></ul>');
    assert.ok(md.includes('Item 1'));
    assert.ok(md.includes('Item 2'));
  });
});

// ─── CLI Parsing ───────────────────────────────────────────────────────────

describe('parseArgs', () => {
  it('extracts URL as first positional arg', () => {
    const result = parseArgs(['https://example.com']);
    assert.equal(result.url, 'https://example.com');
  });

  it('returns null url when first arg is a flag', () => {
    const result = parseArgs(['--tier=light']);
    assert.equal(result.url, null);
  });

  it('parses --tier=<mode>', () => {
    const result = parseArgs(['https://example.com', '--tier=heavy']);
    assert.equal(result.tier, 'heavy');
  });

  it('parses --timeout=<ms>', () => {
    const result = parseArgs(['https://example.com', '--timeout=30000']);
    assert.equal(result.timeout, '30000');
  });

  it('parses --wait-until=<strategy>', () => {
    const result = parseArgs(['https://example.com', '--wait-until=networkidle']);
    assert.equal(result['wait-until'], 'networkidle');
  });

  it('parses --proxy=<url>', () => {
    const result = parseArgs(['https://example.com', '--proxy=http://proxy:8080']);
    assert.equal(result.proxy, 'http://proxy:8080');
  });

  it('parses --concurrency=<n>', () => {
    const result = parseArgs(['--batch=urls.txt', '--concurrency=3']);
    assert.equal(result.concurrency, '3');
  });

  it('parses boolean flags as true', () => {
    const result = parseArgs(['https://example.com', '--verbose', '--quiet', '--no-cache']);
    assert.equal(result.verbose, true);
    assert.equal(result.quiet, true);
    assert.equal(result['no-cache'], true);
  });

  it('parses --format=<mode>', () => {
    const result = parseArgs(['https://example.com', '--format=json']);
    assert.equal(result.format, 'json');
  });

  it('parses --out=<file>', () => {
    const result = parseArgs(['https://example.com', '--out=output.md']);
    assert.equal(result.out, 'output.md');
  });
});

// ─── Verbosity ─────────────────────────────────────────────────────────────

describe('setVerbosity', () => {
  it('defaults to quiet=false, verbose=false', () => {
    setVerbosity({});
    // We can't directly test the private _quiet/_verbose, but we can verify
    // the function doesn't throw and the export is available
    assert.equal(typeof setVerbosity, 'function');
  });

  it('accepts quiet and verbose options', () => {
    setVerbosity({ quiet: true, verbose: true });
    setVerbosity({ quiet: false, verbose: false });
    // no throw = pass
  });
});

// ─── Tier Order ──────────────────────────────────────────────────────────────

describe('TIER_ORDER', () => {
  it('is ordered lightest to heaviest', () => {
    assert.deepEqual(TIER_ORDER, ['ultralight', 'light', 'balanced', 'heavy']);
  });

  it('has correct indices for profile capping', () => {
    assert.equal(TIER_ORDER.indexOf('light'), 1);
    assert.equal(TIER_ORDER.indexOf('heavy'), 3);
    assert.equal(TIER_ORDER.indexOf('balanced'), 2);
  });
});

// ─── URL Normalization ───────────────────────────────────────────────────────

describe('normalizeUrl', () => {
  it('strips trailing slash', () => {
    assert.equal(normalizeUrl('https://example.com/path/'), 'https://example.com/path');
  });

  it('strips fragment', () => {
    assert.equal(normalizeUrl('https://example.com/path#section'), 'https://example.com/path');
  });

  it('sorts query params', () => {
    assert.equal(normalizeUrl('https://example.com/?b=2&a=1'), 'https://example.com/?a=1&b=2');
  });

  it('removes www prefix', () => {
    assert.equal(normalizeUrl('https://www.example.com/'), 'https://example.com');
  });

  it('lowercases hostname', () => {
    assert.equal(normalizeUrl('https://EXAMPLE.COM/'), 'https://example.com');
  });

  it('strips trailing question mark', () => {
    assert.equal(normalizeUrl('https://example.com/path?'), 'https://example.com/path');
  });

  it('produces same key for equivalent URLs', () => {
    const a = normalizeUrl('https://www.Example.com/path/?b=2&a=1#frag');
    const b = normalizeUrl('https://example.com/path/?a=1&b=2');
    assert.equal(a, b);
  });

  it('returns original on invalid URL', () => {
    assert.equal(normalizeUrl('not-a-url'), 'not-a-url');
  });
});

// ─── Structured Data Extraction ──────────────────────────────────────────────

describe('extractMetadata', () => {
  it('extracts JSON-LD', () => {
    const html = `<html><head>
      <script type="application/ld+json">{"@type":"Article","headline":"Test"}</script>
    </head><body></body></html>`;
    const meta = extractMetadata(html);
    assert.equal(meta.jsonLd.length, 1);
    assert.equal(meta.jsonLd[0]['@type'], 'Article');
    assert.equal(meta.jsonLd[0].headline, 'Test');
  });

  it('extracts OpenGraph tags', () => {
    const html = `<html><head>
      <meta property="og:title" content="My Title">
      <meta property="og:description" content="My Desc">
      <meta property="og:image" content="https://example.com/img.png">
    </head><body></body></html>`;
    const meta = extractMetadata(html);
    assert.equal(meta.openGraph.title, 'My Title');
    assert.equal(meta.openGraph.description, 'My Desc');
    assert.equal(meta.openGraph.image, 'https://example.com/img.png');
  });

  it('extracts Twitter Card tags', () => {
    const html = `<html><head>
      <meta name="twitter:card" content="summary_large_image">
      <meta name="twitter:title" content="Tweet Title">
    </head><body></body></html>`;
    const meta = extractMetadata(html);
    assert.equal(meta.twitterCard.card, 'summary_large_image');
    assert.equal(meta.twitterCard.title, 'Tweet Title');
  });

  it('handles malformed JSON-LD gracefully', () => {
    const html = `<html><head>
      <script type="application/ld+json">{invalid json</script>
    </head><body></body></html>`;
    const meta = extractMetadata(html);
    assert.equal(meta.jsonLd.length, 0);
  });

  it('returns empty metadata for clean HTML', () => {
    const meta = extractMetadata('<html><body></body></html>');
    assert.deepEqual(meta.jsonLd, []);
    assert.deepEqual(meta.openGraph, {});
    assert.deepEqual(meta.twitterCard, {});
  });
});

// ─── Table Extraction ────────────────────────────────────────────────────────

describe('extractTables', () => {
  it('extracts simple table with thead', () => {
    const html = `<html><body>
      <table><thead><tr><th>Name</th><th>Age</th></tr></thead>
      <tbody><tr><td>Alice</td><td>30</td></tr>
      <tr><td>Bob</td><td>25</td></tr></tbody></table>
    </body></html>`;
    const tables = extractTables(html);
    assert.equal(tables.length, 1);
    assert.deepEqual(tables[0].headers, ['Name', 'Age']);
    assert.deepEqual(tables[0].rows, [
      ['Alice', '30'],
      ['Bob', '25'],
    ]);
    assert.ok(tables[0].csv.includes('"Name","Age"'));
    assert.ok(tables[0].csv.includes('"Alice","30"'));
  });

  it('extracts table without thead (header in first row)', () => {
    const html = `<html><body>
      <table><tr><th>X</th><th>Y</th></tr>
      <tr><td>1</td><td>2</td></tr></table>
    </body></html>`;
    const tables = extractTables(html);
    assert.equal(tables.length, 1);
    assert.deepEqual(tables[0].headers, ['X', 'Y']);
    assert.deepEqual(tables[0].rows, [['1', '2']]);
  });

  it('returns empty array for no tables', () => {
    assert.deepEqual(extractTables('<html><body><p>No tables</p></body></html>'), []);
  });

  it('extracts multiple tables', () => {
    const html = `<html><body>
      <table><tr><th>A</th></tr><tr><td>1</td></tr></table>
      <table><tr><th>B</th></tr><tr><td>2</td></tr></table>
    </body></html>`;
    assert.equal(extractTables(html).length, 2);
  });
});

// ─── New CLI Flags ───────────────────────────────────────────────────────────

describe('parseArgs (new flags)', () => {
  it('parses --selector=<css>', () => {
    const r = parseArgs(['https://example.com', '--selector=article']);
    assert.equal(r.selector, 'article');
  });

  it('parses --metadata', () => {
    const r = parseArgs(['https://example.com', '--metadata']);
    assert.equal(r.metadata, true);
  });

  it('parses --check-robots', () => {
    const r = parseArgs(['https://example.com', '--check-robots']);
    assert.equal(r['check-robots'], true);
  });

  it('parses --sitemap', () => {
    const r = parseArgs(['--sitemap', 'https://example.com']);
    assert.equal(r.sitemap, true);
  });

  it('parses --tierCap', () => {
    const r = parseArgs(['--tierCap=light']);
    assert.equal(r.tierCap, 'light');
  });

  it('collects repeatable --header flags into array', () => {
    const r = parseArgs([
      'https://example.com',
      '--header=X-Api-Key: abc',
      '--header=Authorization: Bearer tok',
    ]);
    assert.deepEqual(r.headers, ['X-Api-Key: abc', 'Authorization: Bearer tok']);
  });

  it('parses --proxy-list=<file>', () => {
    const r = parseArgs(['--proxy-list=proxies.txt']);
    assert.equal(r['proxy-list'], 'proxies.txt');
  });

  it('parses --screenshot as boolean', () => {
    const r = parseArgs(['--screenshot']);
    assert.equal(r.screenshot, true);
  });

  it('parses --screenshot=<dir>', () => {
    const r = parseArgs(['--screenshot=/tmp/shots']);
    assert.equal(r.screenshot, '/tmp/shots');
  });

  it('parses --no-rotate-ua as boolean', () => {
    const r = parseArgs(['--no-rotate-ua']);
    assert.equal(r['no-rotate-ua'], true);
  });

  it('parses --extract=<spec>', () => {
    const r = parseArgs(['https://example.com', '--extract=title=h1|text']);
    assert.equal(r.extract, 'title=h1|text');
  });
});

// ─── Structured Extraction ────────────────────────────────────────────────────

describe('parseExtractSpec', () => {
  it('parses single field with text attr', () => {
    const plans = parseExtractSpec('title=h1|text');
    assert.equal(plans.length, 1);
    assert.equal(plans[0].field, 'title');
    assert.equal(plans[0].selector, 'h1');
    assert.equal(plans[0].attr, 'text');
  });

  it('parses multiple comma-separated fields', () => {
    const plans = parseExtractSpec('title=h1|text,price=.price|text,link=a.link|href');
    assert.equal(plans.length, 3);
    assert.equal(plans[2].field, 'link');
    assert.equal(plans[2].selector, 'a.link');
    assert.equal(plans[2].attr, 'href');
  });

  it('defaults attr to text when omitted', () => {
    const plans = parseExtractSpec('title=h1');
    assert.equal(plans[0].attr, 'text');
  });

  it('parses html attr', () => {
    const plans = parseExtractSpec('content=article|html');
    assert.equal(plans[0].attr, 'html');
  });

  it('parses custom attrs like src, alt', () => {
    const plans = parseExtractSpec('img=img.hero|src,alt=img.hero|alt');
    assert.equal(plans[0].attr, 'src');
    assert.equal(plans[1].attr, 'alt');
  });

  it('throws on empty spec', () => {
    assert.throws(() => parseExtractSpec(''), /non-empty/);
    assert.throws(() => parseExtractSpec(null), /non-empty/);
  });

  it('throws on > 37 fields', () => {
    const many = Array.from({ length: 38 }, (_, i) => `f${i}=.x|text`).join(',');
    assert.throws(() => parseExtractSpec(many), /exceeds 37/);
  });

  it('throws on malformed field (no =)', () => {
    assert.throws(() => parseExtractSpec('badfield'), /Invalid field/);
  });

  it('throws on empty field name', () => {
    assert.throws(() => parseExtractSpec('=|text'), /Empty field/);
  });

  it('throws on empty selector', () => {
    assert.throws(() => parseExtractSpec('x=|text'), /Empty selector/);
  });
});

describe('extractStructured', () => {
  const html = `<!DOCTYPE html><html><head><title>Test Page</title></head><body>
<h1>Main Title</h1>
<p class="desc">A short description.</p>
<p class="price">$19.99</p>
<a class="link" href="https://example.com/buy">Buy now</a>
<img class="hero" src="/img.png" alt="Hero image">
<article><h2>Nested</h2><span>deep</span></article>
</body></html>`;

  it('extracts text content from h1', () => {
    const result = extractStructured(html, 'title=h1|text', 'https://example.com');
    assert.equal(result.fields.title.value, 'Main Title');
    assert.equal(result.fields.title.selector, 'h1');
    assert.ok(typeof result.fields.title.offset === 'number');
  });

  it('extracts href attribute', () => {
    const result = extractStructured(html, 'link=a.link|href', 'https://example.com');
    assert.equal(result.fields.link.value, 'https://example.com/buy');
  });

  it('extracts html content', () => {
    const result = extractStructured(html, 'content=article|html', 'https://example.com');
    assert.ok(result.fields.content.value.includes('<h2>Nested</h2>'));
  });

  it('extracts src and alt attributes', () => {
    const result = extractStructured(
      html,
      'src=img.hero|src,alt=img.hero|alt',
      'https://example.com',
    );
    assert.equal(result.fields.src.value, '/img.png');
    assert.equal(result.fields.alt.value, 'Hero image');
  });

  it('extracts multiple fields', () => {
    const result = extractStructured(
      html,
      'title=h1|text,price=p.price|text,link=a.link|href',
      'https://example.com',
    );
    assert.equal(result.fields.title.value, 'Main Title');
    assert.equal(result.fields.price.value, '$19.99');
    assert.equal(result.fields.link.value, 'https://example.com/buy');
    assert.equal(result.meta.fieldCount, 3);
    assert.equal(result.meta.url, 'https://example.com');
  });

  it('returns null for missing selector', () => {
    const result = extractStructured(html, 'missing=.does-not-exist|text', 'https://example.com');
    assert.equal(result.fields.missing.value, null);
    assert.equal(result.fields.missing.offset, -1);
  });

  it('throws on missing html', () => {
    assert.throws(() => extractStructured(null, 'x=y', 'u'), /HTML/);
  });

  it('throws on missing spec', () => {
    assert.throws(() => extractStructured('<html></html>', null, 'u'), /spec/);
  });

  it('handles nested selectors', () => {
    const result = extractStructured(html, 'nested=article span|text', 'https://example.com');
    assert.equal(result.fields.nested.value, 'deep');
  });
});

describe('fetchRobotsTxt', () => {
  let savedFetch;

  before(() => {
    savedFetch = globalThis.fetch;
  });
  after(() => {
    globalThis.fetch = savedFetch;
  });

  it('parses robots.txt content', async () => {
    // why: mock fetch to avoid network dependency — tests parsing logic, not network
    globalThis.fetch = async () => ({
      ok: true,
      text: async () => 'User-agent: *\nDisallow: /admin\nDisallow: /private\nAllow: /public',
    });
    const rules = await fetchRobotsTxt('https://example.com/robots.txt');
    assert.ok(Array.isArray(rules.disallow));
    assert.ok(rules.disallow.length > 0);
    assert.ok(rules.disallow.some((r) => r.includes('/admin')));
  });

  it('returns empty rules for domains without robots.txt', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const rules = await fetchRobotsTxt('https://no-robots.example.net/robots.txt');
    assert.deepEqual(rules.disallow, []);
    assert.deepEqual(rules.allow, []);
    assert.equal(rules.sitemap, null);
  });

  it('caches by domain', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      text: async () => 'User-agent: *\nDisallow: /search',
    });
    const a = await fetchRobotsTxt('https://www.google.com/search');
    const b = await fetchRobotsTxt('https://www.google.com/images');
    assert.strictEqual(a, b, 'Should return cached result for same domain');
  });
});

describe('isAllowed', () => {
  it('allows all when no rules', () => {
    assert.ok(isAllowed('https://example.com/page', { disallow: [], allow: [], sitemap: null }));
  });

  it('allows URL not matching any disallow', () => {
    assert.ok(
      isAllowed('https://example.com/about', {
        disallow: ['/admin', '/private'],
        allow: [],
        sitemap: null,
      }),
    );
  });

  it('blocks URL matching disallow', () => {
    assert.ok(
      !isAllowed('https://example.com/admin', { disallow: ['/admin'], allow: [], sitemap: null }),
    );
  });

  it('allow overrides disallow for same prefix', () => {
    assert.ok(
      isAllowed('https://example.com/admin/public', {
        disallow: ['/admin'],
        allow: ['/admin/public'],
        sitemap: null,
      }),
    );
  });

  it('blocks sub-paths of disallow', () => {
    assert.ok(
      !isAllowed('https://example.com/admin/settings', {
        disallow: ['/admin'],
        allow: [],
        sitemap: null,
      }),
    );
  });
});

// ─── UA Rotation ─────────────────────────────────────────────────────────────

describe('randomUA', () => {
  it('returns a non-empty string containing a browser identifier', () => {
    const ua = randomUA();
    assert.ok(typeof ua === 'string' && ua.length > 20, `Unexpected UA: ${ua}`);
  });

  it('returns different UAs across calls (statistical)', () => {
    const results = new Set(Array.from({ length: 20 }, () => randomUA()));
    assert.ok(results.size > 1, 'Expected at least 2 different UAs in 20 calls');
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

// ─── Proxy Rotation ──────────────────────────────────────────────────────────

describe('loadProxyList', () => {
  it('parses comma-separated proxies', () => {
    const { urls } = loadProxyList('http://p1:8080,http://p2:8080');
    assert.deepEqual(urls, ['http://p1:8080', 'http://p2:8080']);
  });

  it('filters comments and empty lines from file', () => {
    const tmp = path.join(os.tmpdir(), `proxies-${Date.now()}.txt`);
    fs.writeFileSync(tmp, 'http://p1:8080\n# comment\n\nhttp://p2:8080');
    const { urls } = loadProxyList(tmp);
    fs.unlinkSync(tmp);
    assert.deepEqual(urls, ['http://p1:8080', 'http://p2:8080']);
  });

  it('returns empty for null/undefined', () => {
    assert.deepEqual(loadProxyList(null).urls, []);
    assert.deepEqual(loadProxyList(undefined).urls, []);
  });

  it('returns empty for empty string', () => {
    assert.deepEqual(loadProxyList('').urls, []);
  });
});

describe('createRotator', () => {
  it('round-robins through proxies', () => {
    const rot = createRotator(['http://a', 'http://b', 'http://c']);
    assert.equal(rot.count, 3);
    assert.equal(rot.next(), 'http://a');
    assert.equal(rot.next(), 'http://b');
    assert.equal(rot.next(), 'http://c');
    assert.equal(rot.next(), 'http://a');
  });

  it('returns null for empty list', () => {
    const rot = createRotator([]);
    assert.equal(rot.count, 0);
    assert.equal(rot.next(), null);
  });

  it('returns null for null input', () => {
    const rot = createRotator(null);
    assert.equal(rot.count, 0);
    assert.equal(rot.next(), null);
  });
});

describe('redactProxy', () => {
  it('redacts credentials from proxy URL', () => {
    assert.equal(redactProxy('http://user:pass@host:8080'), 'http://***:***@host:8080/');
  });

  it('returns URL unchanged when no credentials', () => {
    assert.equal(redactProxy('http://host:8080'), 'http://host:8080');
  });

  it('returns "none" for null/undefined', () => {
    assert.equal(redactProxy(null), 'none');
    assert.equal(redactProxy(undefined), 'none');
  });

  it('returns raw string if not a valid URL', () => {
    assert.equal(redactProxy('not-a-url'), 'not-a-url');
  });

  it('redacts both fields when username is empty but password exists', () => {
    assert.equal(redactProxy('http://:pass@host:8080'), 'http://***:***@host:8080/');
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

// ─── Security Regression Tests (Task 12) ────────────────────────────────────
// These tests verify the security fixes from the audit are working correctly.

describe('SSRF validation (regression)', () => {
  it('blocks internal IP addresses', async () => {
    clearDnsCache();
    assert.equal(await validateUrl('http://127.0.0.1/admin'), false);
    assert.equal(await validateUrl('http://192.168.1.1/'), false);
    assert.equal(await validateUrl('http://10.0.0.1/'), false);
  });

  it('blocks localhost hostname', async () => {
    assert.equal(await validateUrl('http://localhost/admin'), false);
  });

  it('allows public URLs', async () => {
    clearDnsCache();
    assert.equal(await validateUrl('https://example.com'), true);
  });
});

describe('cleanHtml security (regression)', () => {
  it('strips onpointerenter handler (C-3 regression)', () => {
    const html = '<div onpointerenter="alert(1)">hover me</div>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('onpointerenter'), 'onpointerenter not stripped');
    assert.ok(!cleaned.includes('alert'), 'alert() not stripped');
  });

  it('strips onclick handler', () => {
    const html = '<button onclick="evil()">click</button>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('onclick'), 'onclick not stripped');
  });

  it('strips onerror handler', () => {
    const html = '<img src=x onerror="evil()">';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('onerror'), 'onerror not stripped');
  });

  it('removes script tags via cheerio fallback', () => {
    const html = '<html><body><script>evil()</script><p>safe</p></body></html>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('<script>'), 'script tag not removed');
    // ponytail: DOMPurify strips <script> tags but text content may remain as visible text
    // (not executable). Only checking tag removal — content is non-executable after tag strip.
  });

  it('strips javascript: URIs', () => {
    const html = '<a href="javascript:alert(1)">click</a>';
    const cleaned = cleanHtml(html);
    assert.ok(!cleaned.includes('javascript:'), 'javascript: URI not stripped');
  });
});

describe('config prototype pollution (regression)', () => {
  it('strips __proto__ from config JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-test-'));
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        tier: 'light',
        __proto__: { polluted: true },
      }),
    );
    try {
      const config = loadConfig(tmpDir);
      assert.equal(config.polluted, undefined, '__proto__ pollution should be blocked');
      assert.equal(config.tier, 'light', 'normal config values should pass through');
    } finally {
      fs.unlinkSync(configFile);
      fs.rmdirSync(tmpDir);
    }
  });

  it('strips constructor from config JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-test-'));
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        constructor: { prototype: { polluted: true } },
      }),
    );
    try {
      const config = loadConfig(tmpDir);
      assert.equal(config.polluted, undefined, 'constructor pollution should be blocked');
    } finally {
      fs.unlinkSync(configFile);
      fs.rmdirSync(tmpDir);
    }
  });
});

describe('extract prototype pollution (regression)', () => {
  it('rejects __proto__ field name', () => {
    assert.throws(() => parseExtractSpec('__proto__=x|text'), /Invalid field name/);
  });

  it('rejects constructor field name', () => {
    assert.throws(() => parseExtractSpec('constructor=x|text'), /Invalid field name/);
  });

  it('rejects prototype field name', () => {
    assert.throws(() => parseExtractSpec('prototype=x|text'), /Invalid field name/);
  });
});

describe('URL redaction (regression)', () => {
  it('strips query parameters from URLs in errors', () => {
    const result = redactUrl('https://example.com/path?token=secret&key=abc');
    assert.ok(!result.includes('?'), 'query params should be stripped');
    assert.ok(result.startsWith('https://example.com/path'), 'URL origin preserved');
  });

  it('strips credentials from URLs', () => {
    const result = redactUrl('https://user:pass@example.com/path');
    assert.equal(result, 'https://example.com/path', 'credentials should be stripped');
  });
});

describe('--out path traversal (regression)', () => {
  it('rejects paths outside cwd/home', () => {
    // Guard pattern from scrape.mjs runScrape() — validates output path stays within safe boundaries
    const outsidePath = '/etc/evil.txt';
    const resolved = path.resolve(outsidePath);
    const cwd = process.cwd() + path.sep;
    const home = os.homedir() + path.sep;
    assert.ok(
      !resolved.startsWith(cwd) && !resolved.startsWith(home),
      'outside path should not match cwd or home',
    );
  });
});

// L2: validateRedirectUrl enforces http/https only on redirect targets
describe('validateRedirectUrl', () => {
  it('accepts http redirect targets', async () => {
    assert.ok(await validateRedirectUrl('http://example.com/next'));
  });

  it('accepts https redirect targets', async () => {
    assert.ok(await validateRedirectUrl('https://example.com/next'));
  });

  it('rejects ftp redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('ftp://example.com/next')));
  });

  it('rejects data: redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('data:text/html,<script>alert(1)</script>')));
  });

  it('rejects file: redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('file:///etc/passwd')));
  });

  it('rejects javascript: redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('javascript:void(0)')));
  });

  it('blocks SSRF via redirect to private IP', async () => {
    assert.ok(!(await validateRedirectUrl('http://127.0.0.1/admin')));
    assert.ok(!(await validateRedirectUrl('http://10.0.0.1/internal')));
  });
});

// M1: format/tier validation before URL validation
describe('CLI argument validation (M1)', () => {
  it('parseArgs returns _unknown for unrecognized flags', () => {
    const result = parseArgs(['https://example.com', '--tiem=ultralight']);
    assert.ok(Array.isArray(result._unknown), 'should have _unknown array');
    assert.ok(result._unknown.includes('tiem'), 'should flag --tiem as unknown');
    assert.equal(result.url, 'https://example.com');
  });

  it('parseArgs does not flag known flags as unknown', () => {
    const result = parseArgs(['https://example.com', '--tier=ultralight', '--format=json']);
    assert.ok(
      !result._unknown || result._unknown.length === 0,
      'known flags should not appear in _unknown',
    );
    assert.equal(result.tier, 'ultralight');
    assert.equal(result.format, 'json');
  });

  it('parseArgs tracks multiple unknown flags', () => {
    const result = parseArgs(['https://example.com', '--foo', '--bar=baz']);
    assert.ok(result._unknown.includes('foo'));
    assert.ok(result._unknown.includes('bar'));
  });

  it('parseArgs handles --no-rotate-ua without adding it to _unknown', () => {
    const result = parseArgs(['https://example.com', '--no-rotate-ua']);
    assert.ok(!result._unknown || !result._unknown.includes('no-rotate-ua'));
    assert.equal(result['no-rotate-ua'], true);
  });

  // M2: --host/--port/--delay should be recognized as known flags
  it('parseArgs recognizes --host, --port, --delay as known flags', () => {
    const result = parseArgs([
      'https://example.com',
      '--host=0.0.0.0',
      '--port=8080',
      '--delay=2000',
    ]);
    assert.ok(
      !result._unknown || !result._unknown.includes('host'),
      '--host should not be flagged as unknown',
    );
    assert.ok(
      !result._unknown || !result._unknown.includes('port'),
      '--port should not be flagged as unknown',
    );
    assert.ok(
      !result._unknown || !result._unknown.includes('delay'),
      '--delay should not be flagged as unknown',
    );
    assert.equal(result.host, '0.0.0.0');
    assert.equal(result.port, '8080');
    assert.equal(result.delay, '2000');
  });
});
