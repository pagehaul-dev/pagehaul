// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';

// ── Mock setup: mock.module() MUST run before dynamic import of engine.mjs ──

const fetchUltraLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const fetchLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const scrapeBalanced = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const scrapeHeavy = mock.fn(() => '<html><body><p>Good content</p></body></html>');

const _withRetry = mock.fn((fn) => fn());
const assessContentQuality = mock.fn(() => ({
  qualityPassed: true,
  hasRealContent: true,
  captchaDetected: false,
  loginWall: false,
  likelySPA: false,
  contentScore: 80,
}));

let autoEscalate;
if (hasMockModule) {
  mock.module('../lib/fetch.mjs', {
    exports: { fetchUltraLight, fetchLight },
  });

  mock.module('../lib/browser.mjs', {
    exports: { scrapeBalanced, scrapeHeavy },
  });

  mock.module('../lib/retry.mjs', {
    exports: { withRetry: _withRetry, rateLimit: mock.fn(async () => {}) },
  });

  mock.module('../lib/quality.mjs', {
    exports: { assessContentQuality, detectLoginWall: () => false, scoreContent: () => 80 },
  });

  // Dynamic import AFTER mocks are registered
  {
    autoEscalate = (await import('../lib/engine.mjs')).autoEscalate;
  }
}

// ponytail: default fetch implementation — reset() restores this after tests override it
const defaultFetchHtml = '<html><body><p>Good content</p></body></html>';
const defaultFetchImpl = () => defaultFetchHtml;

const reset = () => {
  fetchUltraLight.mock.resetCalls();
  fetchLight.mock.resetCalls();
  scrapeBalanced.mock.resetCalls();
  scrapeHeavy.mock.resetCalls();
  // Restore default implementations (tests that override these need reset to undo)
  fetchUltraLight.mock.mockImplementation(defaultFetchImpl);
  fetchLight.mock.mockImplementation(defaultFetchImpl);
  scrapeBalanced.mock.mockImplementation(defaultFetchImpl);
  scrapeHeavy.mock.mockImplementation(defaultFetchImpl);
  _withRetry.mock.resetCalls();
  assessContentQuality.mock.resetCalls();
  assessContentQuality.mock.mockImplementation(() => ({
    qualityPassed: true,
    hasRealContent: true,
    captchaDetected: false,
    loginWall: false,
    likelySPA: false,
    contentScore: 80,
  }));
};

