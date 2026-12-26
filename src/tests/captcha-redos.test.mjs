// SPDX-License-Identifier: MIT
// Guard: block-page/challenge detection regexes must stay linear on long
// single-line near-miss inputs instead of backtracking quadratically.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectCaptcha } from '../lib/captcha.mjs';

// Near-miss: many data-sitekey tokens and no cf-turnstile anywhere.
// The dropped third alternation (data-sitekey.*cf-turnstile) backtracked
// quadratically here; every match still requires cf-turnstile, which the
// first alternation covers, so this is a true negative that must finish fast.
const nearMiss = (n) => 'data-sitekey '.repeat(n);

describe('detectCaptcha regex bounds', () => {
  it('does not detect Turnstile without a Turnstile token', () => {
    const result = detectCaptcha(nearMiss(2000));
    assert.equal(result.detected, false);
    assert.equal(result.type, null);
  });

  it('still detects real Turnstile markers (true positives)', () => {
    assert.equal(detectCaptcha('<div class="cf-turnstile"></div>').type, 'Cloudflare Turnstile');
    assert.equal(
      detectCaptcha('<form action="/cdn-cgi/challenges.cloudflare.com/turnstile">').type,
      'Cloudflare Turnstile',
    );
    assert.equal(
      detectCaptcha('<div data-sitekey="x" cf-turnstile></div>').type,
      'Cloudflare Turnstile',
    );
  });

  it('stays within a safe wall-clock cap at scaled near-miss lengths', () => {
    const capMs = 200;
    let previous = 0;
    for (const n of [2500, 5000, 10000]) {
      const start = process.hrtime.bigint();
      detectCaptcha(nearMiss(n));
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(ms < capMs, `near-miss n=${n} took ${ms.toFixed(1)}ms, cap ${capMs}ms`);
      if (previous) {
        const ratio = ms / previous;
        assert.ok(
          ratio < 12,
          `runtime grew ${ratio.toFixed(1)}x per input doubling (quadratic ~16x)`,
        );
      }
      previous = ms;
    }
  });
});
