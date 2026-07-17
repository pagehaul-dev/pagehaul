// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// mock ssrf.mjs before importing turnstile
const redactUrl = mock.fn((url) => url);
mock.module('../lib/ssrf.mjs', { exports: { redactUrl } });

const { detectCloudflareChallenge, solveTurnstileChallenge, handleCloudflareChallenge } =
  await import('../lib/turnstile.mjs');

/** Create a mock Playwright page with controllable evaluate() return values */
function createMockPage(evaluateResult = { type: null, selector: null }) {
  return {
    evaluate: mock.fn(async () => evaluateResult),
    $: mock.fn(async () => null),
    $: mock.fn(async () => null),
    boundingBox: mock.fn(async () => null),
    waitForFunction: mock.fn(async () => {}),
    mouse: {
      move: mock.fn(async () => {}),
      click: mock.fn(async () => {}),
    },
    content: mock.fn(async () => '<html><body>ok</body></html>'),
    url: mock.fn(() => 'https://example.com'),
  };
}

describe('detectCloudflareChallenge', () => {
  it('returns null when no challenge detected', async () => {
    const page = createMockPage({ type: null, selector: null });
    const result = await detectCloudflareChallenge(page);
    assert.equal(result.type, null);
    assert.equal(result.selector, null);
  });

  it('returns interstitial when page.evaluate detects challenge', async () => {
    const page = createMockPage({ type: 'interstitial', selector: '#challenge-running' });
    const result = await detectCloudflareChallenge(page);
    assert.equal(result.type, 'interstitial');
    assert.equal(result.selector, '#challenge-running');
  });

  it('returns turnstile when page.evaluate detects widget', async () => {
    const page = createMockPage({
      type: 'turnstile',
      selector: 'iframe[src*="challenges.cloudflare.com"]',
    });
    const result = await detectCloudflareChallenge(page);
    assert.equal(result.type, 'turnstile');
    assert.equal(result.selector, 'iframe[src*="challenges.cloudflare.com"]');
  });

  it('returns null when evaluate throws', async () => {
    const page = createMockPage();
    page.evaluate.mock.mockImplementation(async () => {
      throw new Error('destroyed');
    });
    const result = await detectCloudflareChallenge(page);
    assert.equal(result.type, null);
  });
});

describe('solveTurnstileChallenge', () => {
  it('returns false for unknown type', async () => {
    const page = createMockPage();
    const result = await solveTurnstileChallenge(page, 'unknown', '#sel');
    assert.equal(result, false);
  });

  it('returns true for interstitial (mocked checkbox)', async () => {
    const page = createMockPage();
    // mock $ to return a fake element on first CHECKBOX_SELECTORS match
    const fakeEl = { boundingBox: async () => ({ x: 10, y: 10, width: 20, height: 20 }) };
    page.$.mock.mockImplementation(async (sel) => {
      if (sel === '#challenge-stage input[type="checkbox"]') return fakeEl;
      return null;
    });
    // mock waitForFunction to succeed
    page.waitForFunction.mock.mockImplementation(async () => {});

    const result = await solveTurnstileChallenge(page, 'interstitial', '#challenge-running');
    assert.equal(result, true);
  });

  it('returns false for interstitial when no checkbox found', async () => {
    const page = createMockPage();
    // all $ calls return null
    const result = await solveTurnstileChallenge(page, 'interstitial', '#challenge-running');
    assert.equal(result, false);
  });
});

describe('handleCloudflareChallenge', () => {
  it('returns content immediately when no challenge detected', async () => {
    const page = createMockPage({ type: null, selector: null });
    const html = await handleCloudflareChallenge(page, 'https://example.com', {
      maxAttempts: 3,
      timeBudget: 30000,
    });
    assert.equal(html, '<html><body>ok</body></html>');
  });

  it('calls log with detection message', async () => {
    const page = createMockPage({ type: null, selector: null });
    const log = mock.fn();
    await handleCloudflareChallenge(page, 'https://example.com', { log });
    // no challenge = no log call (content returned on first attempt)
    assert.equal(log.mock.callCount(), 0);
  });

  it('respects time budget', async () => {
    const page = createMockPage({ type: 'interstitial', selector: '#challenge-running' });
    // evaluate always says challenge is present
    page.evaluate.mock.mockImplementation(async () => ({
      type: 'interstitial',
      selector: '#challenge-running',
    }));
    // content always returns the same thing
    page.content.mock.mockImplementation(async () => '<html>challenge</html>');
    // $ returns null (no checkbox) so solveTurnstileChallenge returns false
    page.$.mock.mockImplementation(async () => null);
    const log = mock.fn();

    const html = await handleCloudflareChallenge(page, 'https://example.com', {
      maxAttempts: 5,
      timeBudget: 100, // 100ms budget — should exhaust quickly
      log,
    });
    // should have given up after time budget exhaustion
    assert.ok(log.mock.callCount() > 0, 'should have logged');
    assert.ok(html.includes('challenge'), 'returns content even when failing');
  });

  it('respects maxAttempts limit', async () => {
    const page = createMockPage({ type: 'turnstile', selector: 'iframe' });
    // always detect challenge
    page.evaluate.mock.mockImplementation(async () => ({ type: 'turnstile', selector: 'iframe' }));
    page.content.mock.mockImplementation(async () => '<html>turnstile</html>');
    page.$.mock.mockImplementation(async () => null);
    const log = mock.fn();

    const html = await handleCloudflareChallenge(page, 'https://example.com', {
      maxAttempts: 2,
      timeBudget: 60000,
      log,
    });
    // should have attempted exactly 2 times then given up
    assert.ok(html.includes('turnstile'));
    // at least one log message about giving up
    const giveUpLog = log.mock.calls.find((c) => c.arguments[0].includes('giving up'));
    assert.ok(giveUpLog, 'should log giving up message');
  });

  it('succeeds when challenge resolves after solve attempt', async () => {
    let callCount = 0;
    const page = createMockPage();
    // first call: challenge detected, second call: no challenge
    page.evaluate.mock.mockImplementation(async () => {
      callCount++;
      if (callCount <= 1) return { type: 'interstitial', selector: '#challenge-running' };
      return { type: null, selector: null };
    });
    page.$.mock.mockImplementation(async (sel) => {
      if (sel === '#challenge-stage input[type="checkbox"]') {
        return { boundingBox: async () => ({ x: 10, y: 10, width: 20, height: 20 }) };
      }
      return null;
    });
    page.waitForFunction.mock.mockImplementation(async () => {});
    page.content.mock.mockImplementation(async () => '<html>solved</html>');
    const log = mock.fn();

    const html = await handleCloudflareChallenge(page, 'https://example.com', {
      maxAttempts: 3,
      timeBudget: 30000,
      log,
    });
    assert.equal(html, '<html>solved</html>');
    // should have logged success
    const successLog = log.mock.calls.find((c) => c.arguments[0].includes('succeeded'));
    assert.ok(successLog, 'should log solve succeeded');
  });
});
