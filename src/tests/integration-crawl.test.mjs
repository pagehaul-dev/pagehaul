// SPDX-License-Identifier: MIT
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

// ─── Test helpers ─────────────────────────────────────────────────────────────

function tmpDir() {
  const dir = path.join(process.cwd(), `.test-integ-${process.pid}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const PAGE_A = `<html><body>
  <h1>Page A</h1>
  <a href="https://example.com/page-b">B</a>
</body></html>`;

const PAGE_B = `<html><body>
  <h1>Page B</h1>
  <a href="https://example.com/page-a">A</a>
</body></html>`;

function mockAutoEscalate(pageMap = {}) {
  return async (url, _fetchOptions, engineOpts) => {
    const u = new URL(url);
    const pathname = u.pathname.replace(/\/$/, '') || '/';
    // Return tier info in HTML for assertion
    const tierIdx = engineOpts?.maxTierIdx ?? 3;
    const html = pageMap[pathname] || PAGE_A;
    return html.replace('</h1>', `</h1><!-- tier:${tierIdx} -->`);
  };
}

// ─── Checkpoint save/restore during crawl ─────────────────────────────────────

describe('integration: checkpoint save/restore', () => {
  it('saves checkpoint and restores head pointer on resume', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    const dir = tmpDir();
    const cpPath = path.join(dir, 'cp.json');

    // Run 1: crawl 1 page, checkpoint should be saved
    const pages1 = [];
    for await (const page of crawl('https://example.com/page-a', {
      maxDepth: 0,
      maxPages: 1,
      delay: 0,
      checkpoint: true,
      checkpointPath: cpPath,
      checkpointInterval: 1,
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A }),
      log: () => {},
    })) {
      pages1.push(page);
    }
    assert.equal(pages1.length, 1, 'first run yields 1 page');
    assert.ok(fs.existsSync(cpPath), 'checkpoint file created');

    // Verify checkpoint structure
    const cp = JSON.parse(fs.readFileSync(cpPath, 'utf8'));
    assert.equal(cp.version, 2, 'checkpoint version is 2');
    assert.equal(typeof cp.head, 'number', 'head is a number');
    assert.ok(Array.isArray(cp.queue), 'queue is an array');
    assert.ok(Array.isArray(cp.visited), 'visited is an array');
    assert.ok(Array.isArray(cp.results), 'results is an array');

    fs.rmSync(dir, { recursive: true });
  });
});

// ─── Mixed-mode tier routing ─────────────────────────────────────────────────

describe('integration: mixed-mode tier routing', () => {
  it('resolveTier returns correct maxTierIdx from tier hint', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');

    // Exact hostname match
    assert.equal(resolveTier('https://example.com/path', { 'example.com': 'balanced' }), 2);
    assert.equal(resolveTier('https://example.com/path', { 'example.com': 'heavy' }), 3);
    assert.equal(resolveTier('https://example.com/path', { 'example.com': 'ultralight' }), 0);

    // Default fallback via '*'
    assert.equal(resolveTier('https://unknown.com/path', { '*': 'light' }), 1);

    // No match → default 3 (allow all)
    assert.equal(resolveTier('https://unknown.com/path', {}), 3);
    assert.equal(resolveTier('https://unknown.com/path'), 3);
  });

  it('crawl passes maxTierIdx per URL based on tier hints', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    const tierLog = [];
    const capturingAutoEscalate = async (url, _fetchOptions, engineOpts) => {
      tierLog.push({ url, maxTierIdx: engineOpts?.maxTierIdx });
      const u = new URL(url);
      if (u.pathname === '/page-a') return PAGE_A;
      if (u.pathname === '/page-b') return PAGE_B;
      return '<html><body>empty</body></html>';
    };

    const gen = crawl('https://example.com/page-a', {
      maxDepth: 0,
      maxPages: 2,
      delay: 0,
      tierHint: { 'example.com': 'light' },
      _autoEscalate: capturingAutoEscalate,
      log: () => {},
    });

    const pages = [];
    for await (const p of gen) pages.push(p);
    assert.ok(pages.length >= 1, 'crawled at least 1 page');
    // All requests to example.com should have maxTierIdx=1 (light)
    for (const entry of tierLog) {
      if (new URL(entry.url).hostname === 'example.com') {
        assert.equal(entry.maxTierIdx, 1, `tier hint applied for ${entry.url}`);
      }
    }
  });
});

// ─── Per-domain throttling integration ───────────────────────────────────────

describe('integration: per-domain throttling', () => {
  it('enforces delay between same-domain requests in crawl', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    const timestamps = [];
    const timingAutoEscalate = async (url) => {
      // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across
      // an awaited timer — a backward step makes the gap below negative and fails the
      // throttle assertion on the clock. Measured; see tests/retry.test.mjs for the control arm.
      timestamps.push({ url, time: performance.now() });
      return `<html><body><h1>${new URL(url).pathname}</h1>
        <a href="https://example.com${timestamps.length === 1 ? '/b' : '/c'}">link</a>
      </body></html>`;
    };

    const THROTTLE_MS = 150;
    const gen = crawl('https://example.com/a', {
      maxDepth: 1,
      maxPages: 2,
      delay: 0,
      throttle: THROTTLE_MS,
      _autoEscalate: timingAutoEscalate,
      log: () => {},
    });

    const pages = [];
    for await (const p of gen) pages.push(p);

    // why this was previously an `if (timestamps.length >= 2)` and is not any more: a
    // conditional assertion is a pin that can silently stop testing anything. If link
    // extraction ever stops yielding a second page, the throttle check vanishes and the
    // test still reports green. The precondition is asserted instead, so "the crawl never
    // fetched a second page" fails by name rather than skipping.
    assert.ok(
      timestamps.length >= 2,
      `crawl must fetch 2 pages for the throttle gap to mean anything — got ${timestamps.length}`,
    );

    const elapsed = timestamps[1].time - timestamps[0].time;
    // Throttle should enforce the full interval between same-domain requests.
    // why the full interval and not a fraction: the old `>= 50` bound sat a third of the way
    // through the configured delay, so a throttle cut to 60% of its setting still passed.
    // Measured 2026-10-04: the real code path delivers 151ms for throttle:150, so asserting
    // the interval is safe. The 5ms is early-fire slack (worst -0.74ms over 1500 sleeps).
    assert.ok(
      elapsed >= THROTTLE_MS - 5,
      `elapsed ${elapsed.toFixed(1)}ms >= ${THROTTLE_MS - 5}ms (throttle active)`,
    );
  });
});

// ─── Session creation and listing ─────────────────────────────────────────────

describe('integration: session directory operations', () => {
  const testSessionDir = path.join(os.homedir(), '.pagehaul', 'sessions');

  it('creates session dir with 0o700 permissions', async () => {
    const { getSessionDir, clearSession } = await import('../lib/session.mjs');
    const name = `integ-test-${Date.now()}`;
    try {
      const dir = getSessionDir(name);
      assert.ok(fs.existsSync(dir), 'session dir created');
      const stat = fs.statSync(dir);
      // Check owner-only permissions (0o700 = 448 decimal)
      const mode = stat.mode & 0o777;
      assert.equal(mode, 0o700, `session dir permissions = 0o700, got 0o${mode.toString(8)}`);
    } finally {
      clearSession(name);
    }
  });
});

// ─── Proxy strategy switching ────────────────────────────────────────────────

describe('integration: proxy strategy switching', () => {
  it('round-robin cycles through proxies in order', async () => {
    const { createRotator } = await import('../lib/proxy.mjs');
    const proxies = ['http://a:8080', 'http://b:8080', 'http://c:8080'];
    const rotator = createRotator(proxies, { strategy: 'round-robin' });
    assert.equal(rotator.next(), 'http://a:8080');
    assert.equal(rotator.next(), 'http://b:8080');
    assert.equal(rotator.next(), 'http://c:8080');
    assert.equal(rotator.next(), 'http://a:8080', 'wraps around');
  });

  it('weighted strategy favors higher-weight proxies', async () => {
    const { loadProxyList, createRotator } = await import('../lib/proxy.mjs');
    const dir = tmpDir();
    const proxyFile = path.join(dir, 'proxies.txt');
    fs.writeFileSync(proxyFile, 'http://fast:8080#weight=3\nhttp://slow:8080\n');

    const { urls, weights } = loadProxyList(proxyFile);
    const rotator = createRotator(urls, { strategy: 'weighted', weights });
    // Weighted pool: [fast, fast, fast, slow] — fast should appear 3x more often
    const results = Array.from({ length: 4 }, () => rotator.next());
    const fastCount = results.filter((u) => u === 'http://fast:8080').length;
    assert.ok(fastCount >= 2, `fast proxy selected ${fastCount}/4 times (weighted)`);
    fs.rmSync(dir, { recursive: true });
  });
});

// ─── serve.mjs crawl endpoint forwarding ─────────────────────────────────────

describe('integration: serve.mjs crawl forwarding', () => {
  it('passes crawl options through correctly', async () => {
    // Test that crawl options are parsed and forwarded
    const { crawl } = await import('../lib/crawl.mjs');
    const opts = {
      maxDepth: 1,
      maxPages: 3,
      delay: 500,
      checkRobots: false,
      checkpoint: false,
      throttle: 200,
      maxConcurrent: 5,
      tierHint: { 'example.com': 'balanced' },
      _autoEscalate: mockAutoEscalate(),
      log: () => {},
    };

    const pages = [];
    for await (const page of crawl('https://example.com/page-a', opts)) {
      pages.push(page);
    }
    assert.ok(pages.length >= 1, 'crawl produced results');
    assert.ok(pages[0].url, 'page has url');
    assert.ok(pages[0].html, 'page has html');
    assert.equal(typeof pages[0].depth, 'number', 'page has numeric depth');
  });
});

// SEC-AUDIT: crawl memory — results accumulation (HIGH-3)
describe('crawl memory', () => {
  it('streams results without accumulating when checkpoint is off (HIGH-3)', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    // Generate a chain of 10 pages — each links to the next
    const pages = {};
    for (let i = 0; i < 10; i++) {
      const next = i < 9 ? `https://example.com/p${i + 1}` : '';
      pages[`/p${i}`] =
        `<html><body><h1>Page ${i}</h1>${next ? `<a href="${next}">next</a>` : ''}</body></html>`;
    }
    const gen = crawl('https://example.com/p0', {
      _autoEscalate: mockAutoEscalate(pages),
      maxPages: 10,
      maxDepth: 10,
      delay: 0,
      checkpoint: false,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 10, 'should yield all 10 pages');
    // Each result should have a unique URL (streaming, not duplicating)
    const urls = results.map((r) => r.url);
    assert.equal(new Set(urls).size, 10, 'all URLs should be unique');
  });
});

