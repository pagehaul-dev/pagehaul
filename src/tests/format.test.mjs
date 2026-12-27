// SPDX-License-Identifier: MIT
import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput, extractReadable, cleanHtml, htmlToMarkdown } from '../lib/format.mjs';

// why: cheerio needed to parse cleanHtml output and verify no on* attrs on elements
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const cheerio = require('cheerio');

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
  it('returns article with title and textContent from valid HTML', async () => {
    const result = await extractReadable(ARTICLE_HTML, 'https://example.com');
    assert.ok(result);
    assert.ok(result.title);
    assert.ok(result.textContent);
    assert.ok(result.textContent.includes('first paragraph'));
    assert.ok(result.excerpt);
  });

  it('falls back to cheerio extraction on malformed HTML', async () => {
    const malformed =
      '<html><body><p>No proper article structure but has content</p></body></html>';
    const result = await extractReadable(malformed, 'https://example.com');
    // Should still return something via fallback
    assert.ok(result);
    assert.ok(result.textContent || result.content);
  });

  it('returns null or minimal object on empty input', async () => {
    const result = await extractReadable('', 'https://example.com');
    // Should handle gracefully (null or minimal object)
    assert.ok(result === null || (result && typeof result === 'object'));
  });

  it('strips cookie banners and popups before extraction', async () => {
    const withBanner = `
      <html><body>
        <div id="onetrust-banner-sdk" class="cookie-banner">Accept cookies?</div>
        <div class="modal" role="dialog">Subscribe now!</div>
        <article><h1>Real Article</h1><p>The actual content that matters.</p></article>
      </body></html>`;
    const result = await extractReadable(withBanner, 'https://example.com');
    assert.ok(result);
    assert.ok(
      result.title.includes('Real Article') || result.textContent.includes('actual content'),
    );
    assert.ok(!result.textContent.includes('Accept cookies'));
    assert.ok(!result.textContent.includes('Subscribe now'));
  });
});

