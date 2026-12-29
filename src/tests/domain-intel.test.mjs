// SPDX-License-Identifier: MIT
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';

const {
  getDomainIntel,
  recordOutcome,
  clearDomainIntel,
  domainIntelSize,
  saveDomainIntel,
  loadDomainIntel,
} = await import('../lib/domain-intel.mjs');

describe('domain-intel', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('creates domain state on first record', () => {
    recordOutcome(
      'example.com',
      { type: 'unknown' },
      { tier: 'ultralight', success: true, latencyMs: 100 },
    );
    assert.equal(domainIntelSize(), 1);
    const state = getDomainIntel('example.com');
    assert.ok(state);
    assert.equal(state.domain, 'example.com');
    assert.equal(state.outcomes.length, 1);
  });

  it('builds working tier after 3 consecutive wins', () => {
    const domain = 'spa-test.com';
    for (let i = 0; i < 3; i++) {
      recordOutcome(
        domain,
        { type: 'unknown' },
        { tier: 'balanced', success: true, latencyMs: 500 },
      );
    }
    assert.equal(getDomainIntel(domain).workingTier, 'balanced');
  });

  it('resets backoff on success', () => {
    const domain = 'recover.com';
    recordOutcome(domain, { type: 'timeout' }, { tier: 'light', success: false, latencyMs: 5000 });
    recordOutcome(domain, { type: 'timeout' }, { tier: 'light', success: false, latencyMs: 5000 });
    assert.equal(getDomainIntel(domain).backoffExponent, 2);
    recordOutcome(domain, { type: 'unknown' }, { tier: 'light', success: true, latencyMs: 200 });
    assert.equal(getDomainIntel(domain).backoffExponent, 0);
  });

  it('does not penalize when penalize=false', () => {
    const domain = 'memory-pressured.com';
    recordOutcome(
      domain,
      { type: 'memory-pressure-skip' },
      { tier: 'balanced', success: false, latencyMs: 0, penalize: false },
    );
    assert.equal(getDomainIntel(domain).backoffExponent, 0);
  });

  it('round-trips through save/load', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'domain-intel-test.json');
    try {
      // why: workingTier requires 3 consecutive wins — 2 records would save
      // the entry (outcomes.length > 1) but restore workingTier as null.
      for (let i = 0; i < 3; i++) {
        recordOutcome(
          'persist.com',
          { type: 'unknown' },
          { tier: 'balanced', success: true, latencyMs: 300 },
        );
      }
      saveDomainIntel(tmpPath);
      clearDomainIntel();
      assert.equal(domainIntelSize(), 0);
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize(), 1);
      const state = getDomainIntel('persist.com');
      assert.equal(state.workingTier, 'balanced');
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('evicts oldest domains past MAX_DOMAINS via LRU', () => {
    // why: _touchLru must run on every record — without it _lru stays empty
    // and _evictIfNeeded spins forever once the store exceeds 5,000 entries.
    const N = 5001;
    for (let i = 0; i < N; i++) {
      recordOutcome(
        `d${i}.example.com`,
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
    }
    assert.ok(domainIntelSize() <= 5000);
    assert.equal(getDomainIntel('d0.example.com'), undefined);
    assert.ok(getDomainIntel(`d${N - 1}.example.com`));
  });

  it('stores httpStatus from either signal shape', () => {
    // why: failure-classifier.mjs emits `{ type, status }` while this store's
    // contract documents `{ type, httpStatus }` — both must land in the
    // outcome's httpStatus field or Task 3 loses the status code.
    recordOutcome(
      'shape-a.com',
      { type: 'rate-limit', status: 429 },
      { tier: 'light', success: false, latencyMs: 100 },
    );
    assert.equal(getDomainIntel('shape-a.com').outcomes[0].httpStatus, 429);
    recordOutcome(
      'shape-b.com',
      { type: 'server-error', httpStatus: 503 },
      { tier: 'light', success: false, latencyMs: 100 },
    );
    assert.equal(getDomainIntel('shape-b.com').outcomes[0].httpStatus, 503);
  });

  it('caps outcomes at the ring buffer size', () => {
    // why: unbounded outcomes per domain would grow memory without limit;
    // the store keeps only the 10 most recent.
    for (let i = 0; i < 15; i++) {
      recordOutcome(
        'ring.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
    }
    assert.equal(getDomainIntel('ring.com').outcomes.length, 10);
  });

  it('skips cold entries on save', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'domain-intel-cold.json');
    try {
      recordOutcome(
        'cold.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 100 },
      );
      saveDomainIntel(tmpPath);
      clearDomainIntel();
      loadDomainIntel(tmpPath);
      assert.ok(domainIntelSize() <= 1);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('does not grow the store for an unknown tenantId on read', () => {
    recordOutcome(
      'example.com',
      { type: 'unknown' },
      { tier: 'light', success: true, latencyMs: 10 },
    );
    assert.equal(domainIntelSize('default'), 1);
    assert.equal(getDomainIntel('anything', 'never-seen-tenant'), undefined);
    assert.equal(domainIntelSize('never-seen-tenant'), 0);
  });

  it('loadDomainIntel restores all tenants, not just the default tenant', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-multi.json');
    try {
      // two outcomes so the entry clears the save threshold (outcomes.length > 1)
      for (let i = 0; i < 2; i++) {
        recordOutcome(
          'tenant-a.com',
          { type: 'unknown' },
          { tier: 'light', success: true, latencyMs: 10 },
          'tenant-a',
        );
        recordOutcome(
          'default.com',
          { type: 'unknown' },
          { tier: 'light', success: true, latencyMs: 10 },
          'default',
        );
      }
      saveDomainIntel(tmpPath);
      clearDomainIntel('default'); // only the default tenant cleared in memory
      assert.equal(domainIntelSize('default'), 0);
      assert.equal(domainIntelSize('tenant-a'), 1);
      loadDomainIntel(tmpPath); // clears ALL tenants, then restores every tenant from disk
      assert.equal(domainIntelSize('default'), 1);
      assert.equal(domainIntelSize('tenant-a'), 1);
      assert.ok(getDomainIntel('default.com', 'default'));
      assert.ok(getDomainIntel('tenant-a.com', 'tenant-a'));
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('loadDomainIntel deduplicates repeated LRU entries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-dedup.json');
    try {
      const now = Date.now();
      const entry = {
        domain: 'dup.com',
        tierWins: {},
        profileWins: {},
        outcomes: [],
        latencyEma: null,
        workingTier: null,
        backoffExponent: 0,
        lastSeen: now,
      };
      writeFileSync(
        tmpPath,
        JSON.stringify({ v: 1, tenants: { default: { domains: [entry, entry] } } }),
      );
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize(), 1, 'a duplicated domain must collapse to one entry');
      assert.ok(getDomainIntel('dup.com'));
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('does not persist reserved (__proto__ / constructor / prototype) domain keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-reserved.json');
    try {
      recordOutcome(
        '__proto__',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      recordOutcome(
        'constructor',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      // real.com needs >1 outcome to clear the save threshold
      recordOutcome(
        'real.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      recordOutcome(
        'real.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      assert.equal(domainIntelSize(), 3);
      saveDomainIntel(tmpPath);
      clearDomainIntel();
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize(), 1, 'reserved keys must not be restored');
      assert.ok(getDomainIntel('real.com'));
      assert.equal(getDomainIntel('__proto__'), undefined);
      assert.equal(getDomainIntel('constructor'), undefined);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('rejects a symlinked domain-intel file on load (TOCTOU guard)', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const realPath = join(dir, 'di-real.json');
    const linkPath = join(dir, 'di-link.json');
    try {
      recordOutcome(
        'real.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      recordOutcome(
        'real.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      saveDomainIntel(realPath);
      try {
        symlinkSync(realPath, linkPath);
      } catch (err) {
        if (process.platform === 'win32' && err.code === 'EPERM') {
          t.skip('symlink creation not permitted on this system');
          return;
        }
        throw err;
      }
      clearDomainIntel();
      loadDomainIntel(linkPath); // symlink — fail closed, nothing loaded
      assert.equal(domainIntelSize(), 0, 'a symlinked domain-intel file must not be loaded');
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('rejects an oversized domain-intel file on load', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-oversize.json');
    try {
      const pad = 'x'.repeat(11 * 1024 * 1024); // exceed MAX_FILE_SIZE (10MB)
      writeFileSync(
        tmpPath,
        JSON.stringify({
          v: 1,
          tenants: {
            default: {
              domains: [
                {
                  domain: 'big.com',
                  note: pad,
                  outcomes: [],
                  tierWins: {},
                  profileWins: {},
                  latencyEma: null,
                  workingTier: null,
                  backoffExponent: 0,
                  lastSeen: Date.now(),
                },
              ],
            },
          },
        }),
      );
      const before = domainIntelSize();
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize(), before, 'an oversized domain-intel file must not be loaded');
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('ignores NaN / Infinity / negative latencyMs in recordOutcome', () => {
    const d = 'latency.com';
    recordOutcome(d, { type: 'unknown' }, { tier: 'light', success: true, latencyMs: NaN });
    recordOutcome(d, { type: 'unknown' }, { tier: 'light', success: true, latencyMs: Infinity });
    recordOutcome(d, { type: 'unknown' }, { tier: 'light', success: true, latencyMs: -1 });
    assert.equal(
      getDomainIntel(d).latencyEma,
      null,
      'bad latency samples must not seed latencyEma',
    );
    recordOutcome(d, { type: 'unknown' }, { tier: 'light', success: true, latencyMs: 100 });
    assert.equal(getDomainIntel(d).latencyEma, 100, 'first valid sample seeds latencyEma');
  });

  it('non-default tenant replaced on reload', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-tenant.json');
    try {
      // two records clear the save threshold (outcomes.length > 1)
      for (let i = 0; i < 2; i++) {
        recordOutcome(
          'tenant-a.com',
          { type: 'unknown' },
          { tier: 'light', success: true, latencyMs: 10 },
          'tenant-a',
        );
      }
      saveDomainIntel(tmpPath);
      clearDomainIntel('default'); // default cleared in memory, tenant-a still there
      assert.equal(domainIntelSize('tenant-a'), 1);
      loadDomainIntel(tmpPath); // reload: _store cleared, all tenants restored from disk
      assert.ok(getDomainIntel('tenant-a.com', 'tenant-a'), 'tenant-a restored from disk');
      // tenants not on disk are gone after reload
      assert.equal(domainIntelSize('default'), 0, 'default tenant empty after reload');
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('reserved tenantId is skipped on save', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-reserved-tenant.json');
    try {
      recordOutcome(
        '__proto__.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
        '__proto__',
      );
      saveDomainIntel(tmpPath);
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize('__proto__'), 0, 'reserved tenantId must not be restored');
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('loadDomainIntel rejects primitive and array tierWins', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-tierwins.json');
    try {
      writeFileSync(
        tmpPath,
        JSON.stringify({
          v: 1,
          tenants: {
            default: {
              domains: [
                {
                  domain: 'ok.com',
                  tierWins: 'not-an-object',
                  profileWins: [1, 2],
                  outcomes: [],
                  latencyEma: null,
                  workingTier: null,
                  backoffExponent: 0,
                  lastSeen: Date.now(),
                },
              ],
            },
          },
        }),
      );
      const before = domainIntelSize();
      loadDomainIntel(tmpPath);
      assert.equal(
        domainIntelSize(),
        before + 1,
        'domain restored despite bad tierWins/profileWins',
      );
      const state = getDomainIntel('ok.com');
      assert.ok(state);
      assert.equal(state.tierWins.size, 0);
      assert.equal(state.profileWins.size, 0);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('corrupt JSON preserves in-memory state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'di-test-'));
    const tmpPath = join(dir, 'di-corrupt.json');
    try {
      recordOutcome(
        'keepme.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      recordOutcome(
        'keepme.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
      writeFileSync(tmpPath, '{ not valid json ');
      const before = domainIntelSize();
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize(), before, 'corrupt JSON must not alter in-memory state');
      assert.ok(getDomainIntel('keepme.com'));
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });
});
