import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseScrapeQuery,
  parseQuery,
  addCors,
  VERSION,
  checkRateLimit,
  acquire,
  release,
  RATE_MAX,
  MAX_CONCURRENT,
} from '../serve.mjs';

// ─── parseQuery ──────────────────────────────────────────────────────────────

describe('parseQuery', () => {
  it('parses basic query string', () => {
    const q = parseQuery('/scrape?url=https://x.com&tier=light');
    assert.equal(q.url, 'https://x.com');
    assert.equal(q.tier, 'light');
  });

  it('returns empty object for path without query', () => {
    assert.deepEqual(parseQuery('/health'), {});
  });

  it('handles empty query string', () => {
    assert.deepEqual(parseQuery('/scrape?'), {});
  });

  it('decodes percent-encoded values', () => {
    const q = parseQuery('/scrape?url=https%3A%2F%2Fx.com');
    assert.equal(q.url, 'https://x.com');
  });
});

// ─── parseScrapeQuery ────────────────────────────────────────────────────────

describe('parseScrapeQuery', () => {
  it('parses valid url, tier, format', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com', tier: 'light', format: 'json' });
    assert.equal(r.url, 'https://example.com');
    assert.equal(r.tier, 'light');
    assert.equal(r.format, 'json');
  });

  it('applies defaults when tier/format missing', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com' });
    assert.equal(r.tier, 'auto');
    assert.equal(r.format, 'markdown');
  });

  it('accepts all valid tiers', async () => {
    for (const tier of ['auto', 'ultralight', 'light', 'balanced', 'heavy']) {
      const r = await parseScrapeQuery({ url: 'https://example.com', tier });
      assert.equal(r.tier, tier);
    }
  });

  it('accepts all valid formats', async () => {
    for (const format of ['markdown', 'html', 'json']) {
      const r = await parseScrapeQuery({ url: 'https://example.com', format });
      assert.equal(r.format, format);
    }
  });

  it('throws on missing url', async () => {
    await assert.rejects(() => parseScrapeQuery({}), /url parameter required/);
  });

  it('throws on invalid url', async () => {
    await assert.rejects(() => parseScrapeQuery({ url: 'not-a-url' }), /valid URL/);
  });

  it('throws on non-http url', async () => {
    await assert.rejects(() => parseScrapeQuery({ url: 'file:///etc/passwd' }), /http/);
    await assert.rejects(() => parseScrapeQuery({ url: 'ftp://example.com' }), /http/);
  });

  it('parses SSRF urls (SSRF check lives in scrapeUrl, not here)', async () => {
    // SSRF validation moved to scrapeUrl() — the shared path for all entry points.
    // parseScrapeQuery only validates URL format and tier/format params.
    const result = await parseScrapeQuery({ url: 'http://127.0.0.1/admin' });
    assert.equal(result.url, 'http://127.0.0.1/admin');
    assert.equal(result.tier, 'auto');
    assert.equal(result.format, 'markdown');
  });

  it('throws on invalid tier', async () => {
    await assert.rejects(
      () => parseScrapeQuery({ url: 'https://example.com', tier: 'turbo' }),
      /invalid tier/,
    );
  });

  it('throws on invalid format', async () => {
    await assert.rejects(
      () => parseScrapeQuery({ url: 'https://example.com', format: 'xml' }),
      /invalid format/,
    );
  });

  it('lowercases tier and format', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com', tier: 'LIGHT', format: 'JSON' });
    assert.equal(r.tier, 'light');
    assert.equal(r.format, 'json');
  });

  it('extracts selector', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com', selector: 'article' });
    assert.equal(r.selector, 'article');
  });

  it('selector is undefined when absent', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com' });
    assert.equal(r.selector, undefined);
  });
});

// ─── addCors ─────────────────────────────────────────────────────────────────

describe('addCors', () => {
  function fakeRes() {
    const headers = {};
    return {
      headers,
      setHeader(k, v) {
        headers[k] = v;
      },
    };
  }

  it('sets CORS headers for localhost origin', () => {
    const res = fakeRes();
    addCors({ headers: { origin: 'http://localhost:3000' } }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], 'http://localhost:3000');
    assert.equal(res.headers['Access-Control-Allow-Methods'], 'GET, OPTIONS');
  });

  it('sets CORS headers for 127.0.0.1', () => {
    const res = fakeRes();
    addCors({ headers: { origin: 'http://127.0.0.1:8080' } }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:8080');
  });

  it('does not set CORS headers for external origin', () => {
    const res = fakeRes();
    addCors({ headers: { origin: 'https://evil.com' } }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  });

  it('does not set CORS headers when no origin', () => {
    const res = fakeRes();
    addCors({ headers: {} }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  });
});

// ─── Response shapes ─────────────────────────────────────────────────────────

describe('Server metadata', () => {
  it('VERSION is defined', () => {
    assert.ok(VERSION);
    assert.equal(typeof VERSION, 'string');
  });
});

// ─── Rate Limiting ───────────────────────────────────────────────────────────

describe('checkRateLimit', () => {
  it('allows requests within limit', () => {
    for (let i = 0; i < RATE_MAX; i++) {
      assert.ok(checkRateLimit('test-ip-1'));
    }
  });

  it('blocks requests exceeding limit', () => {
    // Drain the window for a fresh IP
    for (let i = 0; i < RATE_MAX + 1; i++) {
      checkRateLimit('test-ip-rl');
    }
    assert.ok(!checkRateLimit('test-ip-rl'));
  });

  it('isolates per IP', () => {
    // Drain one IP
    for (let i = 0; i < RATE_MAX + 1; i++) {
      checkRateLimit('test-ip-a');
    }
    // Other IP should still be allowed
    assert.ok(checkRateLimit('test-ip-b'));
  });
});

// ─── Semaphore ───────────────────────────────────────────────────────────────

describe('concurrency semaphore', () => {
  it('exports MAX_CONCURRENT', () => {
    assert.equal(MAX_CONCURRENT, 2);
  });

  it('acquire/release cycle completes', async () => {
    await acquire();
    release();
  });

  it('cleans up orphaned resolver on timeout — subsequent cycles work', async () => {
    // Fill semaphore to max
    await acquire();
    await acquire();

    // Third acquire will queue and timeout quickly
    await assert.rejects(() => acquire(1), /semaphore timeout/);

    // Release the two held slots
    release();
    release();

    // Semaphore should still work — no orphan blocking
    await acquire();
    release();
  });
});
