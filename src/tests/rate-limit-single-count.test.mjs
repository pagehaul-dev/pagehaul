// SPDX-License-Identifier: MIT
// F27 pin: rate limiter counts each request once (global guard only).
// why: every content handler had its OWN requireRateLimit guard PLUS the
// global guard at serve.mjs:73 — so each request burned TWO slots,
// halving the effective limit. Deleting the four handler guards makes
// the global guard the single chokepoint (F27, v4 campaign).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVE_MJS = join(__dirname, '..', 'serve.mjs');

let fixture;
const serveProcs = [];

function waitForLine(proc, pattern, timeoutMs = 30000) {
  // Windows CI: a cold Chromium-less serve.mjs can take longer than 10s to print its
  // "listening" line under load; 30s keeps the pin hermetic without dead seconds.
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      settle();
      reject(
        new Error(
          `timeout waiting for line after ${timeoutMs}ms — captured stdout:\n${stdout}\n--- captured stderr:\n${stderr}\n---`,
        ),
      );
    }, timeoutMs);
    function settle() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.stdout.removeListener('data', onStdout);
      proc.stderr.removeListener('data', onStderr);
    }
    function onStdout(chunk) {
      stdout += chunk.toString();
      if (pattern.test(stdout)) {
        settle();
        resolve();
      }
    }
    function onStderr(chunk) {
      stderr += chunk.toString();
      if (pattern.test(stderr)) {
        settle();
        resolve();
      }
    }
    // Chunks are accumulated so a line split across two reads still matches, and
    // listeners are detached on every exit path (resolve, reject, timeout) so the
    // child's pipes are released and the process can exit.
    proc.stdout.on('data', onStdout);
    proc.stderr.on('data', onStderr);
  });
}

// Task 15-FU (corrected). ONE serve.mjs child PER TEST.
//
// why: both limiters are module-level state INSIDE the child process —
// `_domainLastScrape` (serve-handlers.mjs:128) and the per-minute `_ipHits` map.
// Nothing in this test process can reach either one. An earlier fix (45d1af7) added
// `beforeEach(() => _resetDomainRate())` and it was inert: measured with
// /tmp/prove-reset.mjs, calling it between rounds still returned
// `429 Rate limit exceeded — 2 requests/minute` from round 2 onward, because the
// per-minute quota had already been spent by the previous round in that same child.
//
// Why not a sleep: `SCRAPE_DOMAIN_MIN_MS = 500` is a hardcoded const with no env
// override, and the second test's premise is that the FIRST test spent the quota —
// so the two were coupled by construction, and any stall under load reorders them.
//
// A fresh child per test removes that coupling by construction rather than racing
// it: neither test can be denied by the other's traffic, and test 2 spends its own
// quota instead of inheriting test 1's.
//
// This is defence in depth, NOT the fix for the observed failure — measured: with
// per-test children but both requests on one hostname, the failure still reproduces
// at 1/20 (see the r1/r2 comment below). The hostname split is what carries the fix.
async function startServer() {
  const port = 10000 + Math.floor(Math.random() * 50000);
  const proc = spawn(process.execPath, [SERVE_MJS], {
    env: {
      ...process.env,
      PAGEHAUL_RATE_MAX: '2',
      PAGEHAUL_HOST: '127.0.0.1',
      PAGEHAUL_PORT: String(port),
      PAGEHAUL_SSRF_BYPASS: '1',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serveProcs.push(proc);
  await waitForLine(proc, /listening/);
  return `http://127.0.0.1:${port}`;
}

before(async () => {
  // Local fixture: returns minimal HTML so /scrape has something to fetch
  fixture = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><p>fixture</p></body></html>');
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
});

after(async () => {
  for (const p of serveProcs) p?.kill();
  fixture?.close();
  // give processes time to exit
  await new Promise((r) => setTimeout(r, 200));
});

describe('rate limiter: single count per request (F27)', () => {
  // `handleScrape` enforces a SECOND, independent limiter before the per-minute one
  // ever sees the request: `SCRAPE_DOMAIN_MIN_MS = 500` (serve-handlers.mjs:129,
  // checked at :251). It keys on the TARGET domain, not the client, and returns its
  // own 429 — "Rate limit: 127.0.0.1 — wait 500ms between scrapes" — a different
  // message from the per-minute limiter's "Rate limit exceeded — 2 requests/minute".
  //
  // That second limiter is why the request count below is asserted against a child
  // that has never served anything: a shared child already holds a domain timestamp
  // for this fixture from a previous test, and r2 would be refused before the
  // per-minute counter ever saw it.

  it('/scrape: RATE_MAX=2 → 200, 200, then 429', async () => {
    const serveUrl = await startServer();
    // r1 and r2 MUST use different hostnames. `extractDomain` (url-utils.mjs:10)
    // keys on hostname only, so `127.0.0.1:P` and `localhost:P` are distinct domain
    // keys for `_domainLastScrape` while both resolving to the same fixture. Same
    // hostname twice means r2 races `SCRAPE_DOMAIN_MIN_MS = 500` whenever r1 returns
    // faster than that — which for a ~40-byte local body at ultralight tier it does,
    // so r2 came back as a DOMAIN 429 and the single-count contract looked broken
    // when it held. Measured flake rate before the split: see plan.md (Task 15-FU).
    const port = fixture.address().port;
    const url = (host) =>
      `${serveUrl}/scrape?url=${encodeURIComponent(`http://${host}:${port}/`)}&tier=ultralight&format=markdown`;

    const r1 = await fetch(url('127.0.0.1'));
    assert.equal(r1.status, 200, `first request should be 200, got ${r1.status}`);
    await r1.text(); // consume body

    const r2 = await fetch(url('localhost'));
    assert.equal(r2.status, 200, `second request should be 200, got ${r2.status}`);
    await r2.text();

    // Third request is refused by the PER-MINUTE guard, which runs at serve.mjs:86
    // before the domain check at serve-handlers.mjs:247 — so reusing r1's hostname
    // here cannot turn this into a domain-limiter 429.
    const r3 = await fetch(url('127.0.0.1'));
    assert.equal(r3.status, 429, `third request should be 429, got ${r3.status}`);
    const body3 = await r3.json();
    // Names the per-minute limiter specifically — a domain-limiter 429 would be a
    // false pass here, and that confusion is what misdiagnosed this file twice.
    assert.match(body3.error, /2 requests\/minute/, '429 body should name the effective limit');
  });

  it('/health also counts against the same limit — not exempt', async () => {
    // Spend the quota on this child's own server first, so the assertion below does
    // not depend on the previous test having run. `/health` returns before the
    // domain limiter is reachable, so it cannot be a 500ms race either way.
    const serveUrl = await startServer();
    for (let i = 0; i < 2; i++) await (await fetch(`${serveUrl}/health`)).text();

    const r1 = await fetch(`${serveUrl}/health`);
    assert.equal(r1.status, 429, `/health should be 429 after quota exhausted, got ${r1.status}`);
    const body = await r1.json();
    assert.match(
      body.error,
      /Rate limit exceeded/,
      `expected the per-minute limiter, got: ${body.error}`,
    );
  });
});
