// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../../lib/format.mjs';
import { MAX_HOPS, MAX_BODY_SIZE } from '../../lib/constants.mjs';

const TEST_URL = 'https://example.com/page';

const SIMPLE_HTML = `
<html>
<head><title>Test Page</title><meta name="description" content="A test page"></head>
<body>
<h1>Hello World</h1>
<p>This is test content.</p>
<a href="/link1">Link One</a>
<a href="/link2">Link Two</a>
</body>
</html>`;

const HTML_WITH_TAGS = `
<html><body>
<script>alert('x')</script>
<noscript>noscript content</noscript>
<iframe src="https://evil.com"></iframe>
<style>body { color: red; }</style>
<img src="x" onerror="alert(1)">
<a href="javascript:alert(1)">click</a>
<p>safe content</p>
</body></html>`;

describe('Output Format Compat', () => {
  // --- JSON output ---

  it('JSON output has all 12 documented keys', async () => {
    const result = await formatOutput(SIMPLE_HTML, TEST_URL, 'json');
    const json = JSON.parse(result);
    const expectedKeys = [
      'url',
      'title',
      'description',
      'content',
      'textContent',
      'excerpt',
      'htmlLength',
      'textLength',
      'linkCount',
      'links',
      'metadata',
      'tables',
    ];
    for (const key of expectedKeys) {
      assert.ok(key in json, `Missing key: ${key}`);
    }
  });

  it('JSON links are capped at 50', async () => {
    // Generate HTML with 100 links
    const links = Array.from(
      { length: 100 },
      (_, i) => `<a href="https://example.com/${i}">Link ${i}</a>`,
    ).join('\n');
    const html = `<html><body>${links}</body></html>`;
    const result = await formatOutput(html, TEST_URL, 'json');
    const json = JSON.parse(result);
    assert.ok(json.links.length <= 50, `Expected ≤50 links, got ${json.links.length}`);
  });

  it('link text truncated to 100 chars', async () => {
    const longText = 'x'.repeat(150);
    const html = `<html><body><a href="https://example.com">${longText}</a></body></html>`;
    const result = await formatOutput(html, TEST_URL, 'json');
    const json = JSON.parse(result);
    if (json.links.length > 0) {
      assert.ok(
        json.links[0].text.length <= 100,
        `Link text too long: ${json.links[0].text.length}`,
      );
    }
  });

  it('excerpt is present and is a string', async () => {
    const result = await formatOutput(SIMPLE_HTML, TEST_URL, 'json');
    const json = JSON.parse(result);
    assert.equal(typeof json.excerpt, 'string');
    assert.ok(json.excerpt.length > 0, 'excerpt is empty');
  });

  it('metadata has jsonLd, openGraph, twitterCard', async () => {
    const result = await formatOutput(SIMPLE_HTML, TEST_URL, 'json');
    const json = JSON.parse(result);
    assert.ok('jsonLd' in json.metadata, 'Missing jsonLd');
    assert.ok('openGraph' in json.metadata, 'Missing openGraph');
    assert.ok('twitterCard' in json.metadata, 'Missing twitterCard');
  });

  // --- Markdown output ---

  it('Markdown starts with H1 title', async () => {
    const result = await formatOutput(SIMPLE_HTML, TEST_URL, 'markdown');
    assert.ok(result.startsWith('# '), `Expected H1, got: ${result.slice(0, 30)}`);
  });

  it('Markdown has Links section', async () => {
    const result = await formatOutput(SIMPLE_HTML, TEST_URL, 'markdown');
    assert.ok(result.includes('Links'), 'Missing Links section');
  });

  // --- HTML sanitization ---

  it('HTML: no script tags', async () => {
    const result = await formatOutput(HTML_WITH_TAGS, TEST_URL, 'html');
    assert.ok(!/<script/i.test(result), 'script tag present');
  });

  it('HTML: no noscript tags', async () => {
    const result = await formatOutput(HTML_WITH_TAGS, TEST_URL, 'html');
    assert.ok(!/<noscript/i.test(result), 'noscript tag present');
  });

  it('HTML: no iframe tags', async () => {
    const result = await formatOutput(HTML_WITH_TAGS, TEST_URL, 'html');
    assert.ok(!/<iframe/i.test(result), 'iframe tag present');
  });

  it('HTML: no style tags', async () => {
    const result = await formatOutput(HTML_WITH_TAGS, TEST_URL, 'html');
    assert.ok(!/<style/i.test(result), 'style tag present');
  });

  it('HTML: no on* event handlers', async () => {
    const result = await formatOutput(HTML_WITH_TAGS, TEST_URL, 'html');
    assert.ok(!/\bon\w+\s*=/i.test(result), 'on* handler present');
  });

  it('HTML: no javascript: URIs', async () => {
    const result = await formatOutput(HTML_WITH_TAGS, TEST_URL, 'html');
    assert.ok(!/javascript:/i.test(result), 'javascript: URI present');
  });

  // --- Constants ---

  it('MAX_HOPS is 10', () => {
    assert.equal(MAX_HOPS, 10);
  });

  it('MAX_BODY_SIZE is 50MB', () => {
    assert.equal(MAX_BODY_SIZE, 50 * 1024 * 1024);
  });

  // --- Readability degradation is observable (CWE-390) ---
  // why: `degraded` is only reachable when the worker THROWS. The <50K fast path returns
  // cheerio output without a flag and a successful-but-empty Readability result never
  // throws, so no public-API input can reach this branch. Force it through the seam.
  const SPA_HTML = '<html><body><div id="root"><p>article body</p></div></body></html>';

  it('reports degradation through diagnostics and the JSON envelope', async () => {
    const { _setWorkerDispatchForTest } = await import('../../lib/format.mjs');
    const boom = () => Promise.reject(new Error('simulated worker timeout'));
    _setWorkerDispatchForTest(boom);
    try {
      const diagnostics = {};
      const out = await formatOutput(SPA_HTML, TEST_URL, 'json', { diagnostics });
      const json = JSON.parse(out);
      assert.equal(json._degraded, true, 'json envelope must flag degraded extraction');
      assert.equal(diagnostics.degraded, true, 'diagnostics out-param must be set');
    } finally {
      _setWorkerDispatchForTest(undefined); // restore the real dispatcher
    }

    const clean = {};
    await formatOutput(SPA_HTML, TEST_URL, 'json', { diagnostics: clean });
    assert.equal(clean.degraded, undefined, 'clean extraction must not set the flag');
  });

  it('citation format rewrites links to ⟨n⟩ with References footer', async () => {
    const html = `<html><body><a href="https://example.com/page">Example page</a></body></html>`;
    const result = await formatOutput(html, TEST_URL, 'citation');
    assert.ok(/⟨\d+⟩/.test(result), 'citation markers present');
    assert.ok(result.includes('## References'), 'deduplicated References footer present');
  });
});
