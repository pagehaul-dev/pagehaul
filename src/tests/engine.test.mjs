// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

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
let clearDomainIntel;
if (hasMockModule) {
  await mockLib('fetch.mjs', {
    fetchUltraLight,
    fetchLight,
  });

  await mockLib('browser.mjs', {
    launchBrowser,
    canAdmitBrowser,
  });

  await mockLib('waf.mjs', {
    detectWaf,
  });

  await mockLib('retry.mjs', {
    withRetry: _withRetry,
    rateLimit: mock.fn(async () => {}),
  });

  await mockLib('quality.mjs', {
    assessContentQuality,
    detectLoginWall: () => false,
    scoreContent: () => 80,
  });

  // Domain-intel is a process-global store, and autoEscalate consults it for the
  // starting tier on EVERY call (strategy-advisor.mjs getStrategy). This suite
  // records outcomes through recordScrapeResult/recordFetchOutcome as a side
  // effect of the walk, so without a reset one test teaches the advisor that
  // example.com works at `balanced` and the NEXT test starts its walk at the
  // browser tier — which is how `withRetry called with correct retry counts per
  // tier` came to observe tier='balanced' on its first and only call. Real
  // cross-test coupling through product state, not through a shared mock.
  // clearDomainIntel is the product's own reset seam; nothing is stubbed.
  clearDomainIntel = (await import('../lib/domain-intel.mjs')).clearDomainIntel;

  // Dynamic import AFTER mocks are registered
  {
    autoEscalate = (await import('../lib/engine.mjs')).autoEscalate;
  }
}

// ponytail: default fetch implementation — reset() restores this after tests override it
const defaultFetchHtml = '<html><body><p>Good content</p></body></html>';
const defaultFetchImpl = () => defaultFetchHtml;

// F6/F19: the browser-tier bar is on VISIBLE text length (engine.mjs
// `_visibleText(html).length >= 500`), not raw HTML length. The 45-char default
// fixture can never clear it, so any test asserting a browser tier is ACCEPTED
// on a lower bar has to hand it real prose.
const LONG_PROSE =
  'The renderer has already executed the page scripts, so what arrives here is the ' +
  'document after hydration rather than the shell that the HTTP tiers were handed. ' +
  'That distinction is the whole reason the browser tiers exist: a single-page app ' +
  'serves a nearly empty shell to a plain fetch and the full article to a real ' +
  'browser, and any bar written against raw markup scores those two identically. ' +
  'Measuring visible text instead of raw markup is what keeps a challenge page or ' +
  'an interstitial from passing as content, because the words a visitor would ' +
  'actually read are the only thing worth returning to them. ';
