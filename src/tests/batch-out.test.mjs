// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as HTTP from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// why this pin: `runBatch()` in lib/cli-handlers.mjs never destructured `out` from its
// options, so `--batch --out=<dir>` wrote NO FILES AT ALL — every result went to stdout
// and the flag was inert. Meanwhile scrape.mjs printed:
//
//   "Warning: --out with --batch overwrites the file for each URL."
//
// That warning described behaviour which never ran. Nothing was overwritten; nothing was
// written. The CLI confidently described a file-overwrite bug while the actual bug —
// silent total data loss — went unmentioned. A user following the warning's own advice
// ("use --out with a directory") got nothing, and had no way to tell.
//
// WHY NO EXISTING TEST CAUGHT IT: tests/scrape-dispatch.test.mjs is the only suite that
// exercises runBatch, and its cases assert a NO-THROW contract only — the file's own
// header records that they "previously carried `assert.ok(true)` placeholders that could
// never fail". It is additionally gated on `hasMockModule`, so on Node <24.17 every body
// is vacuous. There was no assertion anywhere that a file appeared.
//
// MOCK-FREE AND REAL ON PURPOSE. This drives the actual CLI against a loopback HTTP
// server, so it exercises the whole chain the bug lived in — arg parsing in scrape.mjs,
// option threading through buildScrapeOpts, and the write in cli-handlers.mjs. A mocked
// `validatePath` (as scrape-dispatch.test.mjs uses) would assert against the mock rather
// than the filesystem, which is precisely the gap that let this ship.
//
// The option-threading half is load-bearing and easy to miss: `buildScrapeOpts()`
// deliberately omits `out`, so destructuring it yields `undefined` and the write block
// is skipped ENTIRELY even when the CLI flag is present. Fixing only runBatch would have
// left the flag inert — verified, not assumed (see the "the flag must actually reach
// runBatch" arm).

let _server = null;
let _port = 0;
const tmp = mkdtempSync(join(tmpdir(), 'pagehaul-t15-'));

after(() => {
  _server?.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** Loopback server: each path returns body text naming itself, so files are distinguishable. */
function startServer() {
  return new Promise((resolve) => {
    _server = HTTP.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      // why the size: quality.mjs sets contentScore to 0 for any payload under
      // MIN_VALID_HTML_LENGTH (500 chars). The first draft of this fixture landed right at
      // that boundary and every scrape scored 0 → autoEscalate escalated through all four
      // tiers → TIER_EXCEEDED → zero results. The pin then reported "no files written",
      // which reads exactly like the bug it exists to catch. A fixture that fails the
      // QUALITY GATE makes the pin measure the wrong thing. 60 reps ≈ 4KB is well clear.
      const prose = 'Fixture prose so the outcome gate sees structurally real content. '.repeat(60);
      res.end(
        `<!DOCTYPE html><html><head><title>${req.url}</title></head>` +
          `<body><article><h1>${req.url}</h1><p>${prose}</p></article></body></html>`,
      );
    });
    _server.listen(0, '127.0.0.1', () => {
      _port = _server.address().port;
      resolve();
    });
  });
}

// why ASYNC spawn and not execFileSync: the fixture server lives in THIS process, and
// `execFileSync` blocks the event loop. The CLI child then waits on a connection this
// process cannot accept — a self-deadlock that hangs the pin forever. It is a nasty one
// to read: the first draft of this file looked like a slow suite, not a deadlock.
// `execFile` (callback/promise) keeps the loop turning, so the server answers.
function runCli(args) {
  return new Promise((resolve, reject) => {
    execFile(
      'node',
      // why --tier=light on every invocation: the defect under test is --out threading,
      // which is tier-independent. `auto` walks the escalation ladder and, on any payload
      // the quality gate dislikes, spends ~10s launching Chromium per URL before failing —
      // slow, and browser-dependent in a file that must otherwise be hermetic. light is
      // plain Node fetch against a loopback server: no Chromium, no escalation, ~200ms.
      ['scrape.mjs', ...args, '--tier=light'],
      {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        encoding: 'utf8',
        timeout: 120_000,
        env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1', NODE_ENV: 'test' },
      },
      (err, stdout, stderr) => {
        // A nonzero exit is meaningful here (the non-directory guard test asserts it),
        // so resolve with both streams rather than throwing and losing stderr.
        if (err && !stderr) reject(err);
        else resolve({ stdout, stderr, code: err?.code ?? 0 });
      },
    );
  });
}

