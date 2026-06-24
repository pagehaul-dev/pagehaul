// ─── Module Mocks for Orchestration Tests ───────────────────────────────────
// Loaded via --import before all test files so mock.module() takes effect
// before any static imports of the mocked modules.

import { mock } from 'node:test';

// Exported mock functions — tests import these to control per-test behavior
export const fetchUltraLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
export const fetchLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
export const scrapeBalanced = mock.fn(() => '<html><body><p>Good content</p></body></html>');
export const scrapeHeavy = mock.fn(() => '<html><body><p>Good content</p></body></html>');

export const _withRetry = mock.fn((fn) => fn());
export const _rateLimit = mock.fn(async () => {});

export const assessContentQuality = mock.fn(() => ({
  qualityPassed: true,
  hasRealContent: true,
  captchaDetected: false,
  loginWall: false,
  likelySPA: false,
  contentScore: 80,
}));
export const detectLoginWall = mock.fn(() => false);
export const scoreContent = mock.fn(() => 80);

// Apply mocks — these run before any test module imports engine.mjs
mock.module('../lib/fetch.mjs', {
  exports: { fetchUltraLight, fetchLight, scrapeBalanced, scrapeHeavy },
});

mock.module('../lib/retry.mjs', {
  exports: { withRetry: _withRetry, rateLimit: _rateLimit },
});

mock.module('../lib/quality.mjs', {
  exports: { assessContentQuality, detectLoginWall, scoreContent },
});
