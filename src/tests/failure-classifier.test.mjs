// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { classifyError, classifyContent, suggestForFailure, _CODE_MAP } =
  await import('../lib/failure-classifier.mjs');

describe('classifyError', () => {
  const CASES = [
    ['DNS_LOOKUP_FAILED', 'transport', true],
    ['SSRF_BLOCKED', 'ssrf-blocked', false],
    ['INVALID_URL', 'ssrf-blocked', false],
    ['TIMEOUT_ERROR', 'timeout', true],
    ['FETCH_FAILED', 'transport', true],
    ['RATE_LIMITED', 'rate-limit', true],
    ['NOT_FOUND', 'not-found', false],
    ['UPSTREAM_ERROR', 'server-error', true],
    ['WAF_BLOCKED', 'waf-block', false],
    ['CONTENT_BLOCKED', 'content-block', false],
    ['CONTENT_TOO_SHORT', 'content-low', true],
    ['INVALID_TIER', 'unknown', false],
    ['BROWSER_CRASH', 'browser-crash', true],
    ['BROWSER_TIMEOUT', 'browser-crash', true],
    ['BROWSER_UNAVAILABLE', 'browser-unavailable', false],
    ['MEMORY_LIMIT', 'oom', false],
    ['EXTRACTION_FAILED', 'server-error', true],
    ['PROXY_UNKNOWN_STRATEGY', 'transport', false],
    ['BROWSER_NOT_FOUND', 'browser-unavailable', false],
    ['SESSION_INVALID_NAME', 'unknown', false],
    ['CRAWL_ABORTED', 'unknown', false],
  ];

  for (const [code, expectedType, expectedRetryable] of CASES) {
    it(`maps ${code} → ${expectedType} (retryable=${expectedRetryable})`, () => {
      const err = new Error(`test ${code}`);
      err.code = code;
      const result = classifyError(err);
      assert.equal(result.type, expectedType);
      assert.equal(result.retryable, expectedRetryable);
    });
  }

  it('classifies HTTP 429 as rate-limit', () => {
    const result = classifyError(new Error('429'), { httpStatus: 429 });
    assert.equal(result.type, 'rate-limit');
    assert.equal(result.retryable, true);
  });

  it('classifies HTTP 500 as server-error', () => {
    const result = classifyError(new Error('500'), { httpStatus: 500 });
    assert.equal(result.type, 'server-error');
    assert.equal(result.retryable, true);
  });

  it('classifies AbortError as timeout', () => {
    const err = new Error('aborted');
    err.name = 'AbortError';
    assert.equal(classifyError(err).type, 'timeout');
  });

  it('classifies TypeError as transport', () => {
    assert.equal(classifyError(new TypeError('fetch failed')).type, 'transport');
  });

  it('classifies impit TimedOut in cause chain', () => {
    const err = new Error('reqwest error');
    err.cause = new Error('TimedOut');
    assert.equal(classifyError(err).type, 'timeout');
  });

  // FL-18: word-bound OOM classifier — substring /OOM/i ate 'boom', 'vroom'
  it('word-bound OOM: does NOT classify "boom" as oom', () => {
    assert.equal(classifyError(new Error('boom')).type, 'unknown');
  });

  it('word-bound OOM: does NOT classify "vroom" as oom', () => {
    assert.equal(classifyError(new Error('vroom')).type, 'unknown');
  });

  it('word-bound OOM: classifies "Killed — OOM" as oom', () => {
    assert.equal(classifyError(new Error('Killed — OOM')).type, 'oom');
  });

  it('word-bound OOM: classifies "SIGKILL" as oom', () => {
    assert.equal(classifyError(new Error('SIGKILL')).type, 'oom');
  });

  it('word-bound OOM: classifies "Process killed by SIGKILL" as oom', () => {
    assert.equal(classifyError(new Error('Process killed by SIGKILL')).type, 'oom');
  });

  // regression guard: impit TimedOut envelope must still classify as timeout
  it('impit TimedOut in cause chain still maps to timeout (FL-18 regression guard)', () => {
    const err = new Error('reqwest::Error { kind: Body, source: TimedOut }');
    assert.equal(classifyError(err).type, 'timeout');
  });

  it('returns unknown for unrecognized errors', () => {
    const result = classifyError(new Error('something weird'));
    assert.equal(result.type, 'unknown');
    assert.equal(result.retryable, false);
  });

  // Regression pin: SSL_ERROR, MEMORY_EXCEEDED, OUTPUT_ERROR and CHUNK_TIMEOUT were
  // removed from _CODE_MAP because they are not in errors.mjs ERROR_CODES (the source
  // of truth for docs/ERROR-CODES.md). They must fall through to 'unknown' rather than
  // being silently classified as transport/oom/server-error/timeout.
  it('codes absent from _CODE_MAP classify as unknown (orphan fallthrough)', () => {
    for (const code of ['SSL_ERROR', 'MEMORY_EXCEEDED', 'OUTPUT_ERROR', 'CHUNK_TIMEOUT']) {
      const err = new Error(`test ${code}`);
      err.code = code;
      const result = classifyError(err);
      assert.equal(result.type, 'unknown', `${code} should fall through to unknown`);
      assert.equal(result.retryable, false, `${code} should not be retryable`);
    }
  });

  it('classifyError(null) returns unknown without throwing', () => {
    const result = classifyError(null);
    assert.equal(result.type, 'unknown');
    assert.equal(result.retryable, false);
  });

  it('classifyError(undefined) returns unknown without throwing', () => {
    const result = classifyError(undefined);
    assert.equal(result.type, 'unknown');
    assert.equal(result.retryable, false);
  });

  it('classifyError("boom") string input returns unknown without throwing', () => {
    const result = classifyError('boom');
    assert.equal(result.type, 'unknown');
    assert.equal(result.retryable, false);
  });

  it('every _CODE_MAP entry exists in ERROR_CODES (no orphan map entries)', async () => {
    const { ERROR_CODES } = await import('../lib/errors.mjs');
    for (const [code] of _CODE_MAP) {
      assert.ok(code in ERROR_CODES, `${code} is in _CODE_MAP but missing from ERROR_CODES`);
    }
  });
});

describe('classifyContent', () => {
  it('detects Cloudflare challenge markers', () => {
    const html = '<html><body>Just a moment... checking your browser</body></html>';
    const result = classifyContent(html);
    assert.ok(result);
    assert.equal(result.type, 'waf-block');
  });

  it('detects CAPTCHA markers', () => {
    const html = '<html><body>verify you are a human captcha</body></html>';
    const result = classifyContent(html);
    assert.ok(result);
    assert.equal(result.type, 'content-block');
  });

  it('returns null for clean content', () => {
    const html = '<html><body><h1>Hello World</h1><p>Real content here.</p></body></html>';
    assert.equal(classifyContent(html), null);
  });

  it('caps input at 100KB', () => {
    const big = '<p>x</p>'.repeat(20_000);
    assert.equal(classifyContent(big), null);
  });

  it('returns null for empty/missing input', () => {
    assert.equal(classifyContent(''), null);
    assert.equal(classifyContent(null), null);
  });
});

describe('suggestForFailure', () => {
  it('returns actionable suggestion for each type', () => {
    const types = ['transport', 'rate-limit', 'waf-block', 'timeout', 'oom', 'content-block'];
    for (const type of types) {
      const suggestion = suggestForFailure({ type });
      assert.ok(suggestion.length > 10, `suggestion too short for ${type}`);
      assert.ok(!suggestion.includes('undefined'), `suggestion contains undefined for ${type}`);
    }
  });
});
