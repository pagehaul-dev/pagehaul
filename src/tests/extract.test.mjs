// SPDX-License-Identifier: MIT
import { describe, it, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';
import {
  EXTRACTION_FAILED,
  PagehaulError,
  TIMEOUT_ERROR,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
  INVALID_URL,
  MAX_HOPS_EXCEEDED,
  MAX_BODY_EXCEEDED,
} from '../lib/errors.mjs';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
import { clearCache } from '../lib/cache.mjs';

let fetchAndExtract;
const fetchLight = mock.fn();
const fetchUltraLight = mock.fn();
if (hasMockModule) {
  // mock.module must run before the dynamic import of extract.mjs — fetchAndExtract
  // resolves fetchLight/fetchUltraLight from fetch.mjs at call time.
  await mockLib('fetch.mjs', { fetchLight, fetchUltraLight });
  fetchAndExtract = (await import('../lib/extract.mjs')).fetchAndExtract;
}

const SPEC = 'title=h1|text';

// Terminal fetch errors must never fall back to ultralight: an abort, a timeout,
// the body cap, redirect exhaustion, an invalid URL/protocol, or an SSRF/IP
// block means retrying on another tier cannot help — and on proxy paths a
// proxy-less retry would expose the real IP.
describe('fetchAndExtract — terminal errors do not fall back (PR-D2)', () => {
  beforeEach(() => {
    clearCache();
    fetchLight.mock.resetCalls();
    fetchUltraLight.mock.resetCalls();
  });

  const ULTRA_HTML = '<html><body><h1>Ultra title</h1></body></html>';
  const never = () => {
    throw new Error('ultralight must not be called');
  };

  for (const [label, err] of [
    ['raw AbortError', Object.assign(new Error('aborted'), { name: 'AbortError' })],
    ['raw TimeoutError', new DOMException('timeout', 'TimeoutError')],
    ['fetch PagehaulError(TIMEOUT_ERROR)', new PagehaulError(TIMEOUT_ERROR, 'timed out')],
    ['fetch PagehaulError(SSRF_BLOCKED)', new PagehaulError(SSRF_BLOCKED, 'ssrf blocked')],
    ['fetch PagehaulError(DNS_LOOKUP_FAILED)', new PagehaulError(DNS_LOOKUP_FAILED, 'dns failed')],
    ['fetch PagehaulError(INVALID_URL)', new PagehaulError(INVALID_URL, 'invalid url')],
    [
      'fetch PagehaulError(MAX_HOPS_EXCEEDED)',
      new PagehaulError(MAX_HOPS_EXCEEDED, 'too many hops'),
    ],
    [
      'fetch PagehaulError(MAX_BODY_EXCEEDED)',
      new PagehaulError(MAX_BODY_EXCEEDED, 'body too big'),
    ],
    ['ABORT_ERR code', Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })],
  ])
    (`throwing ${label} rejects without falling back`,
      async () => {
        fetchLight.mock.mockImplementation(() => {
          throw err;
        });
        fetchUltraLight.mock.mockImplementation(never);
        await assert.rejects(
          () => fetchAndExtract('http://example.invalid/page', SPEC, {}),
          (thrown) => thrown === err,
          'the terminal error must propagate unchanged',
        );
        assert.equal(fetchUltraLight.mock.callCount(), 0, 'ultralight must not be tried');
      });

  it('fetch PagehaulError(EXTRACTION_FAILED) is NOT terminal — falls back to ultralight', async () => {
    const failHtml = new PagehaulError(EXTRACTION_FAILED, 'light-level extraction failure');
    let lightCalls = 0;
    fetchLight.mock.mockImplementation(() => {
      lightCalls++;
      if (lightCalls === 1) throw failHtml;
      return '<html><body><h1>Light title</h1></body></html>';
    });
    fetchUltraLight.mock.mockImplementation(() => ULTRA_HTML);
    const result = await fetchAndExtract('http://example.invalid/page', SPEC, {});
    assert.equal(
      result.fields.title.value,
      'Ultra title',
      'must fall back to ultralight on non-terminal failure',
    );
    assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight fallback must run');
  });

  it('a transient light failure falls back to ultralight (control case)', async () => {
    fetchLight.mock.mockImplementation(() => {
      throw new Error('socket hang up');
    });
    fetchUltraLight.mock.mockImplementation(() => ULTRA_HTML);
    const result = await fetchAndExtract('http://example.invalid/page', SPEC, {});
    assert.equal(result.fields.title.value, 'Ultra title');
    assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight fallback must run');
  });
});

// SEC-AUDIT: selector length cap (MED-6)
describe('parseExtractSpec — security', () => {
  it('rejects selectors longer than 200 chars (MED-6)', () => {
    const longSelector = 'x'.repeat(201);
    assert.throws(
      () => parseExtractSpec(`field=${longSelector}`),
      /200/,
      'Should reject selectors over 200 chars',
    );
  });

  it('accepts selectors at exactly 200 chars', () => {
    const selector = 'x'.repeat(200);
    const result = parseExtractSpec(`field=${selector}`);
    assert.equal(result[0].selector, selector);
  });
});

