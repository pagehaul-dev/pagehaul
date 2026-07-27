// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectWaf } from '../lib/waf.mjs';

describe('detectWaf', () => {
  it('returns no detection for empty input', () => {
    const result = detectWaf({}, '');
    assert.equal(result.detected, false);
    assert.equal(result.vendor, null);
    assert.equal(result.confidence, 0);
    assert.equal(result.evidence.length, 0);
  });

  it('returns no detection for generic headers', () => {
    const result = detectWaf(
      { server: 'nginx', 'content-type': 'text/html' },
      '<html><body>Hello</body></html>',
    );
    assert.equal(result.detected, false);
  });

  describe('Cloudflare', () => {
    it('detects via body content', () => {
      const result = detectWaf({}, 'Attention Required! Something went wrong.');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
      assert.ok(result.confidence > 0);
    });
  });

  describe('Akamai', () => {
    it('detects via body reference pattern', () => {
      const result = detectWaf({}, 'Reference #18.2f5d4560.1699999999');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Akamai');
    });
  });

  describe('AWS WAF', () => {
    it('detects via body pattern', () => {
      const result = detectWaf({}, 'Access blocked by aws_waf ruleset');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'AWS WAF');
    });
  });

  describe('Imperva/Incapsula', () => {
    it('detects via body resource', () => {
      const result = detectWaf({}, '<script src="_Incapsula_Resource"></script>');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Imperva/Incapsula');
    });
  });

  describe('DataDome', () => {
    it('detects via body denial message', () => {
      const result = detectWaf({}, 'Access to this page has been denied by DataDome');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'DataDome');
    });
  });

  describe('PerimeterX', () => {
    it('detects via body verification prompt', () => {
      const result = detectWaf({}, 'Please verify you are a human to continue');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'PerimeterX');
    });
  });

  describe('F5 BIG-IP', () => {
    it('detects via body rejection message', () => {
      const result = detectWaf(
        {},
        'The requested URL was rejected. Please consult your administrator.',
      );
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'F5 BIG-IP');
    });
  });

  describe('Sucuri', () => {
    it('detects via body access denied', () => {
      const result = detectWaf({}, 'Access Denied by Sucuri WAF');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Sucuri');
    });
  });

  describe('Barracuda', () => {
    it('detects via body text', () => {
      const result = detectWaf({}, 'Barracuda Web Application Firewall: Access Denied');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Barracuda');
    });
  });

  describe('edge cases', () => {
    it('handles null/undefined headers gracefully', () => {
      assert.doesNotThrow(() => detectWaf(null, ''));
      assert.doesNotThrow(() => detectWaf(undefined, ''));
    });

    it('handles body as empty string', () => {
      assert.doesNotThrow(() => detectWaf({ server: 'cloudflare' }, ''));
    });
  });
});
