// SPDX-License-Identifier: MIT
// F7 pin: non-2xx HTTP statuses map to honest error codes + suggestions.
// why: every non-2xx used to collapse to FETCH_FAILED + "Check network
// connectivity" (F7, reuters 401 row, v4 campaign). Auth walls, rate-limits,
// and not-found must not tell the user to check their network.
// FL-07 pin: hostile statusText capped at 100 chars at all four error sites.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight, fetchUltraLight } = await import('../lib/fetch.mjs');

let server;
let baseUrl;

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const status = Number(url.searchParams.get('status') || '200');
    const statusText = url.searchParams.get('statusText') || '';
    // Second argument to writeHead is the status message (statusText)
    res.writeHead(status, statusText, { 'content-type': 'text/plain' });
    res.end(`status ${status}`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
});

// why family loop: v1's pin called fetchLight only — the ultralight sibling
// must also carry the correct codes and suggestions.
describe('family: non-2xx status → honest error code + suggestion (F7)', () => {
  const CASES = [
    {
      status: 401,
      code: 'FETCH_FAILED',
      msgRe: /HTTP 401: authentication required/,
      suggestion: 'the target requires login credentials — this is not a network problem',
    },
    {
      status: 403,
      code: 'WAF_BLOCKED',
      msgRe: /HTTP 403/,
      suggestion: undefined, // WAF_BLOCKED has its own default suggestion
    },
    {
      status: 404,
      code: 'NOT_FOUND',
      msgRe: /HTTP 404/,
      suggestion: undefined, // NOT_FOUND has its own default suggestion
    },
    {
      status: 429,
      code: 'FETCH_FAILED',
      msgRe: /HTTP 429: rate-limited by target/,
      suggestion: 'target rate-limited — retry later or reduce request rate',
    },
  ];

  for (const impl of [
    ['fetchLight', fetchLight],
    ['fetchUltraLight', fetchUltraLight],
  ]) {
    const [name, fn] = impl;

    for (const { status, code, msgRe, suggestion } of CASES) {
      it(`${name}: HTTP ${status} → ${code}`, async () => {
        await assert.rejects(
          () => fn(`${baseUrl}/?status=${status}`, { timeout: 5000, skipThrottle: true }),
          (err) => {
            assert.equal(err.name, 'PagehaulError', `got ${err.name}: ${err.message}`);
            assert.equal(err.code, code, `status ${status} should map to ${code}`);
            assert.match(err.message, msgRe, `message should mention HTTP ${status}`);
            if (suggestion) {
              assert.ok(
                err.suggestion?.includes(suggestion) || err.fullMessage?.includes(suggestion),
                `suggestion should contain "${suggestion}"`,
              );
            }
            return true;
          },
        );
      });
    }
  }
});

// FL-07: statusText capped at 100 chars at all four interpolation sites
// why: a hostile server can return an arbitrarily long statusText (up to 8KB
// in practice) that gets interpolated into error messages, bloating logs and
// potentially triggering DoS via memory pressure in log aggregation.
// fetchLight (native fetch) exposes statusText; fetchUltraLight (impit) does not
// provide it, so the cap is effectively a no-op there (undefined → empty string).
describe('FL-07: statusText capped at 100 chars (fetchLight)', () => {
  const longStatusText = 'x'.repeat(200); // 200 chars - should be capped to 100
  const STATUS_CODES_WITH_STATUSTEXT = [403, 404, 500, 502]; // 4 sites: 403, 404, 5xx, catch-all

  for (const status of STATUS_CODES_WITH_STATUSTEXT) {
    it(`fetchLight: HTTP ${status} with 200-char statusText → capped at 100`, async () => {
      await assert.rejects(
        () =>
          fetchLight(
            `${baseUrl}/?status=${status}&statusText=${encodeURIComponent(longStatusText)}`,
            {
              timeout: 5000,
              skipThrottle: true,
            },
          ),
        (err) => {
          assert.equal(err.name, 'PagehaulError');
          // The statusText in the error message should be capped at 100 chars
          const statusTextInError = err.message.match(/HTTP \d+: (.+)$/)?.[1] || '';
          assert.ok(
            statusTextInError.length <= 100,
            `statusText in error should be capped at 100 chars, got ${statusTextInError.length}`,
          );
          assert.ok(
            statusTextInError.startsWith('x'.repeat(100)),
            'statusText should start with 100 x characters',
          );
          return true;
        },
      );
    });
  }
});
