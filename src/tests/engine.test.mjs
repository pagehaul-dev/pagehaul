// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';

// ── Mock setup: mock.module() MUST run before dynamic import of engine.mjs ──

const fetchUltraLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const fetchLight = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const launchBrowser = mock.fn(() => '<html><body><p>Good content</p></body></html>');
const detectWaf = mock.fn(() => null);
const canAdmitBrowser = mock.fn(() => true);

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
    exports: { launchBrowser, canAdmitBrowser },
  });

  mock.module('../lib/waf.mjs', {
    exports: { detectWaf },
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
  launchBrowser.mock.resetCalls();
  // Restore default implementations (tests that override these need reset to undo)
  fetchUltraLight.mock.mockImplementation(defaultFetchImpl);
  fetchLight.mock.mockImplementation(defaultFetchImpl);
  launchBrowser.mock.mockImplementation(defaultFetchImpl);
  _withRetry.mock.resetCalls();
  detectWaf.mock.resetCalls();
  detectWaf.mock.mockImplementation(() => null);
  canAdmitBrowser.mock.resetCalls();
  canAdmitBrowser.mock.mockImplementation(() => true);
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
    assert.equal(launchBrowser.mock.callCount(), 1);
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
    launchBrowser.mock.mockImplementation(() => {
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
    assert.equal(launchBrowser.mock.callCount(), 0);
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
    assert.equal(launchBrowser.mock.callCount(), 1);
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

  // ─── WAF detection → skip to browser tier ──────────────────────────────────

  it('WAF detected on HTTP tier skips to browser tier', async () => {
    if (!hasMockModule) return;
    reset();
    let qualityCall = 0;
    assessContentQuality.mock.mockImplementation(() => {
      qualityCall++;
      // why: HTTP tiers return low quality, browser tier returns good
      if (qualityCall <= 2) return { qualityPassed: false, hasRealContent: false };
      return { qualityPassed: true, hasRealContent: true };
    });
    detectWaf.mock.mockImplementation(() => ({
      detected: true,
      vendor: 'Cloudflare',
      confidence: 0.9,
      evidence: ['cf-browser-verify'],
    }));
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    // why: WAF on ultralight should skip to balanced (browser tier)
    assert.equal(launchBrowser.mock.callCount(), 1);
  });

  it('no WAF allows normal escalation', async () => {
    if (!hasMockModule) return;
    reset();
    detectWaf.mock.mockImplementation(() => null);
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(fetchUltraLight.mock.callCount(), 1);
  });

  // ─── Memory gate (canAdmitBrowser) ────────────────────────────────────────

  it('memory gate blocks browser tier when canAdmitBrowser returns false', async () => {
    if (!hasMockModule) return;
    reset();
    canAdmitBrowser.mock.mockImplementation(() => false);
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
    // why: browser tier should be skipped entirely due to memory pressure
    assert.equal(launchBrowser.mock.callCount(), 0);
  });

  it('returns best HTTP result under memory pressure instead of throwing', async () => {
    if (!hasMockModule) return;
    reset();
    canAdmitBrowser.mock.mockImplementation(() => false);
    // HTTP tier returns good content
    fetchUltraLight.mock.mockImplementation(() => '<html><body>Good HTTP content</body></html>');
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: true,
      hasRealContent: true,
      captchaDetected: false,
      loginWall: false,
      likelySPA: false,
      contentScore: 80,
    }));
    const html = await autoEscalate('https://example.com');
    assert.ok(
      html.includes('Good HTTP content'),
      'should return HTTP-tier result under memory pressure',
    );
    assert.equal(launchBrowser.mock.callCount(), 0, 'browser should not launch');
  });

  it('memory gate allows browser tier when canAdmitBrowser returns true', async () => {
    if (!hasMockModule) return;
    reset();
    canAdmitBrowser.mock.mockImplementation(() => true);
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      captchaDetected: false,
      loginWall: false,
      likelySPA: false,
      contentScore: 5,
    }));
    await autoEscalate('https://example.com');
    assert.equal(launchBrowser.mock.callCount(), 1);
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

