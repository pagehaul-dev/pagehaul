// ─── Module Mock Setup/Teardown ───────────────────────────────────────────
// Call setupMocks() in test file before()/beforeEach() blocks to register
// module-level mocks for fetch.mjs, retry.mjs, and quality.mjs.
// Call teardownMocks() in after()/afterEach() to restore originals.
//
// why: module-level mock.module() leaks across test files when called at
// import time. Using setup/teardown functions ensures mocks are scoped to
// the test that needs them.

import { mock } from 'node:test';

let _active = false;

/**
 * Register module mocks for fetch.mjs, retry.mjs, and quality.mjs.
 * @returns {Object} Mock function references for per-test configuration
 */
export function setupMocks() {
  if (_active) throw new Error('setupMocks() already called — missing teardownMocks()?');
  _active = true;

  const fetchUltraLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
  const fetchLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
  const scrapeBalanced = mock.fn(() => '<html><body><p>Good content</p></body></html>');
  const scrapeHeavy = mock.fn(() => '<html><body><p>Good content</p></body></html>');

  const _withRetry = mock.fn((fn) => fn());
  const _rateLimit = mock.fn(async () => {});

  const assessContentQuality = mock.fn(() => ({
    qualityPassed: true,
    hasRealContent: true,
    captchaDetected: false,
    loginWall: false,
    likelySPA: false,
    contentScore: 80,
  }));
  const detectLoginWall = mock.fn(() => false);
  const scoreContent = mock.fn(() => 80);

  mock.module('../lib/fetch.mjs', {
    exports: { fetchUltraLight, fetchLight, scrapeBalanced, scrapeHeavy },
  });

  mock.module('../lib/retry.mjs', {
    exports: { withRetry: _withRetry, rateLimit: _rateLimit },
  });

  mock.module('../lib/quality.mjs', {
    exports: { assessContentQuality, detectLoginWall, scoreContent },
  });

  return {
    fetchUltraLight,
    fetchLight,
    scrapeBalanced,
    scrapeHeavy,
    withRetry: _withRetry,
    rateLimit: _rateLimit,
    assessContentQuality,
    detectLoginWall,
    scoreContent,
  };
}

/**
 * Restore all module-level mocks.
 */
export function teardownMocks() {
  _active = false;
  mock.reset();
}
