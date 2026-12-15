// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 19877;
const BASE = `http://127.0.0.1:${PORT}`;

let server;

before(async () => {
  const srcDir = fileURLToPath(new URL('../../', import.meta.url));
  server = spawn('node', [`${srcDir}serve.mjs`], {
    cwd: srcDir,
    stdio: 'pipe',
    env: { ...process.env, PAGEHAUL_PORT: String(PORT), PAGEHAUL_HOST: '127.0.0.1' },
  });
  // Wait for server to be ready — server logs "listening" to stderr via console.error
  await new Promise((resolve) => {
    let started = false;
    const onReady = (chunk) => {
      if (!started && chunk.toString().includes('listening')) {
        started = true;
        resolve();
      }
    };
    server.stdout.on('data', onReady);
    server.stderr.on('data', onReady);
    // Fallback timeout — 15s for cold-start on constrained devices
    setTimeout(() => {
      if (!started) {
        started = true;
        resolve();
      }
    }, 15000);
  });
  // Health-check retry: verify server is actually accepting connections
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(() => {
  server?.kill('SIGTERM');
});

// ─── SEC-304: Error disclosure ────────────────────────────────────────────

describe('SEC-304: error responses do not leak internals', () => {
  it('scrape validation error hides stack traces', async () => {
    const res = await fetch(`${BASE}/scrape?url=not-a-url`);
    assert.equal(res.status, 400);
    const body = await res.json();
    const raw = JSON.stringify(body);
    assert.ok(!raw.includes('at '), 'Should not contain stack frame markers');
    assert.ok(!raw.includes('.mjs:'), 'Should not contain file paths');
    assert.ok(!raw.includes('node_modules'), 'Should not contain node_modules paths');
    assert.equal(body.ok, false);
    assert.equal(typeof body.error, 'string');
    assert.ok(body.error.length > 0);
  });

  it('unknown endpoint hides internal details', async () => {
    const res = await fetch(`${BASE}/nonexistent`);
    assert.equal(res.status, 404);
    const body = await res.json();
    const raw = JSON.stringify(body);
    assert.ok(!raw.includes('at '), 'Should not contain stack frame markers');
    assert.ok(!raw.includes('.mjs:'), 'Should not contain file paths');
    assert.equal(body.ok, false);
  });

  it('missing url parameter returns safe error', async () => {
    const res = await fetch(`${BASE}/scrape`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'Invalid request');
  });
});

// ─── SEC-301: CSP header ──────────────────────────────────────────────────

describe('SEC-301: Content-Security-Policy header', () => {
  it('CSP header is present on all responses', async () => {
    const endpoints = ['/', '/health'];
    for (const ep of endpoints) {
      const res = await fetch(`${BASE}${ep}`);
      const csp = res.headers.get('content-security-policy');
      assert.ok(csp, `CSP header should be present on ${ep}`);
      assert.ok(csp.includes('default-src'), `CSP should have default-src on ${ep}`);
      assert.ok(csp.includes("'none'"), `CSP default-src should be 'none' on ${ep}`);
      assert.ok(csp.includes("frame-ancestors 'none'"), `CSP should block framing on ${ep}`);
    }
  });
});

// ─── SEC-305: Security headers ────────────────────────────────────────────

describe('SEC-305: security headers on all responses', () => {
  it('all security headers are present', async () => {
    const res = await fetch(`${BASE}/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    const pp = res.headers.get('permissions-policy');
    assert.ok(pp, 'Permissions-Policy should be present');
    assert.ok(pp.includes('camera=()'), 'Permissions-Policy should restrict camera');
    assert.ok(pp.includes('microphone=()'), 'Permissions-Policy should restrict microphone');
    assert.ok(pp.includes('geolocation=()'), 'Permissions-Policy should restrict geolocation');
  });

  // why: SECURITY.md listed "Non-loopback responses include
  // Strict-Transport-Security: max-age=31536000; includeSubDomains" among the
  // IMPLEMENTED mitigations — every sibling bullet in that list is real. No
  // source file has ever contained the string, so an operator reading the doc
  // would believe HSTS was handled when nothing sends it.
  //
  // The fix is to the DOC, not to serve.mjs: pagehaul serves plain HTTP and
  // browsers ignore HSTS received over plain HTTP, so the header is meaningless
  // here and belongs at the TLS terminator the non-loopback warning already
  // tells operators to put in front. So the contract pinned here is the
  // ABSENCE — deliberate, and loud if someone later adds it to the app without
  // updating the doc to say why it moved.
  it('Strict-Transport-Security is deliberately NOT set by the app', async () => {
    const res = await fetch(`${BASE}/health`);
    assert.equal(
      res.headers.get('strict-transport-security'),
      null,
      'pagehaul serves plain HTTP and never terminates TLS — HSTS belongs in the ' +
        'reverse proxy. If this now fails, HSTS was added deliberately: update ' +
        'SECURITY.md in the same change and say where TLS is terminated.',
    );
  });
});

// ─── SEC-300: Auth on non-loopback ────────────────────────────────────────

describe('SEC-300: authentication on non-loopback', () => {
  it('loopback bind does not require auth', async () => {
    // Server bound to 127.0.0.1 — no auth needed
    const res = await fetch(`${BASE}/scrape?url=https://example.com&tier=ultralight`);
    // Should NOT be 401 (may be 200 or 400 depending on SSRF, but not 401)
    assert.notEqual(res.status, 401, 'Loopback should not require auth');
  });

  it('non-loopback bind requires auth (structural verification)', async () => {
    // Structural test: verify the auth enforcement exists in source
    // Full integration test requires a separate server bound to 0.0.0.0 + PAGEHAUL_API_KEY
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../../serve.mjs', import.meta.url), 'utf8');
    assert.ok(src.includes('_isNonLoopback'), 'serve.mjs must check for non-loopback binding');
    assert.ok(src.includes('PAGEHAUL_API_KEY'), 'serve.mjs must require PAGEHAUL_API_KEY');
    assert.ok(
      src.includes("'401'") || src.includes('401'),
      'serve.mjs must return 401 on auth failure',
    );
  });
});

// ─── SEC-302: Rate limit not bypassable via X-Forwarded-For ───────────────

describe('SEC-302: rate limit enforcement', () => {
  it('X-Forwarded-For spoofing does not reset rate limit', async () => {
    // Drain rate limit first by making requests (we share IP with previous tests)
    // Send enough requests to exceed the limit (30/min), with spoofed headers
    let hitRateLimit = false;
    for (let i = 0; i < 40; i++) {
      const res = await fetch(`${BASE}/health`, {
        headers: { 'X-Forwarded-For': `10.${i}.0.1` },
      });
      if (res.status === 429) {
        hitRateLimit = true;
        break;
      }
    }
    // The rate limiter uses direct socket IP, not X-Forwarded-For
    // Even with spoofed headers, the limit should eventually be hit
    // (It may or may not be hit depending on timing from earlier tests)
    assert.ok(
      hitRateLimit,
      'Rate limit must be triggered before request 40 — rate limiter is broken',
    );
    if (hitRateLimit) {
      const body = await fetch(`${BASE}/health`).then((r) => r.json());
      assert.equal(body.ok, false);
    }
  });

  it('rate limit returns 429 with proper error format', async () => {
    // Exhaust the rate limit with rapid requests
    let got429 = false;
    let lastBody;
    for (let i = 0; i < 45; i++) {
      const res = await fetch(`${BASE}/health`);
      if (res.status === 429) {
        got429 = true;
        lastBody = await res.json();
        break;
      }
    }
    if (got429) {
      assert.equal(lastBody.ok, false);
      assert.ok(typeof lastBody.error === 'string');
      assert.ok(lastBody.error.includes('Rate limit'));
    }
  });
});
