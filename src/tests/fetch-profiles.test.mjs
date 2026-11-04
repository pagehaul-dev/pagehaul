// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('IMPIT_PROFILES', () => {
  it('has 5 Chrome-only profiles for JA3 diversity', async () => {
    // Read the source file directly to verify the profiles
    const fs = await import('fs');
    const src = fs.readFileSync(new URL('../lib/fetch-agents.mjs', import.meta.url), 'utf8');
    const match = src.match(/IMPIT_PROFILES\s*=\s*(\[.*?\])/s);
    assert.ok(match, 'IMPIT_PROFILES should be defined in fetch.mjs');
    const profiles = JSON.parse(match[1].replace(/'/g, '"'));
    assert.equal(profiles.length, 5, 'should have exactly 5 profiles');
    for (const p of profiles) {
      assert.ok(p.startsWith('chrome'), `profile "${p}" should be a Chrome version`);
    }
  });

  it('does not include Firefox (TLS↔UA mismatch)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(new URL('../lib/fetch-agents.mjs', import.meta.url), 'utf8');
    // Extract IMPIT_PROFILES array specifically - should only contain chrome versions
    const match = src.match(/const IMPIT_PROFILES\s*=\s*(\[.*?\])/s);
    assert.ok(match, 'IMPIT_PROFILES should be defined in fetch.mjs');
    const profilesStr = match[1];
    // The IMPIT_PROFILES array should not contain any firefox entries
    assert.ok(
      !profilesStr.includes('firefox'),
      'IMPIT_PROFILES array must not include Firefox (detectable TLS↔UA mismatch)',
    );
  });
});
