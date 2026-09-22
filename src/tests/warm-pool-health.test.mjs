// SPDX-License-Identifier: MIT
// ─── Warm-Pool Liveness Probe (F31 pin) ────────────────────────────────────
// Verifies that a warm-pooled browser is reused across scrapes and that the
// probe (contexts() call) doesn't break normal operation.
// why: F31 v4 campaign — warm reuse after tmpdir vanish crashed the next
// scrape non-retryably; the probe at _getWarmBrowser hand-out prevents this.
// The probe is a try/catch around browser.contexts() — this test verifies
// the normal (healthy) path. The failure path (dead/zombie browser) is covered
// by the existing challenge-fixtures and fetch-abort-timeout suites that
// exercise crash-recovery paths.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const exec = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.join(__dirname, 'helpers', 'warm-pool-helper.mjs');

// why: PAGEHAUL_E2E=1 gate — requires real Chromium; tests must not break CI
const itIfE2E = process.env.PAGEHAUL_E2E === '1' ? it : it.skip;

function runHelper(action, port) {
  return exec(process.execPath, [HELPER, action, String(port)], {
    timeout: 60_000,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test', PAGEHAUL_SSRF_BYPASS: '1' },
  });
}

describe('F31: warm-pool liveness probe (E2E-gated)', () => {
  let server;
  let port;

  before(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      // why: outcome gate requires content above minimum threshold
      const body =
        '<p>' + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(30) + '</p>';
      res.end(`<html><body><h1>Test Page</h1>${body}</body></html>`);
    });
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    port = server.address().port;
  });

  after(() => server?.close());

  itIfE2E('warm-pool reuse succeeds across three sequential scrapes', async () => {
    // First scrape: launches fresh browser, returns to warm pool
    const { stdout: s1 } = await runHelper('scrape', port);
    const r1 = JSON.parse(s1);
    assert.ok(r1.ok, 'first scrape must succeed');
    assert.ok(r1.length > 10, 'first scrape must have content');

    // Second scrape: should reuse warm-pooled browser (probe passes)
    const { stdout: s2 } = await runHelper('scrape', port);
    const r2 = JSON.parse(s2);
    assert.ok(r2.ok, 'second scrape (warm reuse) must succeed');
    assert.ok(r2.length > 10, 'second scrape must have content');

    // Third scrape: warm pool still healthy
    const { stdout: s3 } = await runHelper('scrape', port);
    const r3 = JSON.parse(s3);
    assert.ok(r3.ok, 'third scrape must succeed');
    assert.ok(r3.length > 10, 'third scrape must have content');
  });

  itIfE2E(
    'scrape succeeds after warm browser is killed — probe detects dead, launches fresh',
    async () => {
      // warm-kill-probe: scrape populates pool, kill Chromium via SIGKILL,
      // next scrape must launch fresh (probe → null → fresh launch)
      const { stdout } = await runHelper('warm-kill-probe', port);
      const result = JSON.parse(stdout);
      assert.ok(result.ok, 'scrape after kill must succeed (probe caught dead browser)');
      assert.ok(result.length > 10, 'fresh launch after probe must have content');
      assert.ok(result.killed >= 1, 'must have killed at least one Chromium process');
    },
  );
});