describe('batch --out writes one file per URL (silent data-loss regression)', () => {
  it("creates one output file per URL, each holding that URL's own result", async () => {
    await startServer();

    const urlFile = join(tmp, 'urls.txt');
    const outDir = join(tmp, 'out');
    writeFileSync(
      urlFile,
      [`http://127.0.0.1:${_port}/alpha`, `http://127.0.0.1:${_port}/beta`].join('\n'),
    );

    // --out names a DIRECTORY here. Writing both results to one path would be the
    // overwrite the old warning described — losing a result silently is the same bug
    // wearing a hat, so batch mode gets one file per URL instead.
    await runCli(['scrape', '--batch', urlFile, '--out', outDir]);

    const files = readdirSync(outDir).sort();
    assert.equal(
      files.length,
      2,
      `expected one file per URL, got ${files.length}: ${JSON.stringify(files)}`,
    );
    // Assert the identifying PROPERTIES, not an exact name. The slug is host+port+path,
    // and the port is allocated per run, so the full name is not reproducible. What must
    // hold is: each file carries its 1-based index, each names its OWN path, and the two
    // names differ. The last clause is the one that matters — the first draft of the
    // implementation keyed the slug on the host alone, so both files came out as
    // `1-127.0.0.1.txt` / `2-127.0.0.1.txt`: distinct by index, identical in every part
    // a human reads to work out which page a file holds.
    assert.match(files[0], /^1-.*alpha.*\.txt$/, `file 1 should be named for URL 1: ${files[0]}`);
    assert.match(files[1], /^2-.*beta.*\.txt$/, `file 2 should be named for URL 2: ${files[1]}`);
    assert.notEqual(
      files[0].replace(/^\d+-/, ''),
      files[1].replace(/^\d+-/, ''),
      `files are distinguishable only by index: ${JSON.stringify(files)}`,
    );

    // The discriminator: each file must hold ITS OWN url's content. Before the fix no
    // files existed at all, so this is the assertion that would have caught it.
    const first = readFileSync(join(outDir, files[0]), 'utf8');
    const second = readFileSync(join(outDir, files[1]), 'utf8');
    assert.match(first, /\/alpha/, "file 1 does not contain URL 1's content");
    assert.doesNotMatch(first, /\/beta/, "file 1 contains URL 2's content — outputs were mixed");
    assert.match(second, /\/beta/, "file 2 does not contain URL 2's content");
    assert.doesNotMatch(second, /\/alpha/, "file 2 contains URL 1's content — outputs were mixed");
  });

  it('creates a missing --out directory instead of failing or writing nothing', async () => {
    const urlFile = join(tmp, 'urls2.txt');
    const nested = join(tmp, 'deeply', 'nested', 'out');
    writeFileSync(urlFile, `http://127.0.0.1:${_port}/gamma`);

    await runCli(['scrape', '--batch', urlFile, '--out', nested]);

    assert.ok(statSync(nested).isDirectory(), `--out directory was not created: ${nested}`);
    assert.equal(
      readdirSync(nested).length,
      1,
      'expected exactly one output file in the freshly created directory',
    );
  });

  it('the flag actually reaches runBatch — buildScrapeOpts omits `out` on purpose', () => {
    // Guards the threading half. `buildScrapeOpts()` returns an object with no `out` key
    // by design (it also feeds runCrawl/runExtract, whose --out semantics differ), so
    // scrape.mjs passes `out` explicitly at the batch call site. Removing that line makes
    // the write block unreachable while leaving this file's other arms looking healthy —
    // the exact shape of the original bug, one layer up.
    const scrapeSrc = readFileSync(
      fileURLToPath(new URL('../scrape.mjs', import.meta.url)),
      'utf8',
    );
    // Bound the scan by the CALL, not by a character count. The first draft used
    // `.slice(0, 600)` and FAILED against correct source: the explanatory comment I
    // had added to scrape.mjs pushed `out:` to offset 794. A fixed window is the
    // window-scoped-scan trap the project already warns about — it silently stops
    // covering the thing it exists to cover. The closing `});` is a delimiter that
    // cannot appear inside the argument object, so it is a sound bound.
    const callStart = scrapeSrc.indexOf('_DISPATCH.runBatch(');
    assert.notEqual(callStart, -1, '_DISPATCH.runBatch( call site not found in scrape.mjs');
    const callEnd = scrapeSrc.indexOf('});', callStart);
    assert.notEqual(callEnd, -1, 'could not find the end of the runBatch call');
    const batchCall = scrapeSrc.slice(callStart, callEnd);
    assert.match(
      batchCall,
      /out:\s*merged\.out/,
      'runBatch is no longer passed `out` — --batch --out will silently write nothing again',
    );
    assert.doesNotMatch(
      scrapeSrc.slice(scrapeSrc.indexOf('function buildScrapeOpts'), callStart),
      /\bout:\s*merged\.out/,
      'buildScrapeOpts must NOT forward `out` — it also feeds runCrawl/runExtract, whose ' +
        '--out semantics differ from runBatch',
    );
  });

  it('rejects a non-directory --out instead of overwriting one file per URL', async () => {
    const urlFile = join(tmp, 'urls3.txt');
    const asFile = join(tmp, 'not-a-dir.txt');
    writeFileSync(urlFile, `http://127.0.0.1:${_port}/delta`);
    writeFileSync(asFile, 'pre-existing content');

    // runCli resolves with { stdout, stderr, code } rather than throwing, so a
    // deliberate nonzero exit is observable without losing stderr.
    const { stderr, code } = await runCli(['scrape', '--batch', urlFile, '--out', asFile]);

    assert.notEqual(
      code,
      0,
      'a file passed as --out in batch mode was accepted — results would be lost',
    );
    assert.match(
      stderr,
      /must be a directory/i,
      `expected a directory error, got: ${stderr.slice(0, 200)}`,
    );
    assert.equal(
      readFileSync(asFile, 'utf8'),
      'pre-existing content',
      'the target file was clobbered despite --out being invalid',
    );
  });

  it('CONTROL: without --out, nothing is written to disk', async () => {
    const urlFile = join(tmp, 'urls4.txt');
    const outDir = join(tmp, 'never-created');
    writeFileSync(urlFile, `http://127.0.0.1:${_port}/epsilon`);

    const { stdout } = await runCli(['scrape', '--batch', urlFile]);

    assert.ok(stdout.length > 0, 'batch mode produced no stdout at all');
    assert.throws(
      () => statSync(outDir),
      'an output directory appeared without --out being passed',
    );
  });

  it('maps --format=jsonl to .jsonl instead of .txt', async () => {
    const urlFile = join(tmp, 'urls5.txt');
    const outDir = join(tmp, 'out-jsonl');
    writeFileSync(urlFile, `http://127.0.0.1:${_port}/zeta`);

    await runCli(['scrape', '--batch', urlFile, '--out', outDir, '--format=jsonl']);

    const files = readdirSync(outDir).sort();
    assert.equal(files.length, 1, `expected one jsonl file, got ${JSON.stringify(files)}`);
    assert.match(files[0], /\.jsonl$/, `jsonl format must use .jsonl extension, got ${files[0]}`);
  });

  it('writes \n---\n only between succeeded results and a trailing newline', async () => {
    const urlFile = join(tmp, 'urls6.txt');
    writeFileSync(
      urlFile,
      [`http://127.0.0.1:${_port}/alpha`, `http://127.0.0.1:${_port}/beta`].join('\n'),
    );

    const { stdout } = await runCli(['scrape', '--batch', urlFile]);

    // no leading separator, exactly one separator between the two results
    assert.ok(!stdout.startsWith('\n---'), 'no leading separator before the first result');
    const parts = stdout.split('\n---\n');
    assert.equal(parts.length, 2, `expected exactly two results split by one separator`);
    assert.ok(parts[0].includes('/alpha'), 'first part holds URL 1 content');
    assert.ok(parts[1].includes('/beta'), 'second part holds URL 2 content');
    // trailing newline terminates the final stdout chunk
    assert.ok(stdout.endsWith('\n'), 'final batch stdout chunk is newline-terminated');
  });
});
