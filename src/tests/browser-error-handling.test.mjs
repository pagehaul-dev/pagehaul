// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// why: mock ssrf.mjs BEFORE importing browser.mjs — module-level import
const validateUrl = mock.fn(async () => true);
const validateFinalUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);

let _wrapBrowserError, _checkCircuitBreaker, _recordBrowserFailure, _recordBrowserSuccess;
if (hasMockModule) {
  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText, stripUrlCredentials } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl,
    validateFinalUrl,
    redactUrl,
    stripUrlCredentials,
  });
  await mockLib('ua.mjs', {
    randomUA: () => 'test-ua',
    DEFAULT_USER_AGENT: 'test',
  });
  const browser = await import('../lib/browser.mjs');
  _wrapBrowserError = browser._wrapBrowserError;
  _checkCircuitBreaker = browser._checkCircuitBreaker;
  _recordBrowserFailure = browser._recordBrowserFailure;
  _recordBrowserSuccess = browser._recordBrowserSuccess;
}

// ─── wrapBrowserError ──────────────────────────────────────────────────────────

describe('wrapBrowserError', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('classifies timeout errors as BROWSER_TIMEOUT', () => {
    const err = new Error('Navigation timeout of 30000ms exceeded');
    const result = _wrapBrowserError(err);
    assert.equal(result.code, 'BROWSER_TIMEOUT');
    assert.ok(result.message.includes('timeout'));
  });

  it('classifies crashed errors as BROWSER_CRASH', () => {
    const err = new Error('Target crashed');
    const result = _wrapBrowserError(err);
    assert.equal(result.code, 'BROWSER_CRASH');
  });

  it('classifies target closed as BROWSER_CRASH', () => {
    const err = new Error('Target closed');
    const result = _wrapBrowserError(err);
    assert.equal(result.code, 'BROWSER_CRASH');
  });

  it('classifies launch errors as BROWSER_UNAVAILABLE', () => {
    const err = new Error('Failed to launch browser: not found');
    const result = _wrapBrowserError(err);
    assert.equal(result.code, 'BROWSER_UNAVAILABLE');
  });

  it('classifies executable not found as BROWSER_UNAVAILABLE', () => {
    const err = new Error('Executable not found');
    const result = _wrapBrowserError(err);
    assert.equal(result.code, 'BROWSER_UNAVAILABLE');
  });

  it('passes through unknown errors unchanged', () => {
    const err = new Error('some random error');
    const result = _wrapBrowserError(err);
    assert.equal(result, err); // same reference
    assert.equal(result.code, undefined);
  });
});

// ─── Circuit Breaker ───────────────────────────────────────────────────────────

describe('circuit breaker', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('trips after 3 failures', () => {
    _recordBrowserFailure('chromium');
    _recordBrowserFailure('chromium');
    assert.equal(_checkCircuitBreaker('chromium'), true); // still allows probe
    _recordBrowserFailure('chromium');
    // 3 failures → OPEN → checkCircuitBreaker returns false
    assert.equal(_checkCircuitBreaker('chromium'), false);
  });

  it('resets on success', () => {
    _recordBrowserFailure('firefox');
    _recordBrowserFailure('firefox');
    _recordBrowserFailure('firefox');
    assert.equal(_checkCircuitBreaker('firefox'), false); // OPEN
    _recordBrowserSuccess('firefox');
    assert.equal(_checkCircuitBreaker('firefox'), true); // CLOSED (fresh)
  });

  it('returns true for unknown engines (no breaker state)', () => {
    assert.equal(_checkCircuitBreaker('unknown-engine'), true);
  });
});
