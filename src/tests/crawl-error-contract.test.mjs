// SPDX-License-Identifier: MIT
// F25 pin: inner error codes preserved on crawl abort + checkpoint saved on throw path.
// why: crawl.mjs re-wrapped PagehaulError(WAF_BLOCKED) as FETCH_FAILED "Check network
// connectivity" — lying about blocked sites — and saved no checkpoint on the throw path,
// losing resume position (F25, v4 campaign).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { crawl } from '../lib/crawl.mjs';
import { PagehaulError, WAF_BLOCKED, FETCH_FAILED, CONTENT_BLOCKED } from '../lib/errors.mjs';

// ─── Helper: consume async generator, capture thrown error ──────────────────────

async function _collectCrawlError(url, opts) {
  try {
    // eslint-disable-next-line no-unused-vars
    for await (const _ of crawl(url, opts)) {
      /* drain generator — throw happens at end */
    }
    return null; // no error
  } catch (err) {
    return err;
  }
}

// ─── Test doubles: _autoEscalate injection (established crawl-test pattern) ─────

function _wafBlockEscalate() {
  return async () => {
    throw new PagehaulError(WAF_BLOCKED, 'HTTP 403');
  };
}

function _contentBlockEscalate() {
  return async () => {
    throw new PagehaulError(CONTENT_BLOCKED, 'Challenge detected');
  };
}

function _nonPagehaulErrorEscalate() {
  return async () => {
    throw new Error('network timeout');
  };
}

// ─── Tests ─────────────────────────────────────────────────────────────────────

describe('crawl error contract: inner codes preserved on abort (F25)', () => {
  it('WAF_BLOCKED preserved — not re-wrapped as FETCH_FAILED', async () => {
    const err = await _collectCrawlError('https://example.com/blocked', {
      _autoEscalate: _wafBlockEscalate(),
      maxPages: 1,
    });
    assert.ok(err, 'expected crawl to throw');
    assert.ok(err instanceof PagehaulError, `expected PagehaulError, got ${err.name}`);
    assert.equal(err.code, WAF_BLOCKED, `expected WAF_BLOCKED, got ${err.code}`);
    assert.match(err.message, /Crawl failed/);
    assert.match(err.message, /0 pages fetched/);
  });

  it('CONTENT_BLOCKED preserved — not re-wrapped as FETCH_FAILED', async () => {
    const err = await _collectCrawlError('https://example.com/challenge', {
      _autoEscalate: _contentBlockEscalate(),
      maxPages: 1,
    });
    assert.ok(err, 'expected crawl to throw');
    assert.ok(err instanceof PagehaulError);
    assert.equal(err.code, CONTENT_BLOCKED, `expected CONTENT_BLOCKED, got ${err.code}`);
  });

  it('non-PagehaulError falls back to FETCH_FAILED', async () => {
    const err = await _collectCrawlError('https://example.com/timeout', {
      _autoEscalate: _nonPagehaulErrorEscalate(),
      maxPages: 1,
    });
    assert.ok(err, 'expected crawl to throw');
    assert.ok(err instanceof PagehaulError);
    assert.equal(err.code, FETCH_FAILED, `expected FETCH_FAILED fallback, got ${err.code}`);
    assert.match(err.message, /0 pages fetched/);
  });

  it('message includes inner error message when preserving code', async () => {
    const err = await _collectCrawlError('https://example.com/blocked', {
      _autoEscalate: _wafBlockEscalate(),
      maxPages: 1,
    });
    assert.ok(err, 'expected crawl to throw');
    assert.match(err.message, /HTTP 403/, 'inner message should be in the outer message');
  });
});
