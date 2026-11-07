// SPDX-License-Identifier: MIT
// ─── Challenge Recovery Tests ────────────────────────────────────────────────────
// Tests for challenge-recovery.mjs — automatic challenge detection and recovery
// integrated with the auto-escalation pipeline. Covers CAPTCHA, Cloudflare,
// cookie gates, WAF, login walls, and recovery strategies.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectChallenge,
  attemptChallengeRecovery,
  checkAndRecoverChallenge,
} from '../lib/challenge-recovery.mjs';

// Test HTML fixtures for different challenge types
const FIXTURES = {
  // CAPTCHA variants
  cloudflareTurnstile: `
    <html><body>
      <div id="cf-challenge-running">Challenge running...</div>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
      <div class="cf-turnstile" data-sitekey="test-key"></div>
    </body></html>
  `,

  recaptcha: `
    <html><body>
      <div class="g-recaptcha" data-sitekey="6Le-test"></div>
      <script src="https://www.google.com/recaptcha/api.js"></script>
    </body></html>
  `,

  hcaptcha: `
    <html><body>
      <div class="h-captcha" data-sitekey="test-hcaptcha"></div>
      <script src="https://hcaptcha.com/1/api.js"></script>
    </body></html>
  `,

  // Cloudflare interstitial (not Turnstile)
  cloudflareInterstitial: `
    <html><body>
      <div id="challenge-running">Please wait...</div>
      <div class="challenge-stage">Checking your browser...</div>
      <form id="challenge-form" action="/cdn-cgi/challenge-platform/h/g" method="POST">
        <input type="hidden" name="cf_chl_opt" value="test">
      </form>
    </body></html>
  `,

  // Cookie gate
  cookieGate: `
    <html><body>
      <h1>Cookies are required</h1>
      <p>Please enable cookies in your browser to access this site.</p>
    </body></html>
  `,

  cookieGateAlt: `
    <html><body>
      <h1>Enable cookies</h1>
      <p>Cookies required to view this page.</p>
    </body></html>
  `,

  // Soft block (generic) - uses AWS WAF markers (challenge-container, gokuProps)
  // without CAPTCHA keywords like "prove your humanity" to avoid false positive
  softBlock: `
    <html><body>
      <div class="challenge-container">Access verification required</div>
      <script>gokuProps = {key: 'value'};</script>
    </body></html>
  `,

  // WAF block
  wafBlock: `
    <html><body>
      <h1>Access Denied</h1>
      <p>You have been blocked by AWS WAF.</p>
      <div id="aws-waf-token">token</div>
    </body></html>
  `,

  // Login wall
  loginWall: `
    <html><body>
      <h1>Sign in to continue</h1>
      <p>Please log in to view this content.</p>
      <form action="/login" method="POST">
        <input type="email" name="email">
        <input type="password" name="password">
      </form>
    </body></html>
  `,

  // Clean content (no challenge)
  cleanContent: `
    <html><body>
      <article>
        <h1>Real Article Title</h1>
        <p>This is a real article with substantial content that should pass all quality checks. It has multiple paragraphs with real sentences and meaningful information.</p>
        <p>Another paragraph with more content to ensure the article is long enough to be considered real content by the quality assessment algorithms.</p>
      </article>
    </body></html>
  `,
};

