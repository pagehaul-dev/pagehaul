// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectWaf } from '../lib/waf.mjs';

describe('detectWaf', () => {
  it('returns no detection for empty input', () => {
    const result = detectWaf('');
    assert.equal(result.detected, false);
    assert.equal(result.vendor, null);
    assert.equal(result.confidence, 0);
    assert.equal(result.evidence.length, 0);
  });

  it('returns no detection for clean HTML', () => {
    const result = detectWaf('<html><body>Hello</body></html>');
    assert.equal(result.detected, false);
  });

  describe('Cloudflare', () => {
    it('detects via body content', () => {
      const result = detectWaf('Attention Required! Something went wrong.');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
      assert.ok(result.confidence > 0);
    });
  });

  describe('Akamai', () => {
    it('detects via body reference pattern', () => {
      const result = detectWaf('Reference #18.2f5d4560.1699999999');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Akamai');
    });
  });

  describe('AWS WAF', () => {
    it('detects via body pattern', () => {
      const result = detectWaf('Access blocked by aws_waf ruleset');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'AWS WAF');
    });
  });

  describe('Imperva/Incapsula', () => {
    it('detects via body resource', () => {
      const result = detectWaf('<script src="_Incapsula_Resource"></script>');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Imperva/Incapsula');
    });
  });

  describe('DataDome', () => {
    it('detects via body denial message', () => {
      const result = detectWaf('Access to this page has been denied by DataDome');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'DataDome');
    });
  });

  describe('PerimeterX', () => {
    it('detects via body verification prompt', () => {
      const result = detectWaf('Please verify you are a human to continue');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'PerimeterX');
    });
  });

  describe('F5 BIG-IP', () => {
    it('detects via body rejection message', () => {
      const result = detectWaf(
        'The requested URL was rejected. Please consult your administrator.',
      );
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'F5 BIG-IP');
    });
  });

  describe('Sucuri', () => {
    it('detects via body access denied', () => {
      const result = detectWaf('Access Denied by Sucuri WAF');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Sucuri');
    });
  });

  describe('Barracuda', () => {
    it('detects via body text', () => {
      const result = detectWaf('Barracuda Web Application Firewall: Access Denied');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Barracuda');
    });
  });

  describe('edge cases', () => {
    it('handles no arguments gracefully', () => {
      assert.doesNotThrow(() => detectWaf());
    });

    it('handles body as empty string', () => {
      assert.doesNotThrow(() => detectWaf(''));
    });
  });

  describe('Sucuri regex bounds', () => {
    const nearMiss = (n) => 'Access Denied '.repeat(n);

    it('detects real Sucuri access-denied fixture (true positive)', () => {
      const result = detectWaf('Access Denied by Sucuri WAF');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Sucuri');
    });

    it('detects sucuri followed by block (true positive, second branch)', () => {
      const result = detectWaf('sucuri blocked the request');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Sucuri');
    });

    it('requires Access Denied before sucuri; reversed order is negative', () => {
      const result = detectWaf('sucuri website firewall Access Denied');
      assert.equal(result.detected, false);
    });

    it('stays within a safe wall-clock cap at scaled near-miss lengths', () => {
      const capMs = 1000;
      // Warm up the regex engine before timing: the first measured run pays
      // lazy JIT cost, so an unwarmed sub-ms n=2500 run divides by noise on
      // the scaling ratio and flakes under CI jitter.
      detectWaf(nearMiss(2500));
      let previous = 0;
      let first;
      for (const n of [2500, 5000, 10000]) {
        const start = process.hrtime.bigint();
        detectWaf(nearMiss(n));
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        assert.ok(ms < capMs, `near-miss n=${n} took ${ms.toFixed(1)}ms, cap ${capMs}ms`);
        if (first === undefined) first = ms;
        previous = ms;
      }
      // Input grows 4x across the span (2500 -> 10000): linear is ~4x time,
      // quadratic is ~16x. An end-to-end ratio guard matches that math and
      // still catches a quadratic (or worse) backtracking regression, unlike
      // a per-doubling < 12 check that lets both 4x and 8x through.
      const ratio = previous / Math.max(first, 1);
      assert.ok(
        ratio < 12,
        `runtime grew ${ratio.toFixed(1)}x from n=2500 to n=10000 (quadratic ~16x)`,
      );
    });
  });
});
