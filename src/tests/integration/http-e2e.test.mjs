// SPDX-License-Identifier: MIT
// INT-006 to INT-008: HTTP full pipeline tests
// Server only accepts GET requests (POST returns 405).
// External URL tests gated behind PAGEHAUL_E2E=1 to avoid network flakiness in CI.
// Error/validation tests run without network — they hit the server but never SSRF-validate a real URL.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const E2E = process.env.PAGEHAUL_E2E === '1';
const PORT = 19878;
const BASE = `http://127.0.0.1:${PORT}`;

let server;

before(async () => {
  const srcDir = new URL('../../', import.meta.url).pathname;
  server = spawn('node', [`${srcDir}serve.mjs`], {
    cwd: srcDir,
    stdio: 'pipe',
    env: { ...process.env, PAGEHAUL_PORT: String(PORT), PAGEHAUL_HOST: '127.0.0.1' },
  });
  // Wait for server to be ready — same pattern as server-security.test.mjs
  await new Promise((resolve) => {
    let started = false;
    server.stderr.on('data', (chunk) => {
      if (!started && chunk.includes('listening')) {
        started = true;
        resolve();
      }
    });
    setTimeout(() => {
      if (!started) {
        started = true;
        resolve();
      }
    }, 3000);
  });
});

after(() => {
  server?.kill('SIGTERM');
});

// ─── INT-006: POST /scrape validation (non-E2E) ────────────────────────────
// Server rejects POST with 405; GET with missing/bad params returns 400.

describe('INT-006: scrape endpoint validation', () => {
  it('POST returns 405 (Method not allowed)', async () => {
    const res = await fetch(`${BASE}/scrape`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', format: 'markdown', tier: 'ultralight' }),
    });
    assert.equal(res.status, 405);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(body.error.includes('not allowed'));
  });

  it('GET with missing url returns 400', async () => {
    const res = await fetch(`${BASE}/scrape`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'url parameter required');
  });

  it('GET with invalid url format returns 400', async () => {
    const res = await fetch(`${BASE}/scrape?url=not-a-url`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
  });

  it('GET with invalid tier returns 400', async () => {
    const res = await fetch(`${BASE}/scrape?url=https://example.com&tier=nonexistent`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(body.error.includes('invalid tier'));
  });

  it('GET with invalid format returns 400', async () => {
    const res = await fetch(`${BASE}/scrape?url=https://example.com&format=yaml`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(body.error.includes('invalid format'));
  });

  it('GET with SSRF-blocked url returns 400', async () => {
    const res = await fetch(`${BASE}/scrape?url=http://127.0.0.1&tier=ultralight`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(body.error.includes('SSRF') || body.error.includes('blocked'));
  });
});

// ─── INT-007: crawl endpoint validation (non-E2E) ──────────────────────────

describe('INT-007: crawl endpoint validation', () => {
  it('POST returns 405', async () => {
    const res = await fetch(`${BASE}/crawl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', maxPages: 2 }),
    });
    assert.equal(res.status, 405);
  });

  it('GET with missing url returns 400', async () => {
    const res = await fetch(`${BASE}/crawl`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'url parameter required');
  });

  it('GET with SSRF-blocked url returns 400', async () => {
    const res = await fetch(`${BASE}/crawl?url=http://192.168.1.1&maxPages=2`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(body.error.includes('SSRF') || body.error.includes('blocked'));
  });
});

// ─── INT-008: extract endpoint validation (non-E2E) ────────────────────────

describe('INT-008: extract endpoint validation', () => {
  it('POST returns 405', async () => {
    const res = await fetch(`${BASE}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', extract: 'title=h1|text' }),
    });
    assert.equal(res.status, 405);
  });

  it('GET with missing url returns 400', async () => {
    const res = await fetch(`${BASE}/extract`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'url parameter required');
  });

  it('GET with missing extract spec returns 400', async () => {
    const res = await fetch(`${BASE}/extract?url=https://example.com`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'extract parameter required');
  });

  it('GET with SSRF-blocked url returns 400', async () => {
    const res = await fetch(`${BASE}/extract?url=http://10.0.0.1&extract=title=h1|text`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(body.error.includes('SSRF') || body.error.includes('blocked'));
  });
});

// ─── E2E: Full pipeline with real URLs ─────────────────────────────────────
// Gated behind PAGEHAUL_E2E=1 to avoid network flakiness in CI.
// Uses httpbin.org which passes SSRF validation (public IP).

const e2e = E2E ? describe : describe.skip;

e2e('E2E: HTTP full pipeline (real URLs)', () => {
  const HTTPBIN = 'http://httpbin.org/html';

  it('INT-006: GET /scrape with markdown format', async () => {
    const res = await fetch(
      `${BASE}/scrape?url=${encodeURIComponent(HTTPBIN)}&format=markdown&tier=ultralight`,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.format, 'markdown');
    assert.ok(typeof body.content === 'string', 'Content should be a string');
    assert.ok(body.content.length > 0, 'Content should not be empty');
  });

  it('INT-006: GET /scrape with JSON format', async () => {
    const res = await fetch(
      `${BASE}/scrape?url=${encodeURIComponent(HTTPBIN)}&format=json&tier=ultralight`,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.format, 'json');
    // JSON format wraps content in a structured object
    assert.ok(body.content, 'Content should be present');
  });

  it('INT-007: GET /crawl returns streaming NDJSON', async () => {
    const res = await fetch(
      `${BASE}/crawl?url=${encodeURIComponent(HTTPBIN)}&maxPages=2&delay=1000`,
    );
    assert.equal(res.status, 200);
    assert.ok(
      res.headers.get('content-type')?.includes('ndjson'),
      'Should return NDJSON content type',
    );
    const text = await res.text();
    const lines = text.trim().split('\n').filter(Boolean);
    assert.ok(lines.length >= 1, 'Should have at least one NDJSON line');
    // Each line should be valid JSON
    for (const line of lines) {
      assert.doesNotThrow(
        () => JSON.parse(line),
        `Line should be valid JSON: ${line.slice(0, 80)}`,
      );
    }
  });

  it('INT-008: GET /extract with spec', async () => {
    const res = await fetch(
      `${BASE}/extract?url=${encodeURIComponent(HTTPBIN)}&extract=title=h1|text`,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.ok(body.content, 'Should have content');
    assert.ok(body.content.fields, 'Content should have fields');
  });
});
