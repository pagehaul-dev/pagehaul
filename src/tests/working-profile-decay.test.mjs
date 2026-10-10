// SPDX-License-Identifier: MIT
// Family pin: workingProfile decays when it goes bad,
// and failures now record which profile they tried.
// why sibling-parametrized: one pin covers three decay behaviours (decay, reload-decay,
// tier gate) that each need a domain never already decayed — _recalcWorkingProfile opens
// with `if (!state.workingProfile) return`, so reusing a domain leaves every later
// assertion early-returning before the code under test. Separate it() blocks, separate domains.
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

process.env.NODE_ENV = 'test';

const { recordScrapeResult } = await import('../lib/strategy-advisor.mjs');
const { getDomainIntel, clearDomainIntel, saveDomainIntel, loadDomainIntel } =
  await import('../lib/domain-intel.mjs');

// why: drive the real success path — it forwards `profile` for all four tiers, which the
// earlier drafts' failure-only gate would have contradicted.
const WIN = { success: true, latencyMs: 100 };

describe('workingProfile decay', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('A1: 3 HTTP failures at the profile clear a once-working workingProfile', () => {
    // why: getStrategy prefers workingProfile unconditionally and it was never cleared, so one
    // profile that stopped working was selected forever. Assert on the store, not getStrategy
    // — getStrategy returns {startTierIdx, delayMs, profile, reasoning} and has no
    // workingProfile field, so that assertion would read a property that does not exist.
    const d = 'decay-http.example.com';
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(`https://${d}/`, { tier: 'light', profile: 'firefox128', ...WIN });
    }
    assert.equal(
      getDomainIntel(d).workingProfile,
      'firefox128',
      'premise: 3 wins at the profile set workingProfile',
    );
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(`https://${d}/`, {
        tier: 'light',
        profile: 'firefox128',
        success: false,
        latencyMs: 100,
      });
    }
    assert.equal(getDomainIntel(d).workingProfile, null);
  });

  it('A2: a workingProfile reloaded from disk can still decay', () => {
    // why: persisted outcomes carried no profile field, so a reloaded workingProfile could
    // never decay from history. The premise-check is load-bearing — without it a
    // loadDomainIntel that restored nothing would leave a cold domain and pass for the
    // wrong reason.
    const d = 'decay-reload.example.com';
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(`https://${d}/`, { tier: 'light', profile: 'firefox128', ...WIN });
    }
    const dir = mkdtempSync(join(tmpdir(), 'profile-decay-'));
    const path = join(dir, 'domain-intel.json');
    try {
      saveDomainIntel(path);
      clearDomainIntel();
      loadDomainIntel(path);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.equal(
      getDomainIntel(d).workingProfile,
      'firefox128',
      'premise: reload restored the learned profile',
    );
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(`https://${d}/`, {
        tier: 'light',
        profile: 'firefox128',
        success: false,
        latencyMs: 100,
      });
    }
    assert.equal(getDomainIntel(d).workingProfile, null);
  });

  it('A3: browser-tier failures must not clear an HTTP workingProfile', () => {
    // why: the browser tier never presented that TLS fingerprint, so a balanced/heavy failure
    // carrying the advisor's pick must not decay an HTTP profile. The filter lives inside
    // _recalcWorkingProfile, not at the caller — a caller-side gate would guard nothing
    // observable, since this function never reads tier for any other purpose.
    const d = 'decay-tiergate.example.com';
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(`https://${d}/`, { tier: 'light', profile: 'firefox128', ...WIN });
    }
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(`https://${d}/`, {
        tier: 'balanced',
        profile: 'firefox128',
        success: false,
        latencyMs: 100,
      });
    }
    assert.equal(getDomainIntel(d).workingProfile, 'firefox128');
  });

  it('B: recordFetchOutcome forwards the tried profile to the store', () => {
    // why: Pin A drives recordScrapeResult, which already forwarded profile; it never
    // executes recordFetchOutcome, so deleting the forwarder leaves Pin A green while the
    // failure path — the one that records a poisoned outcome during a real scrape — silently
    // stops learning. Scoped to the function's own body: matching "is profile present
    // anywhere in the file" is the window-scoping failure this repo already recorded for the
    // redaction scan.
    const src = readFileSync(new URL('../lib/strategy-advisor.mjs', import.meta.url), 'utf8');
    const start = src.indexOf('export function recordFetchOutcome');
    assert.ok(start !== -1, 'recordFetchOutcome not found — the scan target moved');
    const end = src.indexOf('\n}', start);
    const body = src.slice(start, end);
    assert.match(body, /profile:\s*meta\?\.profile/, 'failure path does not forward profile');
  });
});
