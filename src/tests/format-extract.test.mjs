// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml, htmlToMarkdown, extractMetadata, extractTables } from '../lib/format.mjs';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';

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

// ─── Security Regression Tests (Task 12) ────────────────────────────────────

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
