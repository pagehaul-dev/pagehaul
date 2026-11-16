// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as HTTP from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// why this pin: `--out` is in KNOWN_FLAGS (args.mjs) and taught by two shipped recipes
// (docs/recipes/rag-pipeline.md, docs/migration/scrapy.md), but `runCrawl()` never read
// `merged.out`. The flag was accepted, wrote nothing, printed nothing, and exited 0 — so
// the user discovered the loss after burning a whole crawl. Same defect class as the batch
// `--out` regression pinned in batch-out.test.mjs, one subcommand over.
//
// MOCK-FREE AND REAL ON PURPOSE, for the same reason as batch-out: the bug lived in the
// chain between arg parsing and the filesystem, so a mocked validatePath would assert
// against the mock. This drives the real CLI against a loopback server.
//
// The resume arm is the load-bearing one. loadCheckpoint restores visited/results but
// never re-yields them, so a resumed run emits ONLY new pages. If the output file were
// opened 'w', a second run against a completed checkpoint would truncate a full result
// set to zero bytes — silently. That is why the truncate is keyed on hasCheckpoint.

let _server = null;
let _port = 0;
const tmp = mkdtempSync(join(tmpdir(), 'pagehaul-crawl-out-'));

after(() => {
  _server?.close();
  rmSync(tmp, { recursive: true, force: true });
});

/**
 * Loopback server. `prose` size matters: quality.mjs scores any payload under
 * MIN_VALID_HTML_LENGTH (500 chars) as zero, which starves the crawl and makes the pin
 * report "no output" — indistinguishable from the bug it exists to catch.
 */
function startServer() {
  return new Promise((resolve) => {
    _server = HTTP.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      const prose = 'Fixture prose so the outcome gate sees structurally real content. '.repeat(60);
      const links = req.url === '/' ? '<a href="/a">a</a><a href="/b">b</a>' : '';
      res.end(
        `<!DOCTYPE html><html><head><title>${req.url}</title></head>` +
          `<body><article><h1>${req.url}</h1><p>${prose}</p>${links}</article></body></html>`,
      );
    });
    _server.listen(0, '127.0.0.1', () => {
      _port = _server.address().port;
      resolve();
    });
  });
}

// why ASYNC spawn: the fixture server lives in this process. execFileSync would block the
// loop the child is waiting on — a self-deadlock that reads like a slow suite.
function runCli(args) {
  return new Promise((resolve, reject) => {
    execFile(
      'node',
      // --tier=light: the defect is --out threading, which is tier-independent. `auto`
      // walks the escalation ladder and can spend ~10s launching Chromium per page.
      ['scrape.mjs', ...args, '--tier=light'],
      {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        encoding: 'utf8',
        timeout: 120_000,
        env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1', NODE_ENV: 'test' },
      },
      (err, stdout, stderr) => {
        if (err && !stderr) reject(err);
        else resolve({ stdout, stderr, code: err?.code ?? 0 });
      },
    );
  });
}

/** Parse a JSONL file into the objects it holds; throws with context on a bad line. */
function readJsonl(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line, i) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`line ${i + 1} of ${path} is not JSON: ${line.slice(0, 120)}`);
      }
    });
}

describe('crawl --out tees the JSONL stream to a file', () => {
  it('writes one JSON line per yielded page, matching what went to stdout', async () => {
    await startServer();
    const out = join(tmp, 'crawl.jsonl');

    const { stdout, stderr } = await runCli([
      'crawl',
      `http://127.0.0.1:${_port}/`,
      '--crawl-depth=1',
      '--crawl-max-pages=3',
      '--delay=0',
      '--throttle=0',
      `--out=${out}`,
    ]);

    assert.ok(statSync(out).isFile(), `--out file was not created: ${out}\nstderr: ${stderr}`);

    const rows = readJsonl(out);
    assert.ok(rows.length >= 2, `expected the seed plus a linked page, got ${rows.length}`);
    for (const row of rows) {
      assert.equal(typeof row.url, 'string', 'each line must carry its own url');
      assert.match(row.url, /127\.0\.0\.1/, `unexpected url in output: ${row.url}`);
    }

    // Tee, not redirect: stdout must still carry the stream.
    const stdoutRows = stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    assert.equal(
      stdoutRows.length,
      rows.length,
      'file and stdout disagree on page count — the tee dropped or duplicated lines',
    );
    assert.deepEqual(
      stdoutRows.map((r) => r.url),
      rows.map((r) => r.url),
      'file and stdout are not the same stream',
    );
  });

  it('truncates a pre-existing file when NOT resuming', async () => {
    const out = join(tmp, 'stale.jsonl');
    writeFileSync(out, '{"url":"https://stale.example/should-be-gone"}\n');

    await runCli([
      'crawl',
      `http://127.0.0.1:${_port}/`,
      '--crawl-depth=0',
      '--crawl-max-pages=1',
      '--delay=0',
      '--throttle=0',
      `--out=${out}`,
    ]);

    const rows = readJsonl(out);
    assert.ok(
      !rows.some((r) => String(r.url).includes('stale.example')),
      'a fresh run left the previous run’s lines in the file — this is the truncate branch',
    );
    assert.ok(rows.length >= 1, 'fresh run wrote no lines');
  });

  it('APPENDS on resume instead of truncating a completed checkpoint to zero bytes', async () => {
    const out = join(tmp, 'resume.jsonl');
    const cp = join(tmp, 'resume.checkpoint.json');
    const args = [
      'crawl',
      `http://127.0.0.1:${_port}/`,
      '--crawl-depth=1',
      '--crawl-max-pages=3',
      '--delay=0',
      '--throttle=0',
      '--checkpoint',
      `--checkpoint-path=${cp}`,
      `--out=${out}`,
    ];

    await runCli(args);
    const first = readJsonl(out);
    assert.ok(first.length >= 2, `first run produced too few rows: ${first.length}`);

    // Second run: the checkpoint from run 1 is still on disk (cleanup is opt-in), so
    // `resuming` is true. The crawler re-yields nothing new — the trap is that a 'w'
    // open would leave this file empty even though the run "succeeded".
    const { code } = await runCli(args);
    assert.equal(code, 0, 'resumed run exited nonzero');

    const after = readJsonl(out);
    assert.equal(
      after.length,
      first.length,
      `resume truncated the file: ${first.length} rows before, ${after.length} after`,
    );
    assert.ok(after.length > 0, 'resume left a zero-byte output file');
  });

  it('CONTROL: without --out, no file appears', async () => {
    const never = join(tmp, 'never-created.jsonl');

    const { stdout } = await runCli([
      'crawl',
      `http://127.0.0.1:${_port}/`,
      '--crawl-depth=0',
      '--crawl-max-pages=1',
      '--delay=0',
    ]);

    assert.ok(stdout.length > 0, 'crawl produced no stdout');
    assert.throws(() => statSync(never), 'a file appeared without --out being passed');
  });
});
