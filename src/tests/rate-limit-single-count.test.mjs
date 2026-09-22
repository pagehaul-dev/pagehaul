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
    assert.match(body3.error, /2 requests\/minute/, '429 body should name the effective limit');
  });

  it('/health also counts against the same limit — not exempt', async () => {
    // Use remaining quota: 2 slots used above, RATE_MAX=2, so next request → 429
    const r1 = await fetch(`${serveUrl}/health`);
    assert.equal(r1.status, 429, `/health should be 429 after quota exhausted, got ${r1.status}`);
    await r1.text();
  });
});
