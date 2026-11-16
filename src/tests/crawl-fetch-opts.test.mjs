// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as HTTP from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// why this pin: `--proxy` and `--timeout` are both in crawl's advertised flag set, and both
// were dropped between the CLI and the fetch.
//
//   --proxy:   crawl-page.mjs and every HTTP tier honour opts.proxy, but crawl() never put it
//              in the per-fetch object. A `pagehaul crawl --proxy=…` therefore sent every page
//              from the operator's real IP, for the whole crawl, silently. That is a privacy
//              and compliance failure the user cannot observe.
//   --timeout: crawl() supports it and builds the AbortSignal from it, but runCrawl never
//              passed merged.timeout — so a hung target kept the crawl alive indefinitely.
//
// Two arms because the two seams are at different depths: crawl() assembling the fetch opts,
// and runCrawl() calling crawl(). A pin on either alone would leave the other free to regress.

process.env.PAGEHAUL_SSRF_BYPASS = '1';
process.env.NODE_ENV = 'test';

const tmp = mkdtempSync(join(tmpdir(), 'pagehaul-crawl-opts-'));
let _server = null;
let _port = 0;

after(() => {
  _server?.close();
  rmSync(tmp, { recursive: true, force: true });
});

function startServer({ delayMs = 0 } = {}) {
  return new Promise((resolve) => {
    _server = HTTP.createServer((req, res) => {
      const prose = 'Fixture prose so the outcome gate sees structurally real content. '.repeat(60);
      setTimeout(
        () => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(
            `<!DOCTYPE html><html><head><title>t</title></head><body>` +
              `<article><h1>h</h1><p>${prose}</p></article></body></html>`,
          );
        },
        // Unref'd so a request the CLI abandons does not hold the test process open.
        delayMs,
      ).unref?.();
    });
    _server.listen(0, '127.0.0.1', () => {
      _port = _server.address().port;
      resolve();
    });
  });
}

const SRC_DIR = fileURLToPath(new URL('..', import.meta.url));

// why async: the fixture server lives in this process; execFileSync would block the event
// loop the child is waiting on — a self-deadlock that reads as a hanging test.
function runCli(args) {
  return new Promise((resolve) => {
    execFile(
      'node',
      ['scrape.mjs', ...args, '--tier=light'],
      {
        cwd: SRC_DIR,
        encoding: 'utf8',
        timeout: 90_000,
        env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1', NODE_ENV: 'test' },
      },
      (err, stdout, stderr) => resolve({ stdout, stderr, code: err?.code ?? 0 }),
    );
  });
}

describe('crawl hands proxy and timeout to the per-page fetch', () => {
  it('crawl() puts both into the opts object it passes to autoEscalate', async () => {
    // why the _autoEscalate seam rather than a real proxy: undici and impit BOTH retry
    // without the proxy when it fails, so pointing --proxy at a dead port still succeeds
    // and proves nothing. Observing the opts object is the only place that distinguishes
    // "proxy was not sent" from "proxy was sent and the fallback masked it".
    const { crawl } = await import('../lib/crawl.mjs');
    const seen = [];
    const gen = crawl(`http://127.0.0.1:${_port}/`, {
      maxPages: 1,
      maxDepth: 0,
      delay: 0,
      checkRobots: false,
      proxy: 'http://proxy.example:3128',
      timeout: 1234,
      _autoEscalate: async (_url, fetchOpts) => {
        seen.push(fetchOpts);
        return `<html><body><article>${'prose '.repeat(120)}</article></body></html>`;
      },
    });
    for await (const _ of gen) {
      /* drain — the assertion is on the opts autoEscalate received */
    }

    assert.equal(seen.length, 1, 'expected exactly one page fetch');
    assert.equal(
      seen[0].proxy,
      'http://proxy.example:3128',
      'crawl() dropped proxy — the crawl goes out on the operator’s real IP',
    );
    assert.equal(seen[0].timeout, 1234, 'crawl() dropped timeout — a hung page never aborts');
  });

  it('CLI: --timeout reaches the fetch (a slow page yields nothing)', async () => {
    await startServer({ delayMs: 400 });
    const seed = `http://127.0.0.1:${_port}/`;
    const base = ['crawl', seed, '--crawl-depth=0', '--crawl-max-pages=1', '--delay=0'];

    const slow = await runCli([...base, '--timeout=50']);
    assert.equal(
      slow.stdout.split('\n').filter(Boolean).length,
      0,
      `--timeout=50 against a 400ms page still yielded a result — timeout never reached ` +
        `the fetch:\n${slow.stdout.slice(0, 300)}`,
    );

    // Control: the SAME seed must succeed with room to breathe. Without this the arm
    // above would pass on any crawler that simply never works.
    const ok = await runCli([...base, '--timeout=10000']);
    assert.ok(
      ok.stdout.split('\n').filter(Boolean).length >= 1,
      `control run produced nothing, so the assertion above proves nothing:\n${ok.stderr.slice(0, 300)}`,
    );
  });

  it('CLI surface: crawl no longer advertises flags it cannot honour', () => {
    const out = execFileSync(process.execPath, ['scrape.mjs', 'crawl', '--help'], {
      cwd: SRC_DIR,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
      timeout: 30_000,
    });
    assert.match(out, /--proxy=/, 'crawl does honour --proxy now, so help must list it');
    for (const dead of ['--browser=', '--wait-until=', '--proxy-list=', '--proxy-strategy=']) {
      assert.ok(
        !out.includes(dead),
        `crawl help still advertises ${dead}, which crawl() cannot reach`,
      );
    }
  });
});
