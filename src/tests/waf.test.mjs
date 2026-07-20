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
    it('detects via cf-ray header', () => {
      const result = detectWaf({ 'cf-ray': '8a1b2c3d4e5f-LAX' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
      assert.ok(result.confidence >= 0.9);
      assert.ok(result.evidence.some((e) => e.includes('cf-ray')));
    });

    it('detects via server header', () => {
      const result = detectWaf({ server: 'cloudflare' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
    });

    it('detects via body content', () => {
      const result = detectWaf({}, 'Attention Required! Something went wrong.');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
      assert.ok(result.confidence > 0);
    });

    it('detects combined header + body (higher confidence)', () => {
      const result = detectWaf(
        { 'cf-ray': '8a1b2c3d-LAX' },
        'Just a moment... Checking your browser',
      );
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
      assert.ok(result.confidence >= 0.95);
      assert.ok(result.evidence.length >= 2);
    });
  });

  describe('Akamai', () => {
    it('detects via x-akamai-transformed header', () => {
      const result = detectWaf({ 'x-akamai-transformed': '9 - 1324363' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Akamai');
      assert.ok(result.confidence >= 0.9);
    });

    it('detects via body reference pattern', () => {
      const result = detectWaf({}, 'Reference #18.2f5d4560.1699999999');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Akamai');
    });
  });

  describe('AWS WAF', () => {
    it('detects via x-amz-cf-id header', () => {
      const result = detectWaf({ 'x-amz-cf-id': 'abc123' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'AWS WAF');
    });

    it('detects via body pattern', () => {
      const result = detectWaf({}, 'Access blocked by aws_waf ruleset');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'AWS WAF');
    });
  });

  describe('Imperva/Incapsula', () => {
    it('detects via x-iinfo header', () => {
      const result = detectWaf({ 'x-iinfo': '1-12345-12345-1' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Imperva/Incapsula');
      assert.ok(result.confidence >= 0.9);
    });

    it('detects via incap-ses cookie', () => {
      const result = detectWaf({ 'incap-ses': '1234_' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Imperva/Incapsula');
    });

    it('detects via body resource', () => {
      const result = detectWaf({}, '<script src="_Incapsula_Resource"></script>');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Imperva/Incapsula');
    });
  });

  describe('DataDome', () => {
    it('detects via x-dd-code header', () => {
      const result = detectWaf({ 'x-dd-code': '403' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'DataDome');
    });

    it('detects via set-cookie datadome', () => {
      const result = detectWaf({ 'set-cookie': 'datadome=abc; path=/' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'DataDome');
    });

    it('detects via body denial message', () => {
      const result = detectWaf({}, 'Access to this page has been denied by DataDome');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'DataDome');
    });
  });

  describe('PerimeterX', () => {
    it('detects via px-cookie header', () => {
      const result = detectWaf({ 'px-cookie': 'abc123' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'PerimeterX');
    });

    it('detects via x-px header', () => {
      const result = detectWaf({ 'x-px': '1' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'PerimeterX');
    });

    it('detects via body verification prompt', () => {
      const result = detectWaf({}, 'Please verify you are a human to continue');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'PerimeterX');
    });
  });

  describe('F5 BIG-IP', () => {
    it('detects via tsdebug header', () => {
      const result = detectWaf({ tsdebug: 'true' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'F5 BIG-IP');
    });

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
    it('detects via x-sucuri-id header', () => {
      const result = detectWaf({ 'x-sucuri-id': '12345' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Sucuri');
    });

    it('detects via server header', () => {
      const result = detectWaf({ server: 'sucuri' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Sucuri');
    });
  });

  describe('Barracuda', () => {
    it('detects via x-barracuda header', () => {
      const result = detectWaf({ 'x-barracuda': 'true' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Barracuda');
    });

    it('detects via body text', () => {
      const result = detectWaf({}, 'Barracuda Web Application Firewall: Access Denied');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Barracuda');
    });
  });

  describe('multiple WAF signals', () => {
    it('returns highest confidence vendor when multiple match', () => {
      // Cloudflare header (0.95) + Imperva header (0.95) — first match wins at equal confidence
      const result = detectWaf(
        {
          'cf-ray': '8a1b2c3d-LAX',
          'x-iinfo': '1-12345-12345-1',
        },
        '',
      );
      assert.equal(result.detected, true);
      // Both have 0.95 confidence — whichever is evaluated first wins
      assert.ok(['Cloudflare', 'Imperva/Incapsula'].includes(result.vendor));
    });

    it('body-only match has lower confidence than header-only', () => {
      const headerResult = detectWaf({ 'cf-ray': 'abc' }, '');
      const bodyResult = detectWaf({}, 'Attention Required!');
      assert.ok(headerResult.confidence > bodyResult.confidence);
    });
  });

  describe('edge cases', () => {
    it('handles null/undefined headers gracefully', () => {
      assert.doesNotThrow(() => detectWaf(null, ''));
      assert.doesNotThrow(() => detectWaf(undefined, ''));
    });

    it('is case-insensitive on header keys', () => {
      const result = detectWaf({ 'CF-RAY': 'abc123' }, '');
      assert.equal(result.detected, true);
      assert.equal(result.vendor, 'Cloudflare');
    });

    it('handles body as empty string', () => {
      assert.doesNotThrow(() => detectWaf({ server: 'cloudflare' }, ''));
    });
  });
});
