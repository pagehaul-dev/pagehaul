// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// ── Mock setup: mock.module() MUST run before dynamic import of engine.mjs ──

const fetchUltraLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const fetchLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const scrapeBalanced = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const scrapeHeavy = mock.fn(() => '<html><body><p>Good content</p></body></html>');

mock.module('../lib/fetch.mjs', {
  exports: { fetchUltraLight, fetchLight },
});

mock.module('../lib/browser.mjs', {
  exports: { scrapeBalanced, scrapeHeavy },
});

const _withRetry = mock.fn((fn) => fn());
mock.module('../lib/retry.mjs', {
  exports: { withRetry: _withRetry, rateLimit: mock.fn(async () => {}) },
});

const assessContentQuality = mock.fn(() => ({
  qualityPassed: true,
  hasRealContent: true,
  captchaDetected: false,
  loginWall: false,
  likelySPA: false,
  contentScore: 80,
}));

mock.module('../lib/quality.mjs', {
  exports: { assessContentQuality, detectLoginWall: () => false, scoreContent: () => 80 },
});

// Dynamic import AFTER mocks are registered
const { autoEscalate } = await import('../lib/engine.mjs');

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
    reset();
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(fetchUltraLight.mock.callCount(), 1);
    assert.equal(fetchLight.mock.callCount(), 0);
  });

  it('escalates when ultralight fails, light passes', async () => {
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
    reset();
    const logs = [];
    await autoEscalate('https://example.com', {}, { log: (msg) => logs.push(msg) });
    assert.ok(logs.length > 0);
    assert.ok(logs[0].includes('OK'));
  });

  // L5: log messages include per-tier timing
  it('log includes timing in ms for successful tier', async () => {
    reset();
    const logs = [];
    await autoEscalate('https://example.com', {}, { log: (msg) => logs.push(msg) });
    assert.ok(
      logs.some((l) => /\d+ms/.test(l)),
      `Expected timing in log: ${logs[0]}`,
    );
  });

  it('log includes timing for escalated tiers', async () => {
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
    const logs = [];
    await autoEscalate('https://example.com', {}, { log: (msg) => logs.push(msg) });
    // Both the escalation log and the OK log should have timing
    assert.ok(
      logs.some((l) => /escalating.*\d+ms/.test(l) || /,\s*\d+ms/.test(l)),
      `Expected timing in escalation log: ${JSON.stringify(logs)}`,
    );
  });

  it('log includes timing on failure', async () => {
    reset();
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('boom');
    });
    fetchLight.mock.mockImplementation(() => {
      throw new Error('boom');
    });
    scrapeBalanced.mock.mockImplementation(() => {
      throw new Error('boom');
    });
    scrapeHeavy.mock.mockImplementation(() => {
      throw new Error('boom');
    });
    const logs = [];
    await assert.rejects(
      () => autoEscalate('https://example.com', {}, { log: (msg) => logs.push(msg) }),
      /All tiers failed/,
    );
    assert.ok(
      logs.some((l) => /failed.*\d+ms/.test(l)),
      `Expected timing in failure log: ${JSON.stringify(logs)}`,
    );
  });

  it('balanced passes on hasRealContent alone (lower bar)', async () => {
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
    reset();
    let retryArgs = [];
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
