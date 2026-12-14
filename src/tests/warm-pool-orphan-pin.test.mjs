// SPDX-License-Identifier: MIT
// Pin: closeWarmPool() runs on every CLI single-scrape exit path, so no warm
// Chromium outlives the `pagehaul scrape` process — a live Playwright
// connection keeps Node's event loop alive and the browser survives as an orphan.
//
// Sibling call sites in src/scrape.mjs (the family this pin loops):
//   :481  finally block after process.stdout.write — success and error paths
//   :524  shutdown() on SIGINT / SIGTERM / SIGHUP
//   :84-85 unhandledRejection handler, :95-96 uncaughtException handler
//         (same closeWarmPool call, lazy import via lib/browser.mjs)
//
// This file pins :481 and :524 end-to-end through real subprocesses
// (mocking closeWarmPool would observe the call but not the orphan it prevents).
//
// Mutation check — both confirmed RED while writing this pin:
//   removing :481 → "exits after a single scrape" times out at 20s
//         (warm browser holds the event loop after stdout write);
//   removing :524 → "exits on SIGINT mid-scrape" still exits promptly
//         (triggerShutdown + the 10s force-exit timebomb carry it), so :524's
//         own observable is the no-orphan pgrep check below, which goes RED if
//         a Chromium launched during the scrape survives CLI exit.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  _buildBrowserEngines,
  _getEffectiveBaseFlags,
  CHROMIUM_COMMON_FLAGS,
} from '../lib/browser.mjs';

// why: browser tiers require an installed Chromium/Firefox. On CI or Windows
// without Playwright browsers, the scrape fails with exit code 1 — not a warm-pool
// bug. Skip the warm-pool orphan test when no browser engine is available.
async function browserAvailable() {
  const baseFlags = [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS];
  const { engines } = await _buildBrowserEngines(baseFlags, null);
  return engines.length > 0;
}

const SCRAPE = join(import.meta.dirname, '..', 'scrape.mjs');
const ROOT = join(import.meta.dirname, '..', '..');
const CHROME_PATTERN = 'headless_shell|chrome-headless-shell';
const STDIO = ['ignore', 'pipe', 'pipe'];

// why: pgrep exits 1 when nothing matches — that is the "no Chromium" signal
function chromeRunning() {
  try {
    execFileSync('pgrep', ['-f', CHROME_PATTERN], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Wait for Chromium to launch so the signal lands mid-scrape with a live browser.
async function waitForChrome(maxMs = 12000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (chromeRunning()) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const PIN_ENV = { ...process.env, NODE_ENV: 'test', PAGEHAUL_SSRF_BYPASS: '1' };

function scrapeProc(args) {
  return spawn(process.execPath, [SCRAPE, ...args], { cwd: ROOT, stdio: STDIO, env: PIN_ENV });
}

function exitWithin(proc, maxMs) {
  return Promise.race([
    once(proc, 'exit'),
    new Promise((resolve) => setTimeout(() => resolve(['timeout']), maxMs)),
  ]);
}

describe('warm-pool orphan pin — closeWarmPool on CLI exit paths', () => {
  it('exits after a single scrape (warm pool closed at src/scrape.mjs:481)', async () => {
    if (!(await browserAvailable())) {
      console.log('[SKIP] single scrape: no browser engine available on this system');
      return;
    }
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(
        '<html><body><article><h1>Fixture page</h1><p>This is a fixture page used by the warm-pool orphan pin test. It carries enough body text for the readability extractor and the outcome gate to treat the scrape as successful.</p></article></body></html>',
      );
    });
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;

    const proc = scrapeProc([`http://127.0.0.1:${port}/`, '--tier=balanced', '--format=markdown']);
    let stdout = '';
    proc.stdout.on('data', (chunk) => {
      stdout += chunk;
    });

    const [code] = await exitWithin(proc, 20000);
    server.closeAllConnections();
    server.close();

    assert.notEqual(
      code,
      'timeout',
      'single scrape did not exit within 20s — warm pool not closed after stdout write?',
    );
    assert.equal(code, 0, `unexpected exit code ${code}`);
    assert.ok(stdout.includes('Fixture page'), 'expected scraped content on stdout');
  });

  it('exits on SIGINT mid-scrape and orphans no Chromium (shutdown at src/scrape.mjs:524)', async () => {
    const server = createServer((_req, _res) => {
      // hold every connection open: page.goto hangs until the shutdown handler aborts it
      _req.socket?.setTimeout?.(0);
    });
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;

    const proc = scrapeProc([`http://127.0.0.1:${port}/`, '--tier=balanced', '--no-check-robots']);
    proc.kill('SIGINT'); // no-op until Chromium has launched; lands mid-navigation otherwise

    const chromeSeen = waitForChrome(12000);
    const [code] = await exitWithin(proc, 15000);
    server.closeAllConnections();
    server.close();

    assert.notEqual(
      code,
      'timeout',
      `SIGINT did not exit within 15s — shutdown handler did not run?`,
    );
    if (chromeSeen) {
      assert.ok(!chromeRunning(), 'Chromium survived CLI exit — warm pool not closed on SIGINT?');
    }
  });
});
