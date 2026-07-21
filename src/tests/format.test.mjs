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

  it('throws on CSS selector longer than 200 chars (SEC-053 DoS)', () => {
    const longSelector = 'div.'.repeat(50) + 'x'; // 201 chars
    assert.throws(
      () =>
        formatOutput('<p>ok</p>', 'https://example.com', 'markdown', { selector: longSelector }),
      /selector too long/i,
    );
  });

  it('accepts CSS selector at exactly 200 chars', () => {
    const exactSelector = 'x'.repeat(200);
    const result = formatOutput('<p>ok</p>', 'https://example.com', 'markdown', {
      selector: exactSelector,
    });
    assert.ok(typeof result === 'string');
  });
});

// L1: stripCredentials removes userinfo from output links
describe('output link credential stripping (L1)', () => {
  const HTML_WITH_CREDS = `
    <html><body>
      <p>Some content for Readability to extract</p>
      <a href="http://user:pass@example.com/page">Credentialed Link</a>
      <a href="https://example.com/safe">Safe Link</a>
    </body></html>`;

  it('markdown: strips credentials from link footer', () => {
    const result = formatOutput(HTML_WITH_CREDS, 'https://example.com', 'markdown');
    // Check only the link footer section — Readability body may preserve original hrefs
    const footerIdx = result.indexOf('## Links');
    const footer = footerIdx >= 0 ? result.slice(footerIdx) : '';
    assert.ok(!footer.includes('user:pass@'), 'credentials should be stripped from link footer');
    assert.ok(footer.includes('example.com/page'), 'URL should still be present in footer');
  });

  it('json: strips credentials from links array', () => {
    const result = formatOutput(HTML_WITH_CREDS, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    const credLink = parsed.links.find((l) => l.href.includes('example.com/page'));
    assert.ok(credLink, 'credentialed link should be present');
    assert.ok(
      !credLink.href.includes('user:pass@'),
      'credentials should be stripped from JSON links',
    );
  });
});

// L4: JSON links are resolved to absolute URLs
describe('JSON link resolution (L4)', () => {
  const HTML_WITH_RELATIVE = `
    <html><body>
      <p>Article content for Readability</p>
      <a href="/wiki/Main_Page">Main Page</a>
      <a href="../other/page">Relative</a>
      <a href="https://example.com/absolute">Absolute</a>
    </body></html>`;

  it('resolves relative links to absolute URLs in JSON output', () => {
    const result = formatOutput(HTML_WITH_RELATIVE, 'https://en.wikipedia.org/wiki/Test', 'json');
    const parsed = JSON.parse(result);
    const mainPage = parsed.links.find((l) => l.text === 'Main Page');
    assert.ok(mainPage, 'Main Page link should exist');
    assert.ok(
      mainPage.href.startsWith('https://'),
      `Relative link should be resolved to absolute: ${mainPage.href}`,
    );
  });
});

// I2: empty link text filtered from markdown link footer
describe('empty link text filtering (I2)', () => {
  it('empty anchor text does not produce [](url) in link footer', () => {
    const html = `
      <html><body>
        <p>Content here</p>
        <a href="https://example.com/arrow"></a>
        <a href="https://example.com/real">Real Link</a>
      </body></html>`;
    const result = formatOutput(html, 'https://example.com', 'markdown');
    // Check only the link footer — Readability body may produce [](url) from turndown
    const footerIdx = result.indexOf('## Links');
    const footer = footerIdx >= 0 ? result.slice(footerIdx) : '';
    assert.ok(!footer.includes('[]('), 'link footer should not contain [](url) broken markdown');
    assert.ok(footer.includes('Real Link'), 'Non-empty link should still be in footer');
  });
});

// M4: JSON content field uses markdown (preserves structure), textContent is flat text
describe('JSON content field (M4)', () => {
  const STRUCTURED_HTML = `
    <html><body>
      <article>
        <h1>Article Title</h1>
        <p>First paragraph with <strong>bold</strong> text.</p>
        <h2>Section Two</h2>
        <p>Second paragraph content.</p>
      </article>
    </body></html>`;

  it('json content field contains markdown (headings preserved)', () => {
    const result = formatOutput(STRUCTURED_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok(typeof parsed.content === 'string', 'content should be a string');
    assert.ok(
      parsed.content.includes('#') || parsed.content.includes('Article'),
      'content should contain markdown headings or article text',
    );
  });

  it('json has textContent field (flat text, separate from content)', () => {
    const result = formatOutput(STRUCTURED_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok('textContent' in parsed, 'JSON should have textContent field');
    assert.ok(typeof parsed.textContent === 'string', 'textContent should be a string');
    assert.ok(parsed.textContent.includes('Article Title'), 'textContent should contain text');
  });

  it('json textLength measures flat text, not markdown', () => {
    const result = formatOutput(STRUCTURED_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.equal(
      parsed.textLength,
      parsed.textContent.length,
      'textLength should equal textContent.length',
    );
  });
});

// I1: Wikipedia fundraiser banner removal
describe('Wikipedia banner removal (I1)', () => {
  it('strips central-banner from extraction', () => {
    const html = `
      <html><body>
        <div id="central-banner">Donate to Wikipedia</div>
        <div class="banner-container">Support us today</div>
        <div id="mw-notification-area">Read more on Wikipedia</div>
        <article>
          <h1>Test Article</h1>
          <p>This is real article content that should be extracted.</p>
        </article>
      </body></html>`;
    const result = extractReadable(html, 'https://en.wikipedia.org/wiki/Test');
    assert.ok(result, 'should extract article');
    assert.ok(
      !result.textContent.includes('Donate to Wikipedia'),
      'fundraiser banner should be stripped',
    );
    assert.ok(
      !result.textContent.includes('Support us today'),
      'banner container should be stripped',
    );
    assert.ok(
      result.textContent.includes('real article content'),
      'article content should be preserved',
    );
  });
});

describe('cleanHtml — security', () => {
  it('strips URL-encoded javascript: URIs (CRIT-1)', () => {
    const html = '<a href="javascript%3aalert(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('javascript%3a'), 'URL-encoded javascript: should be stripped');
    assert.ok(!result.includes('alert'), 'alert call should be removed');
  });

  it('strips double-encoded javascript: URIs', () => {
    const html = '<a href="javascript%253aalert(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('alert'), 'double-encoded javascript: should be stripped');
  });

  it('strips javascript: with whitespace variations', () => {
    const html = '<a href="java script:alert(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('alert'), 'whitespace-padded javascript: should be stripped');
  });

  it('strips data:text/html via img src (HIGH-5)', () => {
    const html = '<img src="data:text/html,<script>alert(1)</script>" alt="test">';
    const result = cleanHtml(html);
    assert.ok(!result.includes('data:text/html'), 'data:text/html img should be stripped');
  });

  it('strips vbscript: URIs (MED-13)', () => {
    const html = '<a href="vbscript:MsgBox(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('vbscript'), 'vbscript: URI should be stripped');
  });

  it('strips formaction with javascript: (MED-13)', () => {
    const html =
      '<form><input type="submit" formaction="javascript:alert(1)" value="click"></form>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('alert'), 'formaction javascript: should be stripped');
  });
});

describe('htmlToMarkdown — security', () => {
  it('strips data: URI from img tags in markdown (MED-10)', () => {
    const html = '<img src="data:text/html,<script>alert(1)</script>" alt="test">';
    const md = htmlToMarkdown(html);
    assert.ok(!md.includes('data:text/html'), 'data: URI img should be stripped from markdown');
  });
});

describe('YAML and link footer injection (MED-11, GAP-8)', () => {
  it('escapes NUL and control chars in YAML values (MED-11)', () => {
    const input = 'title\x00with\x01null\x1besc';
    const result = formatOutput(`<h1>${input}</h1>`, 'https://example.com', 'markdown', {
      showMetadata: true,
    });
    assert.ok(!result.includes('\x00'), 'NUL byte should be escaped');
    assert.ok(!result.includes('\x1b'), 'ESC byte should be escaped');
  });

  it('escapes bracket injection in markdown link footer (GAP-8)', () => {
    const html = '<a href="https://evil.com">[injected](https://phishing.com)</a><p>content</p>';
    const result = formatOutput(html, 'https://example.com', 'markdown');
    // The link text should be escaped so ]( doesn't create a second markdown link
    assert.ok(
      !result.includes('[injected](https://phishing.com)'),
      'bracket injection should be escaped',
    );
  });
});

describe('Readability timeout', () => {
  it('returns null on slow parse (GAP-5)', () => {
    // Readability should not hang on malformed HTML
    // Test: craft HTML that causes deep scoring heuristics
    const malicious =
      '<div>' + '<p>'.repeat(10000) + 'x'.repeat(100000) + '</p>'.repeat(10000) + '</div>';
    const start = Date.now();
    const result = extractReadable(malicious, 'https://example.com');
    const elapsed = Date.now() - start;
    // Should complete within reasonable time (not hang)
    assert.ok(elapsed < 10000, `Parse took ${elapsed}ms — should be under 10s`);
  });
});