// ─── resolveTier ─────────────────────────────────────────────────────────────

describe('resolveTier', () => {
  it('resolves exact hostname match', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    const idx = resolveTier('https://example.com/page', { 'example.com': 'light' });
    assert.equal(idx, 1); // light = index 1
  });

  it('matches subdomains via suffix check', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    const idx = resolveTier('https://blog.example.com/post', { 'example.com': 'balanced' });
    assert.equal(idx, 2); // subdomain matched → balanced (index 2)
  });

  it('resolves wildcard fallback', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    const idx = resolveTier('https://unknown.com/page', { '*': 'ultralight' });
    assert.equal(idx, 0); // ultralight = index 0
  });

  it('returns 3 (all tiers) when no hint matches', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    const idx = resolveTier('https://unknown.com/page', {});
    assert.equal(idx, 3);
  });

  it('returns 3 for invalid URL', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    const idx = resolveTier('not-a-url', { 'example.com': 'light' });
    assert.equal(idx, 3);
  });

  it('returns 0 for invalid tier name (fail-conservative)', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    const idx = resolveTier('https://example.com', { 'example.com': 'invalid' });
    assert.equal(idx, 0);
  });
});

// ─── CF Turnstile retry (lines 139-176) ────────────────────────────────────

describe('autoEscalate CF Turnstile retry', () => {
  it('retries once on Cloudflare Turnstile CAPTCHA then returns html', async () => {
    if (!hasMockModule) return;
    reset();
    let qualityCall = 0;
    assessContentQuality.mock.mockImplementation(() => {
      qualityCall++;
      if (qualityCall === 1)
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: true,
          captchaType: 'Cloudflare Turnstile',
          contentScore: 5,
        };
      // retry call: also fails quality
      return {
        qualityPassed: false,
        hasRealContent: false,
        captchaDetected: true,
        captchaType: 'Cloudflare Turnstile',
        contentScore: 5,
      };
    });
    // Mock withRetry to skip the 5s sleep by returning immediately
    _withRetry.mock.mockImplementation((fn) => fn());
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'), 'should return html even after CF retry fails');
  });

  it('CF retry succeeds on second attempt', async () => {
    if (!hasMockModule) return;
    reset();
    let qualityCall = 0;
    assessContentQuality.mock.mockImplementation(() => {
      qualityCall++;
      if (qualityCall === 1)
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: true,
          captchaType: 'Cloudflare Turnstile',
          contentScore: 5,
        };
      // retry call: passes quality
      return { qualityPassed: true, hasRealContent: true, contentScore: 80 };
    });
    _withRetry.mock.mockImplementation((fn) => fn());
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
  });
});

// ─── HTTP 403/429 jump to browser tier (lines 184-197) ─────────────────────

describe('autoEscalate HTTP 403/429 escalation', () => {
  it('jumps to browser tier on HTTP 403', async () => {
    if (!hasMockModule) return;
    reset();
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('HTTP 403 Forbidden');
    });
    fetchLight.mock.mockImplementation(() => {
      throw new Error('HTTP 403 Forbidden');
    });
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: true,
      hasRealContent: true,
    }));
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(launchBrowser.mock.callCount(), 1, 'should jump to browser tier');
  });

  it('jumps to browser tier on HTTP 429', async () => {
    if (!hasMockModule) return;
    reset();
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('HTTP 429 Too Many Requests');
    });
    fetchLight.mock.mockImplementation(() => {
      throw new Error('HTTP 429 Too Many Requests');
    });
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: true,
      hasRealContent: true,
    }));
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(launchBrowser.mock.callCount(), 1);
  });
});

// ─── Memory gate graceful degradation (lines 91-100) ───────────────────────