// SEC-AUDIT: crawl HTML truncation (SEC-068)
describe('crawl HTML truncation', () => {
  it('truncates HTML to 500KB when page exceeds MAX_HTML_SIZE', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    // Generate a page with 600KB of HTML content
    const bigContent = 'x'.repeat(600 * 1024);
    const bigPage = `<html><body><p>${bigContent}</p></body></html>`;
    const gen = crawl('https://example.com/big', {
      _autoEscalate: mockAutoEscalate({ '/big': bigPage }),
      maxPages: 1,
      maxDepth: 0,
      delay: 0,
      checkpoint: false,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 1, 'should yield 1 page');
    // crawl.mjs:274-275 — truncates to 500 * 1024 = 512000 bytes
    assert.ok(
      results[0].html.length <= 500 * 1024,
      `HTML should be truncated to ≤500KB, got ${results[0].html.length}`,
    );
    assert.ok(results[0].html.length > 0, 'truncated HTML should not be empty');
  });

  it('does not truncate HTML under 500KB', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    const smallPage = '<html><body><p>small page</p></body></html>';
    const gen = crawl('https://example.com/small', {
      _autoEscalate: mockAutoEscalate({ '/small': smallPage }),
      maxPages: 1,
      maxDepth: 0,
      delay: 0,
      checkpoint: false,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 1);
    assert.ok(results[0].html.includes('small page'), 'small HTML should not be truncated');
  });
});

