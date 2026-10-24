// SPDX-License-Identifier: MIT
// Pin: every TLS_PROFILES entry maps to an impitProfile that exists in the installed impit enum.
// why: impit validates profile names at cold start — a key that maps to an absent enum variant
// throws before any scrape runs, and the error lands in a cold-start path (transport.mjs:126)
// that no higher-level test covers. This pin loops the whole TLS_PROFILE_KEYS family so a
// sibling drift (e.g., firefox120→firefox128 works, but firefox133→absent) is caught the
// same way. Mock-free: impit can't be stubbed on Node <24.17, so the test exercises the
// real impit import and enum validation directly.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TLS_PROFILES, TLS_PROFILE_KEYS } from '../lib/tls-fingerprint.mjs';

describe('pin: all TLS_PROFILE_KEYS map to installed impit enum variants', () => {
  let Impit;

  it('loads impit', async () => {
    const impit = await import('impit');
    Impit = impit.Impit;
    assert.ok(Impit, 'impit.Impit not found — version mismatch or broken install');
  });

  // Family loop: every profile key in the registry must map to a real impit variant
  // We test by attempting to create an Impit client with the profile string
  for (const k of TLS_PROFILE_KEYS) {
    const profile = TLS_PROFILES[k];
    it(`profile ${k} maps to impitProfile "${profile.impitProfile}" which is accepted by impit`, () => {
      assert.ok(profile.impitProfile, `profile ${k} has no impitProfile`);
      // Try to create an Impit client with this profile - this is what transport.mjs:126 does
      // If the profile string is not a valid Browser enum variant, impit throws immediately
      const client = new Impit({
        browser: profile.impitProfile,
        followRedirects: false,
        timeout: 5000,
      });
      assert.ok(client, `impit client creation failed for ${profile.impitProfile}`);
    });
  }

  // Pin the key-space size so a new profile added without impitProfile is caught
  it('TLS_PROFILE_KEYS has exactly 21 entries', () => {
    assert.equal(TLS_PROFILE_KEYS.length, 21);
  });
});