const longProseHtml = `<html><body><p>${LONG_PROSE}</p></body></html>`;
// why the guard: this fixture exists to clear a numeric threshold. An earlier
// draft was 394 chars against a 500 bar and the test failed for a reason that
// had nothing to do with the gate it was written to pin. A fixture that can rot
// below its own threshold needs a threshold assertion next to it.
const VISIBLE_TEXT_BAR = 500;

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
  // The advisor's learned state is keyed by (domain, tenantId) and lives in
  // domain-intel.mjs's module-global Map. 'default' is autoEscalate's own default
  // tenantId. Resetting only the mocks leaves the store populated, and the next
  // test's walk starts wherever the last test taught it to start.
  clearDomainIntel?.('default');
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

  // why V2r/T15: the CAPTCHA contract has two halves (pinned in captcha-refusal.test.mjs):
  // HTTP tiers (ultralight/light) CONTINUE the walk — they do NOT refuse.
  // Browser tiers (balanced/heavy) REFUSE with CONTENT_BLOCKED.
  // If no browser available, the walk ends TIER_EXCEEDED.
  // This test pins reCAPTCHA on HTTP tiers → continues → browser tier refuses.
  it('continues walk on reCAPTCHA at HTTP tier, refuses at browser tier (V2r/T15)', async () => {
    if (!hasMockModule) return;
    reset();
    // reCAPTCHA detected on ALL tiers (mock returns same for all)
    // ultralight → continue, light → continue, balanced → refuse
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      captchaDetected: true,
      captchaType: 'reCAPTCHA',
      loginWall: false,
      likelySPA: false,
      contentScore: 5,
    }));
    await assert.rejects(() => autoEscalate('https://example.com'), {
      code: 'CONTENT_BLOCKED',
    });
    // HTTP tiers continue the walk
    assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight must be tried');
    assert.equal(fetchLight.mock.callCount(), 1, 'light must be tried (HTTP tier continues)');
    // Browser tier (balanced) refuses
    assert.equal(launchBrowser.mock.callCount(), 1, 'browser tier must be reached and refuse');
  });

  // why V2r/T15: CF Turnstile on HTTP tier gets ONE retry, then CONTINUES walk.
  // Browser tier refuses. Old test expected immediate refusal after retry.
  it('retries once for Cloudflare Turnstile on HTTP tier, then continues to browser tier which refuses', async () => {
    if (!hasMockModule) return;
    reset();
    // CF Turnstile on ultralight → one retry (cfRetried latches), then continues
    // Same captcha detected on light → continues → balanced refuses
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      captchaDetected: true,
      captchaType: 'Cloudflare Turnstile',
      loginWall: false,
      likelySPA: false,
      contentScore: 5,
    }));
    _withRetry.mock.mockImplementation((fn) => fn());
    await assert.rejects(() => autoEscalate('https://example.com'), {
      code: 'CONTENT_BLOCKED',
    });
    // Exactly one CF retry on ultralight (original + 1 retry)
    assert.equal(fetchUltraLight.mock.callCount(), 2, 'exactly one CF retry on ultralight');
    // HTTP tiers continue walk
    assert.equal(fetchLight.mock.callCount(), 1, 'light must be tried after CF retry failure');
    // Browser tier refuses
    assert.equal(launchBrowser.mock.callCount(), 1, 'browser tier must be reached and refuse');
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

  // why F6/F19: the browser-tier bar is `visibleLen >= 500 && !captchaDetected`
  // (engine.mjs:208) — visible TEXT length, because a browser-tier challenge
  // page clears any raw-length bar. The old assertion ("hasRealContent alone")
  // predates that and passed only because the 45-char default fixture happened
  // to be scored by a stubbed quality that never saw the real gate. Renamed and
  // re-derived: the browser gets real prose, qualityPassed stays false, and the
  // walk must still accept it.
  it('balanced accepts sub-threshold quality once visible text clears 500 chars', async () => {
    if (!hasMockModule) return;
    reset();
    launchBrowser.mock.mockImplementation(() => longProseHtml);
    assert.ok(
      LONG_PROSE.length >= VISIBLE_TEXT_BAR,
      `fixture is ${LONG_PROSE.length} chars, below the ${VISIBLE_TEXT_BAR} bar it exists to clear`,
    );
    // why: async — _raceWithBalanced calls `.then` on withRetry's return value.
    // The sync `(fn) => fn()` in reset() returns a string, so the light branch
    // throws "withRetry(...).then is not a function", the race swallows it via
    // `.catch(() => null)`, and the walk escalates sequentially. Same hazard the
    // CRITICAL-4 test below documents, reached here by a different route.
    _withRetry.mock.mockImplementation(async (fn) => fn());
    // dispatch on html, not a call counter — the race scores tiers concurrently
    // (see the balanced-wins-race test below for the full account)
    assessContentQuality.mock.mockImplementation((html) => {
      if (html.includes('The renderer has already executed'))
        // the browser result: qualityPassed stays false, so ONLY the visible-text
        // bar can accept it
        return {
          qualityPassed: false,
          hasRealContent: true,
          captchaDetected: false,
          loginWall: false,
          likelySPA: false,
          contentScore: 30,
        };
      // HTTP shells — low quality, so the walk escalates to the browser
      return {
        qualityPassed: false,
        hasRealContent: false,
        captchaDetected: false,
        loginWall: false,
        likelySPA: false,
        contentScore: 10,
      };
    });
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('The renderer has already executed'), 'balanced must be accepted');
    assert.equal(launchBrowser.mock.callCount(), 1, 'heavy must not be reached');
  });

  // The negative half of the same gate: prose under 500 visible chars is NOT
  // accepted, however good hasRealContent claims the raw markup is. Without this
  // the 500 threshold could be deleted and only the positive test would notice
  // nothing.
  it('balanced refuses a browser result under 500 visible chars', async () => {
    if (!hasMockModule) return;
    reset();
    _withRetry.mock.mockImplementation(async (fn) => fn());
    // constant: every tier, browser included, claims real content but scores
    // below the bar. Only the 500-char visible-text gate can refuse the browser.
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: true,
      captchaDetected: false,
      loginWall: false,
      likelySPA: false,
      contentScore: 30,
    }));
    await assert.rejects(() => autoEscalate('https://example.com'), {
      message: /All tiers failed/,
    });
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

  // The skip is one-directional (engine.mjs:192-199): a WAF hit jumps FORWARD to
  // the first browser tier, and only when that index is ahead. Mocking WAF as
  // detected on EVERY tier therefore drove the walk past balanced into heavy as
  // well, and the old `launchBrowser === 1` assertion was counting a shape the
  // test name never claimed. Scoped to the HTTP tier, which is what the name
  // says: light is SKIPPED (never tried) and balanced answers.
  it('WAF detected on HTTP tier skips to browser tier', async () => {
    if (!hasMockModule) return;
    reset();
    let qualityCall = 0;
    assessContentQuality.mock.mockImplementation(() => {
      qualityCall++;
      // why: ultralight scores low (WAF shell); the browser tier renders past it
      if (qualityCall === 1) return { qualityPassed: false, hasRealContent: false };
      return { qualityPassed: true, hasRealContent: true };
    });
    let wafCall = 0;
    detectWaf.mock.mockImplementation(() => {
      wafCall++;
      // only the HTTP tier sees the interstitial; the browser gets the real page
      if (wafCall > 1) return null;
      return {
        detected: true,
        vendor: 'Cloudflare',
        confidence: 0.9,
        evidence: ['cf-browser-verify'],
      };
    });
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('Good content'));
    assert.equal(fetchLight.mock.callCount(), 0, 'light must be skipped, not tried');
    assert.equal(launchBrowser.mock.callCount(), 1, 'browser tier must answer the WAF page');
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

  // The gate's polarity is the whole point of this pair: memory unavailable →
  // browser never launches. The HTTP tiers must THROW here, because graceful
  // degradation (engine.mjs:150-157) hands back bestHttpHtml when one exists —
  // which is the sibling test's subject, and made this one unrejectable.
  it('memory gate blocks browser tier when canAdmitBrowser returns false', async () => {
    if (!hasMockModule) return;
    reset();
    canAdmitBrowser.mock.mockImplementation(() => false);
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    fetchLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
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

  // The converse of the gate, and the assertion that makes the pair a real pin:
  // the previous test proves launchBrowser === 0 under pressure, this one proves
  // the browser is reached when memory is available. An exact call COUNT here
  // would pin the shape of the walk (the light→balanced race can launch balanced
  // before the sequential walk does), which is not what the gate is about.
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
    // every tier is reached and none clears the quality bar
    await assert.rejects(() => autoEscalate('https://example.com'), {
      message: /All tiers failed/,
    });
    assert.ok(
      launchBrowser.mock.callCount() > 0,
      'browser tier must run when memory is available — the gate is not skipping it',
    );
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
  // why: the old comment here claimed mocking withRetry "skips the 5s sleep by
  // returning immediately". It did not — the sleep is a bare
  // `await new Promise(r => setTimeout(r, 5000))` at engine.mjs:255, entirely
  // outside withRetry, so every run of this test really burned 5 seconds. The
  // clock is not stubbed because stubbing it would fork the timing contract
  // under test; the sleep is accepted and the assertion moved to what matters.
  //
  // The verdict also changed under V2r: a failed CF retry is not a licence to
  // return the challenge page. The walk continues and the browser tier refuses.
  it('retries once on Cloudflare Turnstile CAPTCHA, then refuses at the browser tier', async () => {
    if (!hasMockModule) return;
    reset();
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: false,
      hasRealContent: false,
      captchaDetected: true,
      captchaType: 'Cloudflare Turnstile',
      contentScore: 5,
    }));
    _withRetry.mock.mockImplementation((fn) => fn());
    await assert.rejects(() => autoEscalate('https://example.com'), {
      code: 'CONTENT_BLOCKED',
    });
    // the one-shot retry actually happened: original fetch + one CF retry
    assert.equal(
      fetchUltraLight.mock.callCount(),
      2,
      'exactly one CF retry on ultralight — cfRetried must latch, not loop',
    );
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
  // The old version of this test never reached the race: fetchUltraLight was left
  // on its default (good content), so the walk accepted at ultralight and
  // returned before light was ever tried. It asserted "light won" about a code
  // path that did not execute. ultralight now throws, which is what actually
  // gets the walk to light and into _raceWithBalanced.
  it('light wins race when it returns quickly with good content', async () => {
    if (!hasMockModule) return;
    reset();
    fetchUltraLight.mock.mockImplementation(() => {
      throw new Error('fail');
    });
    _withRetry.mock.mockImplementation(async (fn) => fn());
    fetchLight.mock.mockImplementation(() => '<html><body>light won</body></html>');
    assessContentQuality.mock.mockImplementation(() => ({
      qualityPassed: true,
      hasRealContent: true,
      contentScore: 80,
    }));
    detectWaf.mock.mockImplementation(() => null);
    const html = await autoEscalate('https://example.com');
    assert.ok(html.includes('light won'), 'light should win the race');
    // The escalation is the load-bearing part: 'light won' is only reachable if
    // ultralight was tried and rejected. (An earlier draft also asserted
    // launchBrowser === 0, which cannot fail here — the 2s race timer is cleared
    // before it can fire, so the browser is never launched under ANY outcome.
    // An assertion that cannot fail is not a pin.)
    assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight must be tried and rejected');
  });

  // Two things had to change for this test to test anything.
  //
  // 1. detectWaf returned a hit for EVERY tier, so the walk's own WAF skip
  //    (engine.mjs:192-199) jumped ultralight straight past light to balanced —
  //    _raceWithBalanced was never entered. WAF is now scoped to the race's own
  //    check (engine.mjs:378), reached only once light is actually racing.
  // 2. The race's balanced branch does not exist until _RACE_THRESHOLD_MS
  //    (2000ms) elapses, and lightPromise's settle handler clears that timer
  //    whenever light resolves first (engine.mjs:469-478). With an instant light
  //    mock the timer is ALWAYS cleared before it can fire, so "balanced wins
  //    the race" is unreachable without a genuinely slow light tier. The delay
  //    is real wall-clock rather than a stubbed clock: stubbing setTimeout here
  //    would fork the very threshold the test exists to pin.
  it(
    'balanced wins race when light is slow and returns SPA content',
    { timeout: 15000 },
    async () => {
      if (!hasMockModule) return;
      reset();
      _withRetry.mock.mockImplementation(async (fn) => fn());
      // slow light — outlives the 2s threshold so balanced launches speculatively
      fetchLight.mock.mockImplementation(
        () => new Promise((r) => setTimeout(() => r('<html><body>SPA shell</body></html>'), 2100)),
      );
      launchBrowser.mock.mockImplementation(() => '<html><body>balanced rendered</body></html>');
      // why dispatch on the HTML, not on a call counter: inside the race, light
      // and balanced are scored concurrently, and the 2s timer decides which
      // finishes first. A `qualityCall === 2 -> light` script silently mislabels
      // balanced's result as light's whenever the timer wins the race — the
      // test then "proves" light won while the product did the opposite. The
      // html each tier returns is the only stable identity available here.
      assessContentQuality.mock.mockImplementation((html) => {
        if (html.includes('SPA shell'))
          // light, in the race — SPA shell: yields to balanced
          return {
            qualityPassed: false,
            hasRealContent: false,
            captchaDetected: false,
            likelySPA: true,
            contentScore: 5,
          };
        if (html.includes('balanced rendered'))
          // balanced, in the race — the real article
          return {
            qualityPassed: true,
            hasRealContent: true,
            captchaDetected: false,
            likelySPA: false,
            contentScore: 80,
          };
        // ultralight — low quality, no SPA, so the walk escalates to light
        return {
          qualityPassed: false,
          hasRealContent: false,
          captchaDetected: false,
          likelySPA: false,
          contentScore: 5,
        };
      });
      detectWaf.mock.mockImplementation(() => null);
      const logs = [];
      const html = await autoEscalate('https://example.com', {}, { log: (m) => logs.push(m) });
      assert.ok(html.includes('balanced rendered'), 'balanced should win the race');
      // The content assert alone does not prove the RACE won: after a null race
      // the walk escalates sequentially to balanced, which returns the same html
      // from the same quality mock. The log line is the only thing that
      // distinguishes "balanced won the race" from "balanced ran second".
      assert.ok(
        logs.some((l) => l.includes('balanced won race')),
        `balanced must win the RACE, not the sequential fallback — logs: ${JSON.stringify(logs)}`,
      );
    },
  );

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