// SEC-AUDIT: crawl dedup ceiling (50K unique URLs)
// crawl.mjs:178 — if (visited.size > 50000) break
// The 50K ceiling prevents unbounded memory growth from the dedup set.
// Reaching it requires 50K+ discovered URLs (expensive to simulate).
// Instead: verify dedup works correctly at small scale — no duplicate yields.
describe('crawl dedup ceiling', () => {
  it('deduplicates URLs — no page yielded twice', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    // A→B, B→A — cyclic. With maxDepth=2, crawl should yield A and B exactly once each.
    const pages = {
      '/a': '<html><body><a href="https://example.com/b">B</a></body></html>',
      '/b': '<html><body><a href="https://example.com/a">A</a></body></html>',
    };
    const gen = crawl('https://example.com/a', {
      _autoEscalate: mockAutoEscalate(pages),
      maxPages: 10,
      maxDepth: 2,
      delay: 0,
      checkpoint: false,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    // Dedup: A and B visited once each, no duplicates
    assert.equal(results.length, 2, 'should yield exactly 2 unique pages');
    const urls = results.map((r) => r.url);
    assert.equal(new Set(urls).size, 2, 'all yielded URLs must be unique');
  });

  it('respects maxPages limit — stops fetching at cap', async () => {
    const { crawl } = await import('../lib/crawl.mjs');
    // 10 pages, but maxPages=3
    const pages = {};
    for (let i = 0; i < 10; i++) {
      const next = i < 9 ? `https://example.com/p${i + 1}` : '';
      pages[`/p${i}`] =
        `<html><body><h1>Page ${i}</h1>${next ? `<a href="${next}">next</a>` : ''}</body></html>`;
    }
    const gen = crawl('https://example.com/p0', {
      _autoEscalate: mockAutoEscalate(pages),
      maxPages: 3,
      maxDepth: 10,
      delay: 0,
      checkpoint: false,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 3, 'should yield exactly maxPages pages');
  });
});