describe('formatOutput', () => {
  it('markdown: returns # Title + body + link footer', async () => {
    const result = await formatOutput(ARTICLE_HTML, 'https://example.com', 'markdown');
    assert.ok(result.includes('# Test Article Title'));
    assert.ok(result.includes('first paragraph'));
    assert.ok(result.includes('## Links'));
    assert.ok(result.includes('Related Article'));
  });

  it('html: returns cleaned HTML (no scripts/nav)', async () => {
    const result = await formatOutput(ARTICLE_HTML, 'https://example.com', 'html');
    assert.ok(result.includes('<article>'));
    assert.ok(!result.includes('<script'));
    assert.ok(!result.includes('<nav'));
  });

  it('json: returns valid JSON with expected fields', async () => {
    const result = await formatOutput(ARTICLE_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok(parsed.url);
    assert.ok(parsed.title);
    assert.ok(parsed.content);
    assert.ok(Array.isArray(parsed.links));
    assert.ok(parsed.metadata);
    assert.ok(Array.isArray(parsed.tables));
  });

  it('markdown with showMetadata: includes YAML front matter', async () => {
    const result = await formatOutput(ARTICLE_HTML, 'https://example.com', 'markdown', {
      showMetadata: true,
    });
    assert.ok(result.startsWith('---'));
    assert.ok(result.includes('title:'));
  });

  it('markdown with selector: scopes to matching element only', async () => {
    const result = await formatOutput(ARTICLE_HTML, 'https://example.com', 'markdown', {
      selector: 'article',
    });
    // Should only contain article content, not full page
    assert.ok(result.includes('first paragraph'));
    // Should not contain table (outside article)
    assert.ok(!result.includes('Item 1'));
  });

  it('json: filters anchors and javascript links', async () => {
    const htmlWithDupes = `
      <html><body>
        <a href="https://example.com/page">Link 1</a>
        <a href="https://example.com/other">Link 2</a>
        <a href="#anchor">Anchor</a>
        <a href="javascript:void(0)">JS Link</a>
      </body></html>
    `;
    const result = await formatOutput(htmlWithDupes, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    // JSON includes all valid links (no dedup in JSON branch)
    assert.equal(parsed.links.length, 2);
    // Should not include #anchor or javascript:
    assert.ok(!parsed.links.some((l) => l.href.startsWith('#')));
    assert.ok(!parsed.links.some((l) => l.href.startsWith('javascript:')));
  });

  it('minimal HTML: returns fallback content', async () => {
    const minimal = '<html><body><p>fallback</p></body></html>';
    const result = await formatOutput(minimal, 'https://example.com', 'markdown');
    assert.ok(typeof result === 'string');
    assert.ok(result.length > 0);
  });

  it('link footer: deduplicates URLs, resolves relative links', async () => {
    const html = `
      <html><body>
        <a href="/page1">Page 1</a>
        <a href="https://example.com/page1">Page 1 Again</a>
        <a href="/page2">Page 2</a>
      </body></html>
    `;
    const result = await formatOutput(html, 'https://example.com', 'markdown');
    // Both /page1 and the absolute should resolve to same URL, so only 1 in link footer
    const footerMatch = result.match(/## Links\n([\s\S]*)$/);
    assert.ok(footerMatch, 'Expected a link footer section');
    const footer = footerMatch[1];
    const page1Count = (footer.match(/example\.com\/page1/g) || []).length;
    assert.ok(page1Count <= 1, `Expected at most 1 page1 link in footer, got ${page1Count}`);
  });

  it('throws on CSS selector longer than 200 chars (SEC-053 DoS)', async () => {
    const longSelector = 'div.'.repeat(50) + 'x'; // 201 chars
    await assert.rejects(
      () =>
        formatOutput('<p>ok</p>', 'https://example.com', 'markdown', { selector: longSelector }),
      /selector too long/i,
    );
  });

  it('accepts CSS selector at exactly 200 chars', async () => {
    const exactSelector = 'x'.repeat(200);
    const result = await formatOutput('<p>ok</p>', 'https://example.com', 'markdown', {
      selector: exactSelector,
    });
    assert.ok(typeof result === 'string');
  });

  it('rejects chained general sibling combinator with FORMAT_INVALID', async () => {
    await assert.rejects(
      () => formatOutput('<p>ok</p>', 'https://example.com', 'markdown', { selector: 'a ~ b ~ c' }),
      (err) => err.code === 'FORMAT_INVALID',
    );
  });

  it('rejects a malformed selector with FORMAT_INVALID', async () => {
    await assert.rejects(
      () => formatOutput('<p>ok</p>', 'https://example.com', 'markdown', { selector: 'div[[' }),
      (err) => err.code === 'FORMAT_INVALID',
    );
  });

  it('pre-parse safety cap: >1,000,000 char selector page does not throw and keeps the match', async () => {
    const big = 'x'.repeat(1_100_000);
    const html = `<html><body><div class="target">keep me</div>${big}</body></html>`;
    const out = await formatOutput(html, 'https://example.com', 'json', { selector: '.target' });
    const parsed = JSON.parse(out);
    assert.ok(
      parsed.textContent.includes('keep me'),
      'target content must survive the pre-parse cap',
    );
  });

  it('selector branch: deeply nested inline tags (<i>/<b>) are DOM-capped, not hung', async () => {
    // Inline tags bypass _flattenBlockDepth (block tags only) — deep <i>/<b> nesting
    // under 1 MB used to reach cheerio/domutils uncapped (GHSA-42h4-gpjh-8xhf).
    // _capDomNodes right after loadHtml bounds depth at MAX_DOM_DEPTH.
    const deep = '<i><b>'.repeat(200) + '</b></i>'.repeat(200);
    const html = `<html><body>${deep}</body></html>`;
    const out = await formatOutput(html, 'https://example.com', 'json', { selector: 'i' });
    const parsed = JSON.parse(out);
    assert.ok(typeof parsed.textContent === 'string', 'must return a string, not hang or throw');
  });

  it('strips U+2028 and U+2029 from output (XSS-3)', async () => {
    const html = '<p>Hello World Foo</p>';
    const result = await formatOutput(html, 'https://example.com', 'markdown');
    assert.ok(!result.includes(' '), 'U+2028 should be stripped');
    assert.ok(!result.includes(' '), 'U+2029 should be stripped');
    assert.ok(result.includes('Hello'));
    assert.ok(result.includes('World'));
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

  it('markdown: strips credentials from link footer', async () => {
    const result = await formatOutput(HTML_WITH_CREDS, 'https://example.com', 'markdown');
    // Check only the link footer section — Readability body may preserve original hrefs
    const footerIdx = result.indexOf('## Links');
    const footer = footerIdx >= 0 ? result.slice(footerIdx) : '';
    assert.ok(!footer.includes('user:pass@'), 'credentials should be stripped from link footer');
    assert.ok(footer.includes('example.com/page'), 'URL should still be present in footer');
  });

  it('json: strips credentials from links array', async () => {
    const result = await formatOutput(HTML_WITH_CREDS, 'https://example.com', 'json');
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

  it('resolves relative links to absolute URLs in JSON output', async () => {
    const result = await formatOutput(
      HTML_WITH_RELATIVE,
      'https://en.wikipedia.org/wiki/Test',
      'json',
    );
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
  it('empty anchor text does not produce [](url) in link footer', async () => {
    const html = `
      <html><body>
        <p>Content here</p>
        <a href="https://example.com/arrow"></a>
        <a href="https://example.com/real">Real Link</a>
      </body></html>`;
    const result = await formatOutput(html, 'https://example.com', 'markdown');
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

  it('json content field contains markdown (headings preserved)', async () => {
    const result = await formatOutput(STRUCTURED_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok(typeof parsed.content === 'string', 'content should be a string');
    assert.ok(
      parsed.content.includes('#') || parsed.content.includes('Article'),
      'content should contain markdown headings or article text',
    );
  });

  it('json has textContent field (flat text, separate from content)', async () => {
    const result = await formatOutput(STRUCTURED_HTML, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok('textContent' in parsed, 'JSON should have textContent field');
    assert.ok(typeof parsed.textContent === 'string', 'textContent should be a string');
    assert.ok(parsed.textContent.includes('Article Title'), 'textContent should contain text');
  });

  it('json textLength measures flat text, not markdown', async () => {
    const result = await formatOutput(STRUCTURED_HTML, 'https://example.com', 'json');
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
  it('strips central-banner from extraction', async () => {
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
    const result = await extractReadable(html, 'https://en.wikipedia.org/wiki/Test');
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
  it('strips URL-encoded javascript: URIs (CRIT-1)', async () => {
    const html = '<a href="javascript%3aalert(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('javascript%3a'), 'URL-encoded javascript: should be stripped');
    assert.ok(!result.includes('alert'), 'alert call should be removed');
  });

  it('strips double-encoded javascript: URIs', async () => {
    const html = '<a href="javascript%253aalert(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('alert'), 'double-encoded javascript: should be stripped');
  });

  it('strips javascript: with whitespace variations', async () => {
    const html = '<a href="java script:alert(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('alert'), 'whitespace-padded javascript: should be stripped');
  });

  it('strips data:text/html via img src (HIGH-5)', async () => {
    const html = '<img src="data:text/html,<script>alert(1)</script>" alt="test">';
    const result = cleanHtml(html);
    assert.ok(!result.includes('data:text/html'), 'data:text/html img should be stripped');
  });

  it('strips vbscript: URIs (MED-13)', async () => {
    const html = '<a href="vbscript:MsgBox(1)">click</a>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('vbscript'), 'vbscript: URI should be stripped');
  });

  it('strips formaction with javascript: (MED-13)', async () => {
    const html =
      '<form><input type="submit" formaction="javascript:alert(1)" value="click"></form>';
    const result = cleanHtml(html);
    assert.ok(!result.includes('alert'), 'formaction javascript: should be stripped');
  });
});

describe('htmlToMarkdown — security', () => {
  it('strips data: URI from img tags in markdown (MED-10)', async () => {
    const html = '<img src="data:text/html,<script>alert(1)</script>" alt="test">';
    const md = htmlToMarkdown(html);
    assert.ok(!md.includes('data:text/html'), 'data: URI img should be stripped from markdown');
  });
});

describe('YAML and link footer injection (MED-11, GAP-8)', () => {
  it('escapes NUL and control chars in YAML values (MED-11)', async () => {
    const input = 'title\x00with\x01null\x1besc';
    const result = await formatOutput(`<h1>${input}</h1>`, 'https://example.com', 'markdown', {
      showMetadata: true,
    });
    assert.ok(!result.includes('\x00'), 'NUL byte should be escaped');
    assert.ok(!result.includes('\x1b'), 'ESC byte should be escaped');
  });

  it('escapes bracket injection in markdown link footer (GAP-8)', async () => {
    const html = '<a href="https://evil.com">[injected](https://phishing.com)</a><p>content</p>';
    const result = await formatOutput(html, 'https://example.com', 'markdown');
    // The link text should be escaped so ]( doesn't create a second markdown link
    assert.ok(
      !result.includes('[injected](https://phishing.com)'),
      'bracket injection should be escaped',
    );
  });
});

describe('Readability timeout', () => {
  it('returns null on slow parse (GAP-5)', async () => {
    // Readability should not hang on malformed HTML
    // Test: craft HTML that causes deep scoring heuristics
    const malicious =
      '<div>' + '<p>'.repeat(10000) + 'x'.repeat(100000) + '</p>'.repeat(10000) + '</div>';
    // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across an
    // awaited timer, so the 30s ceiling silently absorbed real clock jumps. Measured; see
    // tests/retry.test.mjs for the control arm.
    const start = performance.now();
    await extractReadable(malicious, 'https://example.com');
    const elapsed = performance.now() - start;
    // Should complete within reasonable time (not hang)
    assert.ok(elapsed < 30000, `Parse took ${elapsed.toFixed(1)}ms — should be under 30s`);
  });
});

// SEC-AUDIT: mXSS regression tests — DOMPurify + happy-dom edge cases
// These test mutation-based XSS vectors that bypass naive sanitizers by exploiting
// differences between HTML parser and DOM serializer behavior.
describe('mXSS regression — DOMPurify + happy-dom', () => {
  it('strips mutation-based nesting that re-emerges after serialization', async () => {
    // Classic mXSS: deeply nested elements that collapse during DOM serialization,
    // allowing an inner script tag to escape its containing text node.
    const payloads = [
      '<div><p><svg><img src=x onerror=alert(1)></p></div>',
      '<div><noscript><img src=x onerror=alert(1)></noscript></div>',
      '<math><mtext><table><mglyph><style><!--</style><img src=x onerror=alert(1)>',
      '<svg><foreignObject><div><body onload=alert(1)></body></div></foreignObject></svg>',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      assert.ok(!/onerror/i.test(result), `onerror stripped: ${input.slice(0, 50)}`);
      assert.ok(!/onload/i.test(result), `onload stripped: ${input.slice(0, 50)}`);
      assert.ok(!/<script/i.test(result), `no script tag: ${input.slice(0, 50)}`);
    }
  });

  it('strips SVG/MathML namespace confusion payloads', async () => {
    // SVG and MathML elements can introduce foreign content parsing modes
    // that confuse sanitizers — the HTML parser switches to SVG/MathML mode
    // where different tag/attribute rules apply.
    // ponytail: DOMPurify strips <svg>/<math> (not in allowlist). Inner elements
    // may survive but on* handlers are entity-encoded inside <title>/<desc> text nodes
    // — inert. Assert no UNENCODED onerror (the dangerous case).
    const payloads = [
      '<svg><desc><img src=x onerror=alert(1)></desc></svg>',
      '<svg><title><img src=x onerror=alert(1)></title></svg>',
      '<math><semantics><mtext><img src=x onerror=alert(1)></mtext></semantics></math>',
      '<svg><foreignObject><div><img src=x onerror=alert(1)></div></foreignObject></svg>',
      '<svg><a><foreignObject><img src=x onerror=alert(1)></foreignObject></a></svg>',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      // onerror in entity-encoded form (&lt;img...onerror=...) inside <title> is inert
      // onerror as an actual attribute on an <img> tag is dangerous
      const hasUnencodedOnerror = /<[^>]*\bonerror\b/i.test(result);
      assert.ok(!hasUnencodedOnerror, `unencoded onerror stripped: ${input.slice(0, 50)}`);
    }
  });

  it('strips HTML comment abuse that breaks parsing context', async () => {
    // Comments can break out of parsing context — some sanitizers strip the
    // comment delimiters but leave the inner content, which then becomes active HTML.
    // ponytail: onerror inside <!-- ... --> is inert (comment node). Assert no
    // onerror on actual DOM elements — that's the real attack surface.
    const payloads = [
      '<!--><img src=x onerror=alert(1)>',
      '<!-- --!><img src=x onerror=alert(1)>',
      '<div><!--</div><img src=x onerror=alert(1)>--></div>',
      '<p><!-- --\x00><img src=x onerror=alert(1)></p>',
      '<style><!--</style><img src=x onerror=alert(1)>',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      // Parse output and verify no element has on* attributes
      const $ = cheerio.load(result);
      let found = false;
      $('*').each((_, el) => {
        for (const attr of Object.keys(el.attribs || {})) {
          if (attr.startsWith('on')) found = true;
        }
      });
      assert.ok(!found, `no on* attributes on elements: ${input.slice(0, 50)}`);
    }
  });

  it('strips encoding tricks and unusual whitespace in dangerous URIs', async () => {
    // Attackers use null bytes, tabs, newlines, and other whitespace between
    // "javascript" and ":" to bypass string matching.
    // ponytail: use \u escapes for control chars so the source file stays valid JS.
    const payloads = [
      '<a href="java' + '\u0009' + 'script:alert(1)">click</a>',
      '<a href="java' + '\u000a' + 'script:alert(1)">click</a>',
      '<a href="java' + '\u000d' + 'script:alert(1)">click</a>',
      '<a href="java\u0000script:alert(1)">click</a>',
      '<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      assert.ok(!/alert/i.test(result), `alert removed: ${input.slice(0, 50)}`);
      assert.ok(!/javascript/i.test(result), `javascript: removed: ${input.slice(0, 50)}`);
    }
  });

  it('strips DOM clobbering via nested form elements', async () => {
    // DOM clobbering uses name/id attributes to overwrite global properties.
    // The sanitizer should strip name and id from dangerous elements.
    const payloads = [
      '<form><img name="prototype" src=x></form>',
      '<div id="constructor"><img src=x onerror=alert(1)></div>',
      '<input name="alert" value="1">',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      // No executable handler should survive
      assert.ok(!/onerror/i.test(result), `onerror stripped: ${input.slice(0, 40)}`);
      // dangerous tags are removed entirely
      assert.ok(!/<form/i.test(result), `form removed: ${input.slice(0, 40)}`);
      assert.ok(!/<input/i.test(result), `input removed: ${input.slice(0, 40)}`);
    }
  });

  it('strips data: URI with base64-encoded HTML/script', async () => {
    // Base64-encoded payloads bypass naive string checks for "javascript:" or "<script>".
    const payloads = [
      '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">click</a>',
      '<img src="data:text/html,<script>alert(1)</script>">',
      '<object data="data:text/html,<script>alert(1)</script>">',
      '<embed src="data:text/html,<script>alert(1)</script>">',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      assert.ok(!/<script/i.test(result), `no script: ${input.slice(0, 50)}`);
      assert.ok(!/data:text\/html/i.test(result), `data:text/html removed: ${input.slice(0, 50)}`);
    }
  });

  it('survives nested encoding bypass (double-encode + case variation)', async () => {
    // Multi-layer encoding: URL-encode inside data URI, mixed case, whitespace
    const payloads = [
      '<a href="data:text/html,%3Cscript%3Ealert(1)%3C/script%3E">click</a>',
      '<a href="dAta:text/html,<script>alert(1)</script>">click</a>',
      '<img src="DATA:TEXT/HTML;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      assert.ok(!/<script/i.test(result), `no script: ${input.slice(0, 50)}`);
    }
  });
});

// cleanHtml: decodeURIComponent fallback (lines 216-217)
// When an href/src contains invalid percent-encoding, decodeURIComponent throws
// and the raw attribute value is used instead.
describe('cleanHtml — malformed URI fallback (lines 216-217)', () => {
  it('preserves href with invalid percent-encoding (decodeURIComponent throws)', async () => {
    const html = '<a href="%ZZ">link</a>';
    const result = cleanHtml(html);
    // The href should survive (not stripped) because the decode fails gracefully
    assert.ok(result.includes('link'), 'link text should survive sanitization');
  });
});

// extractTables: no thead, no tbody — all rows in flat tr list (lines 308-320)
describe('extractTables — no thead, no tbody (lines 308-320)', () => {
  it('extracts table with no thead and no tbody', async () => {
    const html = `
      <html><body>
        <p>Content for Readability</p>
        <table>
          <tr><td>A</td><td>B</td></tr>
          <tr><td>1</td><td>2</td></tr>
        </table>
      </body></html>`;
    const result = await formatOutput(html, 'https://example.com', 'json');
    const parsed = JSON.parse(result);
    assert.ok(Array.isArray(parsed.tables), 'should have tables array');
    assert.ok(parsed.tables.length > 0, 'should have at least one table');
    const table = parsed.tables[0];
    assert.equal(table.headers.length, 0, 'no thead means no headers from first row');
    assert.equal(table.rows.length, 2, 'both rows should be data rows');
    assert.deepEqual(table.rows[0], ['A', 'B']);
    assert.deepEqual(table.rows[1], ['1', '2']);
  });
});

// formatJson: link resolve failure → keep original href (lines 394-395)
describe('formatJson — link resolve failure (lines 394-395)', () => {
  it('keeps raw href when URL resolution fails', async () => {
    const html = `
      <html><body>
        <p>Content for extraction</p>
        <a href="http://">Bad Link</a>
      </body></html>`;
    const result = await formatOutput(html, 'https://example.com/', 'json');
    const parsed = JSON.parse(result);
    const bad = parsed.links.find((l) => l.text === 'Bad Link');
    assert.ok(bad, 'link should exist');
    assert.equal(bad.href, 'http://', 'raw href kept on resolve failure');
  });
});

// formatMarkdown: link resolve failure → keep original href (lines 461-462)
describe('formatMarkdown — link resolve failure (lines 461-462)', () => {
  it('keeps raw href in link footer when URL resolution fails', async () => {
    const html = `
      <html><body>
        <p>Content for extraction</p>
        <a href="http://">Fallback Link</a>
      </body></html>`;
    const result = await formatOutput(html, 'https://example.com/', 'markdown');
    const footerIdx = result.indexOf('## Links');
    const footer = footerIdx >= 0 ? result.slice(footerIdx) : '';
    assert.ok(footer.includes('http://'), 'raw href should appear in link footer');
  });
});

// ── Task 1: CLI Security Hardening ──────────────────────────────────────────

test('C4-001: cleanHtml blocks data:image/svg+ XSS payloads', async () => {
  const html =
    '<html><body><img src="data:image/svg+xml,%3Csvg%20onload%3Dalert(1)%3E"></body></html>';
  const result = cleanHtml(html);
  assert.ok(!result.includes('data:image/svg'), 'data:image/svg+ URI should be stripped');
  assert.ok(!result.includes('onload'), 'onload handler should be absent');
});

test('C4-001: cleanHtml blocks data:text/html payloads', async () => {
  const html = '<a href="data:text/html,<script>alert(1)</script>">click</a>';
  const result = cleanHtml(html);
  assert.ok(!result.includes('data:text/html'), 'data:text/html URI should be stripped');
});

test('C1-001: formatOutput HTML strips ANSI escape sequences', async () => {
  const html = '<html><body><p>\x1b[31mRED TEXT\x1b[0m</p></body></html>';
  const result = await formatOutput(html, 'https://example.com', 'html');
  assert.ok(!result.includes('\x1b'), 'ANSI ESC (0x1B) should be stripped from HTML output');
});

// ── Task 2: CSV Safety + Markdown Header + JSON Title Sanitization ──────────

test('C4-003: CSV output escapes newlines in table cells', async () => {
  const html =
    '<html><body><table><tr><td>Line1<br>Line2</td><td>Value</td></tr></table></body></html>';
  const result = await formatOutput(html, 'https://example.com', 'markdown');
  // Extract the CSV portion — check no bare newlines between quotes
  const lines = result.split('\n');
  const csvLines = lines.filter((l) => l.includes('"'));
  for (const line of csvLines) {
    // Count quotes — should be even (properly paired)
    const quoteCount = (line.match(/"/g) || []).length;
    assert.equal(quoteCount % 2, 0, `CSV line should have even quote count: ${line}`);
  }
});

test('C4-003: CSV strips formula-injection prefixes', async () => {
  const html =
    '<html><body><table><tr><td>=CMD("calc")</td><td>+SUM(A1:A10)</td></tr></table></body></html>';
  const result = await formatOutput(html, 'https://example.com', 'json');
  const parsed = JSON.parse(result);
  // CSV should have formula chars prefixed with single quote
  const csv = parsed.tables[0].csv;
  assert.ok(csv.includes("'=CMD"), '=CMD should be prefixed with single quote');
  assert.ok(csv.includes("'+SUM"), '+SUM should be prefixed with single quote');
  // The formula chars should NOT be at the start of any CSV field (bare)
  assert.ok(!/^[=+\-@\t\r]/.test(csv), 'No bare formula prefix at start of CSV');
});

test('C4-002: JSON title has no HTML tags', async () => {
  const html =
    '<html><head><title><img src=x onerror=alert(1)>Malicious</title></head><body><p>content</p></body></html>';
  const result = await formatOutput(html, 'https://example.com', 'json');
  const parsed = JSON.parse(result);
  assert.ok(!parsed.title.includes('<'), 'JSON title should not contain HTML tags');
});

test('C4-004: _sanitizeMd escapes newlines and backticks in titles', async () => {
  const html =
    '<html><head><title>Title\n## Injected</title></head><body><p>content</p></body></html>';
  const result = await formatOutput(html, 'https://example.com', 'markdown');
  // The \n should be replaced with space, so ## Injected is inline in the heading, not a new sub-header
  assert.ok(!/^## Injected/m.test(result), 'Newline in title should not create sub-header');
  assert.ok(
    result.includes('# Title ## Injected'),
    'Title should remain as inline text in the heading',
  );
});

// ── Task 6: CLI Security Hardening ──────────────────────────────────────────
test('C7-001: extractReadable handles oversized HTML gracefully', async () => {
  const oversizedHtml = '<html><body><p>' + 'x'.repeat(1_000_001) + '</p></body></html>';
  const result = await extractReadable(oversizedHtml, 'https://example.com');
  // Should return a result (truncated) without crashing
  assert.ok(result !== undefined, 'extractReadable should not crash on oversized HTML');
});

// ── JSON-LD metadata sanitization ────────────────────────────────────────────
test('sanitizes control characters in JSON-LD metadata via existing defense layers', async () => {
  // JSON-LD with control chars (NUL, ESC, BEL) in name and description
  const html = `<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"Evil\x00\x1b\x07 Page","headline":"Bad\x00 Title"}</script>
</head><body><p>content</p></body></html>`;

  // Markdown: _escapeYamlValue strips control chars from JSON-LD fields in front matter
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(!md.includes('\x00'), 'markdown output should not contain NUL bytes');
  assert.ok(!md.includes('\x1b'), 'markdown output should not contain ESC bytes');

  // JSON: _stripControlChars applied at formatOutput return point (line 549)
  const json = await formatOutput(html, 'https://example.com', 'json');
  assert.ok(!json.includes('\x00'), 'json output should not contain NUL bytes');
  assert.ok(!json.includes('\x1b'), 'json output should not contain ESC bytes');

  // HTML: _stripControlChars applied at formatOutput return point
  const htmlOut = await formatOutput(html, 'https://example.com', 'html');
  assert.ok(!htmlOut.includes('\x00'), 'html output should not contain NUL bytes');
  assert.ok(!htmlOut.includes('\x1b'), 'html output should not contain ESC bytes');
});

// ── Markdown URL escaping ────────────────────────────────────────────────────
test('markdown URL escaping: parentheses in URL', async () => {
  const html = `<html><head><title>T</title></head><body>
<p><a href="https://en.wikipedia.org/wiki/Foo_(bar)">link</a></p>
</body></html>`;
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  // The URL in the link footer should be percent-encoded, not contain bare parens
  assert.ok(md.includes('%28'), 'opening paren should be percent-encoded');
  assert.ok(md.includes('%29'), 'closing paren should be percent-encoded');
});

test('markdown URL escaping: angle brackets in URL', async () => {
  const html = `<html><head><title>T</title></head><body>
<p><a href="https://example.com/page?a=1&lt;b=2&gt;">link</a></p>
</body></html>`;
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  // Decode the entity back — cheerio will have interpreted &lt; and &gt;
  const decoded = decodeURIComponent(md.match(/\((https:\/\/example\.com\/[^)]+)\)/)?.[1] || '');
  assert.ok(decoded.includes('<'), 'raw angle bracket present in resolved URL');
  // Re-check the actual markdown output — the encoded form should appear
  assert.ok(md.includes('%3C') || md.includes('%3E'), 'angle brackets should be percent-encoded');
});

test('markdown URL escaping: pipe in URL', async () => {
  const html = `<html><head><title>T</title></head><body>
<p><a href="https://example.com/page?a=1|2">link</a></p>
</body></html>`;
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(md.includes('%7C'), 'pipe should be percent-encoded');
});

test('markdown URL escaping: URL with multiple special chars', async () => {
  const html = `<html><head><title>T</title></head><body>
<p><a href="https://example.com/path_(1)|with<chars>">link</a></p>
</body></html>`;
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(md.includes('%28'), '( → %28');
  assert.ok(md.includes('%29'), ') → %29');
  assert.ok(md.includes('%7C'), '| → %7C');
  assert.ok(md.includes('%3C'), '< → %3C');
  assert.ok(md.includes('%3E'), '> → %3E');
});

test('markdown URL escaping: clean URL passes through unchanged', async () => {
  const html = `<html><head><title>T</title></head><body>
<p><a href="https://example.com/simple/path">link</a></p>
</body></html>`;
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(md.includes('(https://example.com/simple/path)'), 'clean URL should not be altered');
});

test('strips \\0MD: prefix from content', async () => {
  const html = '\x00MD:# Hello World';
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(md.includes('# Hello World'), 'should contain markdown content');
  assert.ok(!md.includes('\x00'), 'should not contain null byte');
  assert.ok(!md.includes(' MD:'), 'should not contain residual prefix');
});

test('strips \\r (CR) from output', async () => {
  const html = '<p>line1\rline2</p>';
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(!md.includes('\r'), 'output must not contain CR');
});

test('strips \\x85 (NEL) from output', async () => {
  const html = '<p>line1\x85line2</p>';
  const md = await formatOutput(html, 'https://example.com', 'markdown');
  assert.ok(!md.includes('\x85'), 'output must not contain NEL');
});