describe('autoEscalate', () => {
  it('returns HTML from first tier that passes quality', async () => {
    if (!hasMockModule) return;
    reset();
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(fetchUltraLight.mock.callCount(), 1);
    assert.equal(fetchLight.mock.callCount(), 0);
  });

  it('escalates when ultralight fails, light passes', async () => {
    if (!hasMockModule) return;
    reset();
    let call = 0;
    assessContentQuality.mock.mockImplementation(() => {
      call++;
      if (call === 1)
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: false,
          loginWall: false,
          likelySPA: false,
          contentScore: 10,
        };
      return { qualityPassed: true, hasRealContent: true, captchaDetected: false };
    });
    await autoEscalate('https://example.com');
    assert.equal(fetchUltraLight.mock.callCount(), 1);
    assert.equal(fetchLight.mock.callCount(), 1);
  });

  it('returns on CAPTCHA detection (stops escalation)', async () => {
    if (!hasMockModule) return;
    reset();
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      captchaDetected: true,
      captchaType: 'reCAPTCHA',
      loginWall: false,
      likelySPA: false,
      contentScore: 5,
    }));
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(fetchLight.mock.callCount(), 0);
  });

  it('escalates on login wall', async () => {
    if (!hasMockModule) return;
    reset();
    let call = 0;
    assessContentQuality.mock.mockImplementation(() => {
      call++;
      if (call === 1)
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: false,
          loginWall: true,
          likelySPA: false,
          contentScore: 15,
        };
      return { qualityPassed: true, hasRealContent: true, captchaDetected: false };
    });
    await autoEscalate('https://example.com');
    assert.equal(fetchUltraLight.mock.callCount(), 1);
    assert.equal(fetchLight.mock.callCount(), 1);
  });

  it('escalates on SPA detection', async () => {
    if (!hasMockModule) return;
    reset();
    let call = 0;
    assessContentQuality.mock.mockImplementation(() => {
      call++;
      if (call === 1)
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: false,
          loginWall: false,
          likelySPA: true,
          contentScore: 5,
        };
      // why: SPA on HTTP tier skips light, jumps to balanced (first browser tier)
      return { qualityPassed: true, hasRealContent: true, captchaDetected: false };
    });
    await autoEscalate('https://example.com');
    assert.equal(fetchUltraLight.mock.callCount(), 1);
    assert.equal(fetchLight.mock.callCount(), 0);
    assert.equal(scrapeBalanced.mock.callCount(), 1);
  });

  it('throws when all tiers fail', async () => {
    if (!hasMockModule) return;
    reset();
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    fetchLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    scrapeBalanced.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    scrapeHeavy.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    await assert.rejects(() => autoEscalate('https://example.com'), {
      message: /All tiers failed/,
    });
  });

  it('respects maxTierIdx (stops at light)', async () => {
    if (!hasMockModule) return;
    reset();
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    fetchLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    await assert.rejects(() => autoEscalate('https://example.com', {}, { maxTierIdx: 1 }), {
      message: /All tiers failed/,
    });
    assert.equal(scrapeBalanced.mock.callCount(), 0);
    assert.equal(scrapeHeavy.mock.callCount(), 0);
  });

  it('calls log callback', async () => {
    if (!hasMockModule) return;
    reset();
    const logs = [];
    await autoEscalate('https://example.com', {}, { log: (msg) => logs.push(msg) });
    assert.ok(logs.length > 0);
    assert.ok(logs[0].includes('OK'));
  });

  it('balanced passes on hasRealContent alone (lower bar)', async () => {
    if (!hasMockModule) return;
    reset();
    let call = 0;
    assessContentQuality.mock.mockImplementation(() => {
      call++;
      if (call <= 2)
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: false,
          loginWall: false,
          likelySPA: false,
          contentScore: 10,
        };
      return {
        qualityPassed: false,
        hasRealContent: true,
        captchaDetected: false,
        loginWall: false,
        likelySPA: false,
        contentScore: 30,
      };
    });
    await autoEscalate('https://example.com');
    assert.equal(scrapeBalanced.mock.callCount(), 1);
  });

  it('withRetry called with correct retry counts per tier', async () => {
    if (!hasMockModule) return;
    reset();
    const retryArgs = [];
    _withRetry.mock.mockImplementation((fn, tier, retries) => {
      retryArgs.push({ tier, retries });
      return fn();
    });
    await autoEscalate('https://example.com');
    assert.equal(retryArgs.length, 1);
    assert.equal(retryArgs[0].tier, 'ultralight');
    assert.equal(retryArgs[0].retries, 2); // HTTP tiers get 2 retries (cheap, transient failures common)
  });

  it('throws when all tiers return low quality', async () => {
    if (!hasMockModule) return;
    reset();
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      captchaDetected: false,
      loginWall: false,
      likelySPA: false,
      contentScore: 5,
    }));
    await assert.rejects(() => autoEscalate('https://example.com'), {
      message: /All tiers failed/,
    });
  });
});

describe('validateTierHint', () => {
  it('accepts empty object', async () => {
    const { validateTierHint } = await import('../lib/engine.mjs');
    assert.doesNotThrow(() => validateTierHint({}));
  });

  it('accepts null/undefined (no-op)', async () => {
    const { validateTierHint } = await import('../lib/engine.mjs');
    assert.doesNotThrow(() => validateTierHint(null));
    assert.doesNotThrow(() => validateTierHint(undefined));
  });

  it('accepts exactly 1000 entries', async () => {
    const { validateTierHint } = await import('../lib/engine.mjs');
    const hint = {};
    for (let i = 0; i < 1000; i++) hint[`domain${i}.com`] = 'balanced';
    assert.doesNotThrow(() => validateTierHint(hint));
  });

  it('rejects 1001 entries', async () => {
    const { validateTierHint } = await import('../lib/engine.mjs');
    const hint = {};
    for (let i = 0; i < 1001; i++) hint[`domain${i}.com`] = 'balanced';
    assert.throws(() => validateTierHint(hint), /max 1000/);
  });

  it('rejects invalid tier value', async () => {
    const { validateTierHint } = await import('../lib/engine.mjs');
    assert.throws(() => validateTierHint({ 'example.com': 'invalid' }), /Invalid tier/);
  });
});
