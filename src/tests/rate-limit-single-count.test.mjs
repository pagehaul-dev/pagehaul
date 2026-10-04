// SPDX-License-Identifier: MIT
// F27 pin: rate limiter counts each request once (global guard only).
// why: every content handler had its OWN requireRateLimit guard PLUS the
// global guard at serve.mjs:73 — so each request burned TWO slots,
// halving the effective limit. Deleting the four handler guards makes
// the global guard the single chokepoint (F27, v4 campaign).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVE_MJS = join(__dirname, '..', 'serve.mjs');

let fixture;
let fixtureUrl;
let serveProc;
let servePort;
let serveUrl;

function waitForLine(proc, pattern, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for line')), timeoutMs);
    proc.stdout.on('data', function onData(chunk) {
      const text = chunk.toString();
      if (pattern.test(text)) {
        clearTimeout(timer);
        proc.stdout.removeListener('data', onData);
        resolve();
      }
    });
    proc.stderr.on('data', function onData(chunk) {
      const text = chunk.toString();
      if (pattern.test(text)) {
        clearTimeout(timer);
        proc.stderr.removeListener('data', onData);
        resolve();
      }
    });
  });
}

before(async () => {
  // Local fixture: returns minimal HTML so /scrape has something to fetch
  fixture = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><p>fixture</p></body></html>');
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;

  // Start serve.mjs with PAGEHAUL_RATE_MAX=2
  servePort = 10000 + Math.floor(Math.random() * 50000);
  serveProc = spawn(process.execPath, [SERVE_MJS], {
    env: {
      ...process.env,
      PAGEHAUL_RATE_MAX: '2',
      PAGEHAUL_HOST: '127.0.0.1',
      PAGEHAUL_PORT: String(servePort),
      PAGEHAUL_SSRF_BYPASS: '1',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serveUrl = `http://127.0.0.1:${servePort}`;
  await waitForLine(serveProc, /listening/);
});

after(async () => {
  serveProc?.kill();
  fixture?.close();
  // give process time to exit
  await new Promise((r) => setTimeout(r, 200));
});

describe('rate limiter: single count per request (F27)', () => {
  // Task 15-FU. `handleScrape` enforces a SECOND, independent limiter before the
  // per-minute one ever sees the request: `SCRAPE_DOMAIN_MIN_MS = 500`
  // (serve-handlers.mjs:129, checked at :248). It keys on the TARGET domain, not
  // the client, and returns its own 429 —
  //   "Rate limit: 127.0.0.1 — wait 500ms between scrapes"
  // — which is a different message from the per-minute limiter's
  //   "Rate limit exceeded — 2 requests/minute".
  //
  // Three back-to-back scrapes of the same fixture cross the 500ms boundary
  // whenever the first scrape returns fast (tiny local HTML body, ultralight
  // tier). The second request then gets a DOMAIN 429 while the per-minute
  // limiter has counted only one hit — so the assertion below failed on `r2`
  // with 429 even though the F27 single-count contract held perfectly.
  //
  // Measured before the fix: 3 failures in 30 isolated runs (~10%). The
  // per-minute limiter was correct in every instrumented run — the request
  // counter advanced exactly 0,1,2 and the third request was the one denied.
  //
  // why reset rather than sleep: `_resetDomainRate` is the module's own test
  // seam (serve-handlers.mjs:147). Sleeping SCRAPE_DOMAIN_MIN_MS per test would
  // make this file slower and would still race on a loaded box. Resetting
  // isolates the limiter UNDER TEST — the per-minute one, whose state lives in
  // the child process and is untouched by this.
  //
  // why the family, not one case: both tests in this file hit /scrape or /health
  // against the same domain. Resetting per-test is what keeps them independent
  // of each other's ordering, not a spot fix for the first `it`.
  beforeEach(async () => {
    // Dynamic import inside the hook: the module reads env at load, and importing
    // it at file scope would freeze that before the child sets its own.
    const { _resetDomainRate } = await import('../lib/serve-handlers.mjs');
    _resetDomainRate();
  });

  it('/scrape: RATE_MAX=2 → 200, 200, then 429', async () => {
    const url = `${serveUrl}/scrape?url=${encodeURIComponent(fixtureUrl + '/')}&tier=ultralight&format=markdown`;
    const r1 = await fetch(url);
    assert.equal(r1.status, 200, `first request should be 200, got ${r1.status}`);
    await r1.text(); // consume body

    const r2 = await fetch(url);
    assert.equal(r2.status, 200, `second request should be 200, got ${r2.status}`);
    await r2.text();

    const r3 = await fetch(url);
    assert.equal(r3.status, 429, `third request should be 429, got ${r3.status}`);
    const body3 = await r3.json();
    // Names the per-minute limiter specifically — see the 500ms domain-limiter note above.
    assert.match(body3.error, /2 requests\/minute/, '429 body should name the effective limit');
  });

  it('/health also counts against the same limit — not exempt', async () => {
    // Quota from the test above is gone: RATE_MAX=2 and both slots were spent, so
    // this request is refused by the PER-MINUTE limiter. `/health` returns before
    // the domain limiter is reachable, so this one cannot be a 500ms race.
    const r1 = await fetch(`${serveUrl}/health`);
    assert.equal(r1.status, 429, `/health should be 429 after quota exhausted, got ${r1.status}`);
    // Assert the message names the limiter under test. A bare status check would
    // pass just as happily on the 500ms domain 429, which is what made this file
    // misdiagnose itself for two campaigns.
    const body = await r1.json();
    assert.match(
      body.error,
      /Rate limit exceeded/,
      `expected the per-minute limiter, got: ${body.error}`,
    );
  });
});
