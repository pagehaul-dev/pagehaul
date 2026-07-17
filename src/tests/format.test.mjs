// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOutput,
  extractReadable,
  cleanHtml,
  htmlToMarkdown,
  extractMetadata,
} from '../lib/format.mjs';

// Realistic article HTML fixture
const ARTICLE_HTML = `
<!DOCTYPE html>
<html>
<head>
  <title>Test Article Title</title>
  <meta name="description" content="A test article description">
  <meta property="og:title" content="Test Article Title">
  <meta property="og:description" content="A test article description">
  <meta property="og:site_name" content="Test Site">
  <meta property="og:type" content="article">
  <meta property="og:url" content="https://example.com/article">
  <meta property="og:image" content="https://example.com/image.jpg">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">
    {"@type": "Article", "headline": "Test Article"}
  </script>
</head>
<body>
  <nav><a href="/home">Home</a></nav>
  <article>
    <h1>Test Article Title</h1>
    <p>This is the first paragraph of the test article. It contains meaningful content that should be extracted by Readability.</p>
    <p>This is the second paragraph with more content for testing purposes.</p>
    <a href="https://example.com/related">Related Article</a>
    <a href="https://example.com/more">More Content</a>
    <a href="#section1">Section 1</a>
  </article>
  <table>
    <thead>
      <tr><th>Name</th><th>Value</th></tr>
    </thead>
    <tbody>
      <tr><td>Item 1</td><td>100</td></tr>
      <tr><td>Item 2</td><td>200</td></tr>
    </tbody>
  </table>
</body>
</html>
`;

describe('extractReadable', () => {
  it('returns article with title and textContent from valid HTML', () => {
    const result = extractReadable(ARTICLE_HTML, 'https://example.com');
    assert.ok(result);
    assert.ok(result.title);
    assert.ok(result.textContent);
    assert.ok(result.textContent.includes('first paragraph'));
    assert.ok(result.excerpt);
  });

  it('falls back to cheerio extraction on malformed HTML', () => {
    const malformed =
      '<html><body><p>No proper article structure but has content</p></body></html>';
    const result = extractReadable(malformed, 'https://example.com');
    // Should still return something via fallback
    assert.ok(result);
    assert.ok(result.textContent || result.content);
  });

  it('returns null or minimal object on empty input', () => {
    const result = extractReadable('', 'https://example.com');
    // Should handle gracefully (null or minimal object)
    assert.ok(result === null || (result && typeof result === 'object'));
  });

  it('strips cookie banners and popups before extraction', () => {
    const withBanner = `
      <html><body>
        <div id="onetrust-banner-sdk" class="cookie-banner">Accept cookies?</div>
        <div class="modal" role="dialog">Subscribe now!</div>
        <article><h1>Real Article</h1><p>The actual content that matters.</p></article>
      </body></html>`;
    const result = extractReadable(withBanner, 'https://example.com');
    assert.ok(result);
    assert.ok(
      result.title.includes('Real Article') || result.textContent.includes('actual content'),
    );
    assert.ok(!result.textContent.includes('Accept cookies'));
    assert.ok(!result.textContent.includes('Subscribe now'));
  });
});

describe('formatOutput', () => {
  it('markdown: returns # Title + body + link footer', () => {
    const result = formatOutput(ARTICLE_HTML, 'https://example.com', 'markdown');
    assert.ok(result.includes('# Test Article Title'));
    assert.ok(result.includes('first paragraph'));
    assert.ok(result.includes('## Links'));
    assert.ok(result.includes('Related Article'));
  });

  it('html: returns cleaned HTML (no scripts/nav)', () => {
    const result = formatOutput(ARTICLE_HTML, 'https://example.com', 'html');
    assert.ok(result.includes('<article>'));
    assert.ok(!result.includes('<script'));
    assert.ok(!result.includes('<nav'));
  });

  it('json: returns valid JSON with expected fields', () => {
    const result = formatOutput(ARTICLE_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok(parsed.url);
    assert.ok(parsed.title);
    assert.ok(parsed.content);
    assert.ok(Array.isArray(parsed.links));
    assert.ok(parsed.metadata);
    assert.ok(Array.isArray(parsed.tables));
  });

  it('markdown with showMetadata: includes YAML front matter', () => {
    const result = formatOutput(ARTICLE_HTML, 'https://example.com', 'markdown', {
      showMetadata: true,
    });
    assert.ok(result.startsWith('---'));
    assert.ok(result.includes('title:'));
  });

  it('markdown with selector: scopes to matching element only', () => {
    const result = formatOutput(ARTICLE_HTML, 'https://example.com', 'markdown', {
      selector: 'article',
    });
    // Should only contain article content, not full page
    assert.ok(result.includes('first paragraph'));
    // Should not contain table (outside article)
    assert.ok(!result.includes('Item 1'));
  });

  it('json: filters anchors and javascript links', () => {
    const htmlWithDupes = `
      <html><body>
        <a href="https://example.com/page">Link 1</a>
        <a href="https://example.com/other">Link 2</a>
        <a href="#anchor">Anchor</a>
        <a href="javascript:void(0)">JS Link</a>
      </body></html>
    `;
    const result = formatOutput(htmlWithDupes, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    // JSON includes all valid links (no dedup in JSON branch)
    assert.equal(parsed.links.length, 2);
    // Should not include #anchor or javascript:
    assert.ok(!parsed.links.some((l) => l.href.startsWith('#')));
    assert.ok(!parsed.links.some((l) => l.href.startsWith('javascript:')));
  });

  it('minimal HTML: returns fallback content', () => {
    const minimal = '<html><body><p>fallback</p></body></html>';
    const result = formatOutput(minimal, 'https://example.com', 'markdown');
    assert.ok(typeof result === 'string');
    assert.ok(result.length > 0);
  });

  it('link footer: deduplicates URLs, resolves relative links', () => {
    const html = `
      <html><body>
        <a href="/page1">Page 1</a>
        <a href="https://example.com/page1">Page 1 Again</a>
        <a href="/page2">Page 2</a>
      </body></html>
    `;
    const result = formatOutput(html, 'https://example.com', 'markdown');
    // Both /page1 and the absolute should resolve to same URL, so only 1 in link footer
    const footerMatch = result.match(/## Links\n([\s\S]*)$/);
    assert.ok(footerMatch, 'Expected a link footer section');
    const footer = footerMatch[1];
    const page1Count = (footer.match(/example\.com\/page1/g) || []).length;
    assert.ok(page1Count <= 1, `Expected at most 1 page1 link in footer, got ${page1Count}`);
  });
});

describe('cleanHtml', () => {
  it('strips script tags', () => {
    const html = '<div><p>Hello</p><script>alert("xss")</script></div>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('<script'), 'Output must not contain <script>');
    assert.ok(result.includes('Hello'), 'Content must be preserved');
  });

  it('strips style tags', () => {
    const html = '<div><style>.evil{behavior:url(xss.htc)}</style><p>Content</p></div>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('<style'), 'Output must not contain <style>');
  });

  it('strips iframe, object, embed tags', () => {
    const html =
      '<div><iframe src="evil.com"></iframe><object data="evil.swf"></object><embed src="evil.swf"><p>Safe</p></div>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('<iframe'), 'Output must not contain <iframe>');
    assert.ok(!result.includes('<object'), 'Output must not contain <object>');
    assert.ok(!result.includes('<embed'), 'Output must not contain <embed>');
  });
});
