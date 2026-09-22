// SPDX-License-Identifier: MIT
// Pin-test for validateProfileCoherence — family-parametrized to catch sibling drift.
// Regression it prevents: header/fingerprint mismatch across ALL TLS_PROFILE_KEYS families.
// Pattern: loop sibling implementations (family-parametrized), not just one call-site.
// Mock-free: exercises real validation logic, no mock.module needed (Node 24.16).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TLS_PROFILES,
  TLS_PROFILE_KEYS,
  validateProfileCoherence,
  buildCoherentHeaders,
} from '../lib/tls-fingerprint.mjs';

describe('validateProfileCoherence — family-parametrized pin test', () => {
  // Each family gets a CASES array covering its profiles
  const CASES = [
    // Chrome family (chrome124 replaced chrome120 — impit natively supports it)
    { family: 'chrome', keys: ['chrome124', 'chrome131', 'chrome136', 'chrome142'] },
    // Firefox family
    { family: 'firefox', keys: ['firefox120', 'firefox128'] },
    // Safari family
    { family: 'safari', keys: ['safari17', 'safari18'] },
    // iOS family
    { family: 'ios', keys: ['ios17', 'ios18'] },
    // Edge family
    { family: 'edge', keys: ['edge120', 'edge124'] },
  ];

  for (const { family, keys } of CASES) {
    describe(`family: ${family}`, () => {
      for (const key of keys) {
        const profile = TLS_PROFILES[key];

        it(`accepts coherent headers built by buildCoherentHeaders for ${key}`, () => {
          const headers = buildCoherentHeaders(key);
          const result = validateProfileCoherence(key, headers);
          assert.equal(result.coherent, true, `mismatches: ${result.mismatches.join(', ')}`);
          assert.deepEqual(result.mismatches, []);
        });

        it(`rejects User-Agent family mismatch for ${key}`, () => {
          // Use wrong family UA
          const wrongFamily =
            family === 'chrome'
              ? 'Firefox'
              : family === 'firefox'
                ? 'Chrome'
                : family === 'safari'
                  ? 'Chrome'
                  : family === 'ios'
                    ? 'Chrome'
                    : 'Chrome';
          const headers = buildCoherentHeaders(key);
          headers['User-Agent'] = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${wrongFamily}/120.0`;
          const result = validateProfileCoherence(key, headers);
          assert.equal(result.coherent, false);
          assert.ok(
            result.mismatches.some((m) => m.includes('User-Agent family mismatch')),
            `expected UA family mismatch, got: ${result.mismatches.join(', ')}`,
          );
        });

        it(`rejects Sec-CH-UA brand mismatch for ${key} (Chrome/Edge only)`, () => {
          if (!profile.secChUa) {
            // Firefox/Safari/iOS don't have Sec-CH-UA
            return;
          }
          const headers = buildCoherentHeaders(key);
          const wrongBrand = family === 'edge' ? 'Google Chrome' : 'Microsoft Edge';
          headers['Sec-CH-UA'] = `"${wrongBrand}";v="120", "Chromium";v="120"`;
          const result = validateProfileCoherence(key, headers);
          assert.equal(result.coherent, false);
          assert.ok(
            result.mismatches.some((m) => m.includes('Sec-CH-UA brand mismatch')),
            `expected brand mismatch, got: ${result.mismatches.join(', ')}`,
          );
        });

        it(`rejects Sec-CH-UA version drift > 2 for ${key}`, () => {
          if (!profile.secChUa) return;
          const headers = buildCoherentHeaders(key);
          const expectedBrand = family === 'edge' ? 'Microsoft Edge' : 'Google Chrome';
          const driftedVersion = profile.version + 5; // drift > 2
          headers['Sec-CH-UA'] =
            `"${expectedBrand}";v="${driftedVersion}", "Chromium";v="${driftedVersion}"`;
          const result = validateProfileCoherence(key, headers);
          assert.equal(result.coherent, false);
          assert.ok(
            result.mismatches.some((m) => m.includes('Sec-CH-UA version drift')),
            `expected version drift, got: ${result.mismatches.join(', ')}`,
          );
        });

        it(`rejects Sec-CH-UA-Platform mismatch for ${key}`, () => {
          const headers = buildCoherentHeaders(key);
          const ua = headers['User-Agent'];
          // Flip platform
          const wrongPlatform = ua.includes('Windows')
            ? 'macOS'
            : ua.includes('Macintosh')
              ? 'Windows'
              : ua.includes('Linux')
                ? 'Windows'
                : 'Windows';
          headers['Sec-CH-UA-Platform'] = `"${wrongPlatform}"`;
          const result = validateProfileCoherence(key, headers);
          assert.equal(result.coherent, false);
          assert.ok(
            result.mismatches.some((m) => m.includes('Sec-CH-UA-Platform mismatch')),
            `expected platform mismatch, got: ${result.mismatches.join(', ')}`,
          );
        });

        it(`rejects Sec-CH-UA-Mobile mismatch for ${key}`, () => {
          const headers = buildCoherentHeaders(key);
          const ua = headers['User-Agent'];
          const uaMobile = ua.includes('Mobile') || ua.includes('Android') || ua.includes('iPhone');
          // Flip mobile flag
          headers['Sec-CH-UA-Mobile'] = uaMobile ? '?0' : '?1';
          const result = validateProfileCoherence(key, headers);
          assert.equal(result.coherent, false);
          assert.ok(
            result.mismatches.some((m) => m.includes('Sec-CH-UA-Mobile mismatch')),
            `expected mobile mismatch, got: ${result.mismatches.join(', ')}`,
          );
        });
      }
    });
  }

  // Cross-family coherence test: ensure no profile accidentally accepts another family's headers
  describe('cross-family rejection', () => {
    it('chrome profile rejects firefox headers', () => {
      const result = validateProfileCoherence('chrome131', buildCoherentHeaders('firefox128'));
      assert.equal(result.coherent, false);
      assert.ok(result.mismatches.some((m) => m.includes('User-Agent family mismatch')));
    });

    it('firefox profile rejects chrome headers', () => {
      const result = validateProfileCoherence('firefox128', buildCoherentHeaders('chrome131'));
      assert.equal(result.coherent, false);
      assert.ok(result.mismatches.some((m) => m.includes('User-Agent family mismatch')));
    });

    it('safari profile rejects chrome headers', () => {
      const result = validateProfileCoherence('safari18', buildCoherentHeaders('chrome131'));
      assert.equal(result.coherent, false);
      assert.ok(result.mismatches.some((m) => m.includes('User-Agent family mismatch')));
    });

    it('ios profile rejects edge headers', () => {
      const result = validateProfileCoherence('ios18', buildCoherentHeaders('edge124'));
      assert.equal(result.coherent, false);
      assert.ok(result.mismatches.some((m) => m.includes('User-Agent family mismatch')));
    });

    it('edge profile rejects firefox headers', () => {
      const result = validateProfileCoherence('edge124', buildCoherentHeaders('firefox128'));
      assert.equal(result.coherent, false);
      assert.ok(result.mismatches.some((m) => m.includes('User-Agent family mismatch')));
    });
  });

  // Edge case: empty headers should not crash
  describe('edge cases', () => {
    it('does not crash on empty headers', () => {
      const result = validateProfileCoherence('chrome131', {});
      // Empty headers = no mismatches detectable = coherent (best-effort)
      assert.equal(result.coherent, true);
    });

    it('does not crash on unknown profile key', () => {
      const result = validateProfileCoherence('nonexistent', {});
      assert.equal(result.coherent, true); // falls back to default
    });

    it('rejects CRLF in extra headers (header-injection pin)', () => {
      // why: CRLF in a header value is a request-smuggling vector on the wire
      // AND forges __STATUS__/__BODY__ records in the curl-cffi line protocol
      assert.throws(
        () => buildCoherentHeaders('chrome131', { 'X-Evil': 'a\r\nX-Injected: 1' }),
        (err) => err?.code === 'HEADER_INVALID',
      );
      assert.throws(
        () => buildCoherentHeaders('chrome131', { 'X\r\nInjected': '1' }),
        (err) => err?.code === 'HEADER_INVALID',
      );
    });

    it('validates all TLS_PROFILE_KEYS have coherent self-headers', () => {
      // Sanity: every registered profile must pass its own buildCoherentHeaders
      for (const key of TLS_PROFILE_KEYS) {
        const headers = buildCoherentHeaders(key);
        const result = validateProfileCoherence(key, headers);
        assert.equal(
          result.coherent,
          true,
          `profile ${key} failed self-coherence: ${result.mismatches.join(', ')}`,
        );
      }
    });
  });
});