// C4-007: Field name validation — substring check + regex whitelist
describe('parseExtractSpec — field name validation (C4-007)', () => {
  it('rejects field names containing __proto__', () => {
    assert.throws(() => parseExtractSpec('data-field.__proto__.x=text|text'), /field name/i);
  });

  it('rejects field names containing constructor', () => {
    assert.throws(() => parseExtractSpec('constructor.x=text|text'), /field name/i);
  });

  it('rejects field names containing prototype', () => {
    assert.throws(() => parseExtractSpec('x.prototype.y=text|text'), /field name/i);
  });

  it('rejects field names with invalid characters (spaces)', () => {
    assert.throws(() => parseExtractSpec('my field=text|text'), /field name/i);
  });

  it('rejects field names starting with digit', () => {
    assert.throws(() => parseExtractSpec('1field=text|text'), /field name/i);
  });

  it('accepts valid field names (alphanumeric)', () => {
    const result = parseExtractSpec('myField=text|text');
    assert.equal(result[0].field, 'myField');
  });

  it('accepts field names with dots and dashes', () => {
    const result = parseExtractSpec('my-field.name=text|text');
    assert.equal(result[0].field, 'my-field.name');
  });
});

// C2-005: DOMPurify sanitization on html-attr fields
// Input is a full HTML document (what the scrape pipeline produces), not a bare
// fragment — _sanitizeFragment returns document-wrapped output for both shapes.
describe('extractStructured — DOMPurify html fields (C2-005)', () => {
  it('strips script tags from html attribute fields', () => {
    const html = '<html><body><div><script>alert(1)</script>safe content</div></body></html>';
    const result = extractStructured(html, 'content=div|html', 'http://example.com');
    assert.equal(result.fields.content.value, '<div>safe content</div>');
  });

  it('strips on* event handlers from html attribute fields', () => {
    const html = '<html><body><div onclick="alert(1)">click me</div></body></html>';
    const result = extractStructured(html, 'content=div|html', 'http://example.com');
    assert.equal(result.fields.content.value, '<div>click me</div>');
  });
});

// ─── Selector guard (shared rule via selector-guard.mjs) ──────────────────────
describe('parseExtractSpec — selector guard (MED-6)', () => {
  it('accepts a valid attribute block: [attr~="val"]', () => {
    const result = parseExtractSpec('field=[attr~="val"]|text');
    assert.equal(result[0].selector, '[attr~="val"]');
  });

  it('rejects chained general sibling combinator: a ~ b ~ c', () => {
    assert.throws(
      () => parseExtractSpec('field=a ~ b ~ c|text'),
      (err) => err.code === EXTRACTION_FAILED,
    );
  });

  it('rejects a malformed selector: div[[[', () => {
    assert.throws(
      () => parseExtractSpec('field=div[[[|text'),
      (err) => err.code === EXTRACTION_FAILED,
    );
  });

  it('rejects an unclosed pseudo-class: :has(', () => {
    assert.throws(
      () => parseExtractSpec('field=:has(|text'),
      (err) => err.code === EXTRACTION_FAILED,
    );
  });
});

// ─── adaptiveRelocate candidate cap ───────────────────────────────────────────
describe('extractStructured — adaptiveRelocate caps candidates', () => {
  it('caps a >500-candidate scan without throwing', () => {
    // 600 <span> candidates — more than MAX_CANDIDATES (500)
    const spans = Array.from({ length: 600 }, () => '<span class="c">x</span>').join('');
    const html = `<html><body>${spans}</body></html>`;
    // No <div> exists, so relocation finds nothing — must not throw on the big scan.
    const result = extractStructured(html, 'missing=div.nope|text', 'http://example.com');
    assert.equal(result.fields.missing.value, null);
  });
});

// ─── _sanitizeFragment DOM depth/node caps (via extractStructured html attr) ─
describe('extractStructured — _sanitizeFragment enforces DOM caps', () => {
  it('strips dangerous markup from deeply nested html and enforces the node cap', () => {
    // ~2,200 nested levels (~50 KB) with a script inside — must not hang, must strip script.
    const nested = '<div><i><span>'.repeat(2200) + '</span></i></div>';
    const html = `<html><body>${nested}<script>alert(1)</script></body></html>`;
    const result = extractStructured(html, 'content=body|html', 'http://example.com');
    const val = result.fields.content.value;
    assert.ok(!/<script/i.test(val), 'script tag must be stripped');
    assert.ok(!/alert\(1\)/i.test(val), 'script payload must be neutralized');
    assert.ok(typeof val === 'string', 'value must be a string');
  });

  it('handles a flat 50 KB sibling list with a safe selector cleanly', () => {
    const divs = Array.from({ length: 5000 }, () => '<div></div>').join('');
    const html = `<html><body>${divs}</body></html>`;
    const result = extractStructured(html, 'first=div:first-child|text', 'http://example.com');
    assert.equal(
      typeof result.fields.first.value,
      'string',
      'must return a string, not hang or throw',
    );
  });

  it('keeps tail content after script/style/comment junk near the node cap', () => {
    // <script>/<style>/comments before real content must not consume MAX_DOM_NODES
    // and drop the tail. Comments are stripped first and dangerous tags are dropped
    // before _capDomNodes, so real tail content survives junk floods
    // (GHSA-42h4-gpjh-8xhf removeSubsets CPU DoS).
    const junkScript = '<script>x</script>'.repeat(5000); // ~10,000 nodes
    const junkStyle = '<style>y</style>'.repeat(5000); // ~10,000 nodes
    const junkComments = '<!-- z -->'.repeat(3000); // ~3,000 nodes
    const tail = '<p>REAL TAIL CONTENT</p>';
    const html = `<html><body>${junkScript}${junkStyle}${junkComments}${tail}</body></html>`;
    const result = extractStructured(html, 'content=body|html', 'http://example.com');
    const val = result.fields.content.value;
    assert.ok(typeof val === 'string', 'must return a string, not hang or throw');
    assert.ok(/REAL TAIL CONTENT/.test(val), 'tail content must survive junk node flood');
    assert.ok(!/<script/i.test(val), 'script tag must be stripped');
    assert.ok(!/<style/i.test(val), 'style tag must be stripped');
  });
});