describe('detectChallenge', () => {
  describe('CAPTCHA detection', () => {
    it('detects Cloudflare Turnstile with high confidence and tier-escalation strategy', () => {
      const result = detectChallenge(FIXTURES.cloudflareTurnstile, 'balanced');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'captcha');
      assert.strictEqual(result.subtype, 'Cloudflare Turnstile');
      assert.ok(result.confidence >= 0.9);
      assert.strictEqual(result.recoverable, false); // Solvers moved to hosted arm
      assert.deepStrictEqual(result.recoveryStrategies, ['tier-escalation']);
    });

    it('detects reCAPTCHA with tier-escalation strategy', () => {
      const result = detectChallenge(FIXTURES.recaptcha, 'light');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'captcha');
      assert.strictEqual(result.subtype, 'reCAPTCHA');
      assert.ok(result.confidence >= 0.8);
      assert.strictEqual(result.recoverable, false); // Solvers moved to hosted arm
      assert.deepStrictEqual(result.recoveryStrategies, ['tier-escalation']);
    });

    it('detects hCaptcha with tier-escalation strategy', () => {
      const result = detectChallenge(FIXTURES.hcaptcha, 'ultralight');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'captcha');
      assert.strictEqual(result.subtype, 'hCaptcha');
      assert.ok(result.confidence >= 0.8);
      assert.strictEqual(result.recoverable, false); // Solvers moved to hosted arm
      assert.deepStrictEqual(result.recoveryStrategies, ['tier-escalation']);
    });
  });

  describe('Cloudflare interstitial detection', () => {
    it('detects CF interstitial with bounded-retry strategy', () => {
      const result = detectChallenge(FIXTURES.cloudflareInterstitial, 'light');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'cloudflare');
      assert.strictEqual(result.subtype, 'interstitial');
      assert.ok(result.confidence >= 0.9);
      assert.strictEqual(result.recoverable, true);
      assert.deepStrictEqual(result.recoveryStrategies, ['tier-escalation', 'bounded-retry']);
    });
  });

  describe('Cookie gate detection', () => {
    it('detects "Cookies are required" variant', () => {
      const result = detectChallenge(FIXTURES.cookieGate, 'balanced');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'cookie-gate');
      assert.ok(result.confidence >= 0.8);
      assert.strictEqual(result.recoverable, true);
      assert.deepStrictEqual(result.recoveryStrategies, ['bounded-retry', 'tier-escalation']);
    });

    it('detects "Enable cookies" variant', () => {
      const result = detectChallenge(FIXTURES.cookieGateAlt, 'heavy');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'cookie-gate');
      // Cookie gate doesn't check tier - always returns both strategies
      assert.deepStrictEqual(result.recoveryStrategies, ['bounded-retry', 'tier-escalation']);
    });
  });

  describe('Soft block detection', () => {
    it('detects generic soft block with tier-escalation and proxy-rotation', () => {
      const result = detectChallenge(FIXTURES.softBlock, 'light');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'soft-block');
      assert.deepStrictEqual(result.recoveryStrategies, ['tier-escalation', 'proxy-rotation']);
    });
  });

  describe('WAF detection', () => {
    it('detects WAF block with tier-escalation and proxy-rotation', () => {
      const result = detectChallenge(FIXTURES.wafBlock, 'light');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'waf');
      assert.deepStrictEqual(result.recoveryStrategies, ['tier-escalation', 'proxy-rotation']);
    });

    it('marks WAF as NOT recoverable on heavy tier', () => {
      const result = detectChallenge(FIXTURES.wafBlock, 'heavy');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'waf');
      assert.strictEqual(result.recoverable, false);
      assert.deepStrictEqual(result.recoveryStrategies, []);
    });
  });

  describe('Login wall detection', () => {
    it('detects login wall as non-recoverable', () => {
      const result = detectChallenge(FIXTURES.loginWall, 'balanced');
      assert.strictEqual(result.detected, true);
      assert.strictEqual(result.type, 'login-wall');
      assert.strictEqual(result.subtype, 'authentication-required');
      assert.strictEqual(result.recoverable, false);
      assert.deepStrictEqual(result.recoveryStrategies, []);
    });
  });

  describe('Quality-based CAPTCHA detection', () => {
    // The previous test here was named 'falls back to quality module captcha
    // detection' but called detectChallenge(FIXTURES.softBlock) — the same fixture the
    // Soft block suite above had already proven returns type 'soft-block'. It asserted
    // only `detected === true` and its own comment conceded it "could be detected as
    // soft-block or captcha depending on marker priority", so it covered nothing.
    //
    // It also named a fallback that does not exist. detectChallenge's captcha branch
    // (challenge-recovery.mjs:50) already calls detectCaptcha(html), and the quality
    // fallback it claimed to test was gated on `quality.captchaDetected`, which
    // quality.mjs:200 sets to that same detectCaptcha(html).detected. Same function,
    // same argument: if it is true the first branch already returned, and if it is
    // false the fallback cannot fire. That branch was dead code and has been removed.
    //
    // What IS worth pinning is the ORDERING the removal makes load-bearing: captcha
    // detection must run before the soft-block check. Turnstile fixtures carry
    // `cf-challenge-running`, which is a soft-block marker, so reordering silently
    // downgrades a solvable captcha to a generic 'soft-block' and drops
    // the captcha-specific recovery path.
    it('checks CAPTCHA before soft-block when a fixture carries both markers', () => {
      const both = `<div class="cf-turnstile" data-sitekey="k"></div>
        <script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
        ${FIXTURES.softBlock}`;
      // Premise: this really is a dual-marker fixture, and soft-block alone would win
      // if the ordering were reversed.
      assert.strictEqual(
        detectChallenge(FIXTURES.softBlock, 'balanced').type,
        'soft-block',
        'premise: the soft-block fixture must detect as soft-block on its own',
      );
      assert.strictEqual(
        detectChallenge(both, 'balanced').type,
        'captcha',
        'captcha must be checked before soft-block — a Turnstile page carrying soft-block ' +
          'markers would otherwise be downgraded and lose the captcha recovery path',
      );
      // CAPTCHA branch returns tier-escalation only (solvers moved to hosted arm)
      assert.deepStrictEqual(
        detectChallenge(both, 'balanced').recoveryStrategies,
        ['tier-escalation'],
        'the captcha branch must supply the recovery strategy the soft-block branch cannot',
      );
    });
  });

  describe('Clean content', () => {
    it('returns no challenge for clean content', () => {
      const result = detectChallenge(FIXTURES.cleanContent, 'balanced');
      assert.strictEqual(result.detected, false);
      assert.strictEqual(result.type, null);
      assert.strictEqual(result.confidence, 0);
      assert.strictEqual(result.recoverable, false);
    });
  });

  describe('Edge cases', () => {
    it('handles null/undefined input', () => {
      assert.deepStrictEqual(detectChallenge(null), {
        detected: false,
        type: null,
        subtype: null,
        confidence: 0,
        recoverable: false,
        recoveryStrategies: [],
      });
      assert.deepStrictEqual(detectChallenge(undefined), {
        detected: false,
        type: null,
        subtype: null,
        confidence: 0,
        recoverable: false,
        recoveryStrategies: [],
      });
      assert.deepStrictEqual(detectChallenge(''), {
        detected: false,
        type: null,
        subtype: null,
        confidence: 0,
        recoverable: false,
        recoveryStrategies: [],
      });
      assert.deepStrictEqual(detectChallenge(123), {
        detected: false,
        type: null,
        subtype: null,
        confidence: 0,
        recoverable: false,
        recoveryStrategies: [],
      });
    });
  });
});