describe('autoEscalate memory pressure degradation', () => {
  it('returns degraded HTTP result when browser blocked and HTTP content exists', async () => {
    if (!hasMockModule) return;
    reset();
    fetchUltraLight.mock.mockImplementation(() => '<html><body>degraded</body></html>');
    fetchLight.mock.mockImplementation(() => '<html><body>degraded</body></html>');
    canAdmitBrowser.mock.mockImplementation(() => false);
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      contentScore: 5,
    }));
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('degraded'), 'should return degraded HTTP result');
  });
});

// ─── _raceWithBalanced (lines 211-278) ─────────────────────────────────────

describe('autoEscalate speculative tier racing', () => {
  it('light wins race when it returns quickly with good content', async () => {
    if (!hasMockModule) return;
    reset();
    // Mock _withRetry to resolve the light fetch immediately
    _withRetry.mock.mockImplementation((fn) => fn());
    // Light tier returns good content
    fetchLight.mock.mockImplementation(() => '<html><body>light won</body></html>');
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: true,
      hasRealContent: true,
      contentScore: 80,
    }));
    detectWaf.mock.mockImplementation(() => null);
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('light won'), 'light should win the race');
  });

  it('balanced wins race when light returns WAF/SPA content', async () => {
    if (!hasMockModule) return;
    reset();
    // _withRetry: light returns WAF content, balanced returns good content
    let retryCall = 0;
    _withRetry.mock.mockImplementation((fn, tier) => {
      retryCall++;
      if (tier === 'light') return fn();
      return fn();
    });
    fetchLight.mock.mockImplementation(() => '<html><body>WAF page</body></html>');
    launchBrowser.mock.mockImplementation(() => '<html><body>balanced rendered</body></html>');
    let qualityCall = 0;
    assessContentQuality.mock.mockImplementation(() => {
      qualityCall++;
      if (qualityCall <= 1) {
        // ultralight fails
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: false,
          contentScore: 5,
        };
      }
      // light (in race) — WAF detected, yields to balanced
      return {
        qualityPassed: false,
        hasRealContent: false,
        captchaDetected: false,
        likelySPA: false,
        contentScore: 5,
      };
    });
    detectWaf.mock.mockImplementation(() => ({ detected: true, vendor: 'Cloudflare' }));
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('balanced rendered'), 'balanced should win the race');
  });

  // CRITICAL-4: light returns null before the 2s race timer fires. Pre-fix,
  // clearTimeout(timer) cancelled the only code path that resolves
  // balancedPromise → Promise.all hangs forever. Because nothing keeps the
  // event loop alive, Node exits 0 with empty output (undetectable data loss).
  // The guard timer keeps the loop alive so the hang surfaces as a failure.
  it(
    'resolves when light yields null before balanced launches (CRITICAL-4)',
    { timeout: 10000 },
    async () => {
      if (!hasMockModule) return;
      reset();
      // why: async — real withRetry returns a Promise. A sync (fn) => fn() mock
      // returns a string that has no .then(), making _raceWithBalanced throw
      // before the race Promise.all is constructed (silently bypassing the hang).
      _withRetry.mock.mockImplementation(async (fn) => fn());
      fetchUltraLight.mock.mockImplementation(() => {
        throw new Error('fail');
      });
      fetchLight.mock.mockImplementation(() => '<html><body>low quality page</body></html>');
      assessContentQuality.mock.mockImplementation(() => ({
        qualityPassed: false,
        hasRealContent: false,
        captchaDetected: false,
        loginWall: false,
        likelySPA: false,
        contentScore: 5,
      }));
      detectWaf.mock.mockImplementation(() => null);

      const guardTimer = {};
      const hangGuard = new Promise((_, reject) => {
        guardTimer.id = setTimeout(
          () => reject(new Error('race timer hang: autoEscalate never resolved')),
          3000,
        );
      });
      try {
        await assert.rejects(Promise.race([autoEscalate('https://example.com'), hangGuard]), {
          message: /All tiers failed/,
        });
      } finally {
        clearTimeout(guardTimer.id);
      }
    },
  );
});