describe('attemptChallengeRecovery', () => {
  // Note: Full integration tests require Playwright browser instance
  // These test the function interface and error handling logic

  it('returns not recoverable for non-recoverable challenges', async () => {
    const challenge = {
      detected: true,
      type: 'login-wall',
      recoverable: false,
      recoveryStrategies: [],
    };
    const result = await attemptChallengeRecovery({
      page: null,
      url: 'https://example.com',
      challenge,
      options: { log: () => {} },
    });
    assert.strictEqual(result.success, false);
    assert.strictEqual(result.strategy, 'none');
    assert.strictEqual(result.reason, 'not recoverable');
    assert.strictEqual(result.shouldEscalate, true);
  });

  it('returns tier-escalation request for tier-escalation strategy', async () => {
    const challenge = {
      detected: true,
      type: 'waf',
      recoverable: true,
      recoveryStrategies: ['tier-escalation'],
    };
    const result = await attemptChallengeRecovery({
      page: null,
      url: 'https://example.com',
      challenge,
      options: { log: () => {} },
    });
    assert.strictEqual(result.success, false);
    assert.strictEqual(result.strategy, 'tier-escalation');
    assert.strictEqual(result.reason, 'escalate to next tier');
    assert.strictEqual(result.shouldEscalate, true);
  });

  it('returns proxy-rotation request for proxy-rotation strategy', async () => {
    const challenge = {
      detected: true,
      type: 'waf',
      recoverable: true,
      recoveryStrategies: ['proxy-rotation'],
    };
    const result = await attemptChallengeRecovery({
      page: null,
      url: 'https://example.com',
      challenge,
      options: { log: () => {} },
    });
    assert.strictEqual(result.success, false);
    assert.strictEqual(result.strategy, 'proxy-rotation');
    assert.strictEqual(result.reason, 'rotate proxy');
    assert.strictEqual(result.shouldEscalate, true);
  });

  it('handles unknown strategy gracefully', async () => {
    const challenge = {
      detected: true,
      type: 'unknown',
      recoverable: true,
      recoveryStrategies: ['unknown-strategy'],
    };
    const result = await attemptChallengeRecovery({
      page: null,
      url: 'https://example.com',
      challenge,
      options: { log: () => {} },
    });
    assert.strictEqual(result.success, false);
    assert.strictEqual(result.strategy, 'exhausted');
    assert.ok(result.reason.includes('all recovery strategies failed'));
    assert.strictEqual(result.shouldEscalate, true);
  });
});

describe('checkAndRecoverChallenge', () => {
  it('returns no recovery for HTTP tiers without page', async () => {
    const result = await checkAndRecoverChallenge({
      html: FIXTURES.cloudflareTurnstile,
      tier: 'light',
      url: 'https://example.com',
      options: { log: () => {} },
    });
    assert.strictEqual(result.recovered, false);
    assert.strictEqual(result.shouldEscalate, true);
    assert.ok(result.reason.includes('HTTP tier'));
  });

  it('returns no recovery when no challenge detected', async () => {
    const result = await checkAndRecoverChallenge({
      html: FIXTURES.cleanContent,
      tier: 'balanced',
      url: 'https://example.com',
      page: {},
      options: { log: () => {} },
    });
    assert.strictEqual(result.recovered, false);
    assert.strictEqual(result.shouldEscalate, false);
  });

  it('throws CONTENT_BLOCKED for CAPTCHA on heavy tier', async () => {
    try {
      await checkAndRecoverChallenge({
        html: FIXTURES.cloudflareTurnstile,
        tier: 'heavy',
        url: 'https://example.com',
        page: {},
        options: { log: () => {} },
      });
      assert.fail('Should have thrown CONTENT_BLOCKED');
    } catch (err) {
      assert.strictEqual(err.code, 'CONTENT_BLOCKED');
      assert.ok(err.message.includes('captcha challenge'));
      assert.ok(err.message.includes('heavy tier'));
    }
  });
});

// ─── Family-parametrized pin tests (council 2026-09-10) ───────────────────────
// Every challenge type must be detected and pinned so sibling drift is caught
describe('Family: all challenge types detected with correct recovery metadata', () => {
  const CHALLENGE_FAMILY = [
    {
      name: 'Cloudflare Turnstile',
      html: FIXTURES.cloudflareTurnstile,
      expectedType: 'captcha',
      expectedSubtype: 'Cloudflare Turnstile',
      expectedStrategies: ['tier-escalation'],
      expectedRecoverable: false,
    },
    {
      name: 'reCAPTCHA',
      html: FIXTURES.recaptcha,
      expectedType: 'captcha',
      expectedSubtype: 'reCAPTCHA',
      expectedStrategies: ['tier-escalation'],
      expectedRecoverable: false,
    },
    {
      name: 'hCaptcha',
      html: FIXTURES.hcaptcha,
      expectedType: 'captcha',
      expectedSubtype: 'hCaptcha',
      expectedStrategies: ['tier-escalation'],
      expectedRecoverable: false,
    },
    {
      name: 'Cloudflare Interstitial',
      html: FIXTURES.cloudflareInterstitial,
      expectedType: 'cloudflare',
      expectedSubtype: 'interstitial',
      expectedStrategies: ['tier-escalation', 'bounded-retry'],
      expectedRecoverable: true,
    },
    {
      name: 'Cookie Gate (required)',
      html: FIXTURES.cookieGate,
      expectedType: 'cookie-gate',
      expectedSubtype: 'cookie-required',
      expectedStrategies: ['bounded-retry', 'tier-escalation'],
      expectedRecoverable: true,
    },
    {
      name: 'Cookie Gate (enable)',
      html: FIXTURES.cookieGateAlt,
      expectedType: 'cookie-gate',
      expectedSubtype: 'cookie-required',
      expectedStrategies: ['bounded-retry', 'tier-escalation'],
      expectedRecoverable: true,
    },
    {
      name: 'Generic Soft Block',
      html: FIXTURES.softBlock,
      expectedType: 'soft-block',
      expectedSubtype: 'generic-challenge',
      expectedStrategies: ['tier-escalation', 'proxy-rotation'],
      expectedRecoverable: true,
    },
    {
      name: 'WAF Block',
      html: FIXTURES.wafBlock,
      expectedType: 'waf',
      expectedSubtype: 'AWS WAF',
      expectedStrategies: ['tier-escalation', 'proxy-rotation'],
      expectedRecoverable: true,
    },
    {
      name: 'Login Wall',
      html: FIXTURES.loginWall,
      expectedType: 'login-wall',
      expectedSubtype: 'authentication-required',
      expectedStrategies: [],
      expectedRecoverable: false,
    },
  ];

  for (const {
    name,
    html,
    expectedType,
    expectedSubtype,
    expectedStrategies,
    expectedRecoverable,
  } of CHALLENGE_FAMILY) {
    it(`detects ${name} with correct type, subtype, and recovery strategies`, () => {
      const result = detectChallenge(html, 'balanced');
      assert.strictEqual(result.detected, true, `${name} must be detected`);
      assert.strictEqual(result.type, expectedType, `${name} type mismatch`);
      assert.strictEqual(result.subtype, expectedSubtype, `${name} subtype mismatch`);
      assert.deepStrictEqual(
        result.recoveryStrategies,
        expectedStrategies,
        `${name} strategies mismatch`,
      );
      if (expectedRecoverable !== undefined) {
        assert.strictEqual(result.recoverable, expectedRecoverable, `${name} recoverable mismatch`);
      }
    });
  }
});
