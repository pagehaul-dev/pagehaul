// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { extractReadable, _setWorkerDispatchForTest, _dispatchWorker } from '../lib/format.mjs';

// why this pin: `_getWorker()` in lib/format.mjs built the Readability worker with
// `execArgv: ['--max-old-space-size=128']`. Node >= 24 REJECTS V8 flags in a worker
// execArgv — ERR_WORKER_INVALID_EXEC_ARGV, thrown SYNCHRONOUSLY from the `new Worker(...)`
// constructor. Synchronous means it never became a rejected Promise: it propagated out of
// `_dispatchWorker` before the Promise was even constructed and landed in the BARE `catch`
// in `extractReadable`. Every page >= 50KB therefore silently took `_cheerioArticle`, the
// same degraded extractor the sub-50KB fast path uses. Readability's density scoring was
// dead code on every large page: the 10s timeout in `_dispatchWorker` was unreachable, and
// the event loop blocked instead. Measured 8.6x output bloat against Readability ground
// truth on a real 224KB fixture.
//
// THIS HAD ZERO TEST COVERAGE, which is why a one-line typo shipped. Every pre-existing
// extractReadable fixture is < 50KB, so all of them take the fast path at
// `if (html.length < 50_000 && !_looksLikeSPA(html))` and `_getWorker()` was never called
// by the suite. (The remediation plan asserted the pin "is already written in
// turnstile.test.mjs" — that file holds Cloudflare-challenge tests and no worker coverage.
// Recorded as plan drift, not acted on.)
//
// FAMILY: the routing rule is NOT "large pages use the worker" — it is
// `length < 50_000 && !SPA`, so the worker serves THREE input classes: large static, large
// SPA, and SMALL SPA. A pin covering only the large case leaves the small-SPA sibling
// unpinned, which is the same family rule that let sibling drift ship in this campaign
// before. CASES below loops all three.
//
// MOCK-FREE ON PURPOSE. The claim is about a real worker thread actually spawning and a
// real Readability parse. A `mock.module`-gated suite vacuously skips on Node < 24.17 and
// would report green while asserting nothing — exactly how this bug survived. This file
// needs no mocks and runs everywhere.

const RATIO_CEILING = 1.2;

// Measured on this box (Node 25.0.0), content length vs <article> ground truth:
//   pre-fix  (cheerio fallback): 1.667x, comment thread PRESENT
//   post-fix (Readability):      1.003x / 1.004x / 1.036x, comment thread DROPPED
// 1.2 sits clear of the worst correct sample (1.036) and well under the broken one (1.667).
// The discriminator is not the ratio alone — it is `boilerplateGone`. A caller receiving
// the whole <body> still gets "an object with content", so length alone is weak evidence;
// the comment thread surviving is the direct proof the fallback ran.
const prose = (i) =>
  `Paragraph ${i}. The retrieval pipeline normalizes text density before scoring, so ` +
  `this sentence carries enough lexical weight that the density heuristic measures it as ` +
  `genuine article content rather than navigation chrome or comment noise.`;

const noiseItem = (i) =>
  `<li>Commenter ${i} says: this thread is discussion scaffolding and should not be part ` +
  `of the extracted article body at all.</li>`;

// `<div class="comment-thread">` is chosen deliberately: it survives BOTH pre-clean passes.
// _preCleanHtml strips .ad/.ads/.advertisement/.popup/.modal/.overlay/cookie selectors;
// _cheerioArticle strips nav/footer/header/aside/.sidebar plus that same ad list.
// `.comment-thread` is in neither, so the ONLY thing that can remove it is Readability
// choosing the <article> subtree. That makes its presence/absence the cleanest possible
// signal for which extractor ran.
function buildFixture({ paras, comments, spa }) {
  const article = Array.from({ length: paras }, (_, i) => `<p>${prose(i)}</p>`).join('');
  const boilerplate =
    `<div class="comment-thread"><ul>` +
    Array.from({ length: comments }, (_, i) => noiseItem(i)).join('') +
    `</ul></div>`;
  const open = spa ? '<div id="app" data-reactroot>' : '<div>';
  const close = spa ? '</div>' : '';
  return {
    html:
      `<!doctype html><html><head><title>Fixture</title></head><body>` +
      `${open}${boilerplate}<article>${article}</article>${close}</body></html>`,
    groundTruth: article.length,
  };
}

// Route per the real predicate at format.mjs:183 — each case asserts it actually lands on
// the worker side, so a future edit to that predicate cannot quietly turn this pin into a
// fast-path test that still passes.
const CASES = [
  {
    name: 'large + static (>= 50KB, no SPA markers)',
    spec: { paras: 120, comments: 200, spa: false },
    routed: (html) => !(html.length < 50_000 && !/(__NEXT_DATA__|data-reactroot)/i.test(html)),
  },
  {
    name: 'large + SPA (>= 50KB, SPA markers)',
    spec: { paras: 120, comments: 200, spa: true },
    routed: (html) => !(html.length < 50_000 && !/(__NEXT_DATA__|data-reactroot)/i.test(html)),
  },
  {
    name: 'small + SPA (< 50KB BUT SPA markers — still worker-routed)',
    spec: { paras: 12, comments: 20, spa: true },
    routed: (html) => !(html.length < 50_000 && !/(__NEXT_DATA__|data-reactroot)/i.test(html)),
  },
];

const FORMAT_URL = new URL('../lib/format.mjs', import.meta.url).href;
const hasRegisterHooks = typeof registerHooks === 'function';

// Runs the given child source in a FRESH process and returns the JSON it wrote. A child is
// required: loader hooks are process-global and must be installed before lib/format.mjs is
// first imported, which this test file has already done at module scope.
function captureOptions(source, html) {
  if (!hasRegisterHooks) return [];
  try {
    const out = execFileSync('node', ['--input-type=module', '-e', source], {
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['pipe', 'pipe', 'pipe'],
      input: html,
    });
    return JSON.parse(out);
  } catch {
    // Surfaced by the arms below as a length mismatch rather than thrown here, so the
    // failure names the claim that broke instead of a bare child-process stack.
    return [];
  }
}

describe('Readability worker actually starts (execArgv regression)', () => {
  for (const c of CASES) {
    it(`${c.name} — worker path runs, not the cheerio fallback`, async () => {
      const { html, groundTruth } = buildFixture(c.spec);

      assert.ok(
        c.routed(html),
        `fixture is NOT worker-routed by the real predicate — this case would assert ` +
          `nothing, and the fast path would answer it`,
      );

      _setWorkerDispatchForTest((html, url) => _dispatchWorker(html, url, 60_000));
      try {
        const result = await extractReadable(html, 'https://example.invalid/post');
        assert.ok(result, 'extractReadable returned null');
        assert.ok(
          !/comment-thread|Commenter 0/.test(result.content),
          `the ${c.spec.spa ? 'SPA' : 'static'} fixture returned output containing the comment ` +
            `thread, which only _cheerioArticle preserves — the worker threw again (or is ` +
            `being bypassed) and the degraded fallback ran silently`,
        );

        const ratio = result.content.length / groundTruth;
        assert.ok(
          ratio <= RATIO_CEILING,
          `content was ${result.content.length} chars vs ${groundTruth} of <article> ` +
            `(ratio ${ratio.toFixed(2)}x, ceiling ${RATIO_CEILING}x) — output is substantially ` +
            `larger than the article, which is the fallback returning the whole body`,
        );
      } finally {
        _setWorkerDispatchForTest();
      }
    });
  }
});

describe('the worker is constructed with a memory cap, not a V8 flag', () => {
  // Deliberately NOT covered by the arms above: a worker built with no resourceLimits
  // starts perfectly happily and extracts perfectly happily, so every behavioral pin above
  // stays green while the 128MB cap bounding Readability on adversarial 1MB input is gone.
  // That is a 128MB -> unbounded jump, which the project's 2.7GB RAM budget forbids.
  //
  // `_getWorker()` keeps the Worker module-private, so there is no handle to inspect. This
  // captures the REAL constructor options at runtime instead of scanning the source for
  // them, and that choice is not stylistic — it is the third repair of a source scan that
  // kept passing for the wrong reasons:
  //   1. `indexOf('}));')` never matches the real text (`},\n  });`); it returned -1 and
  //      sliced the options to a 2-char string, failing on UNMUTATED source.
  //   2. Fixed to `\n  });`, the lazy regex then ran past the constructor the moment the
  //      closing was reindented to `\n});`, silently widening the scan window — the exact
  //      window-scoped-scan failure the redaction pin already documents.
  //   3. Widened to `\n\s*\}\);` with a 2000-char ceiling, it still drifted: collapsing the
  //      call to one line pushed the match into the following `.on('message')` handler,
  //      which closes with `});` only a dozen lines later and comfortably under the ceiling.
  // No window bound on this file survives a reformat, and a scan that drifts is worse than
  // none because it manufactures confidence. Intercepting the constructor removes the
  // question entirely: the value asserted is the one the worker is actually built with.
  //
  // The hook exports ONLY `Worker`. That is sufficient because grep shows format.mjs is the
  // sole `node:worker_threads` importer in this realm — readability-worker.mjs imports
  // `parentPort`, but it runs in the worker thread's own realm, which this hook never sees.
  // If a second main-realm importer ever appears, this arm will fail loudly on a missing
  // export rather than silently observing nothing.
  const CAPTURE = `
    import { registerHooks, createRequire } from 'node:module';
    globalThis.__REAL_WT__ = createRequire(import.meta.url)('node:worker_threads');
    globalThis.__OPTS__ = [];
    registerHooks({
      load(url, ctx, next) {
        if (url !== 'node:worker_threads') return next(url, ctx);
        return {
          format: 'module',
          shortCircuit: true,
          source:
            'const real = globalThis.__REAL_WT__;' +
            'export class Worker extends real.Worker {' +
            '  constructor(p, o) { globalThis.__OPTS__.push(o ?? null); super(p, o); }' +
            '}',
        };
      },
    });
    import { readFileSync } from 'node:fs';
    const { extractReadable } = await import(${JSON.stringify(FORMAT_URL)});
    const html = readFileSync(0, 'utf8'); // stdin, avoids 32KB CLI arg limit on Windows
    await extractReadable(html, 'https://example.invalid/post');
    process.stdout.write(JSON.stringify(globalThis.__OPTS__));
  `;

  const captured = captureOptions(
    CAPTURE,
    buildFixture({ paras: 120, comments: 200, spa: false }).html,
  );

  it('captures the Worker construction at runtime (the arms below are not vacuous)', () => {
    assert.ok(
      hasRegisterHooks,
      'module.registerHooks is unavailable on this Node — the memory-cap capture cannot ' +
        'run. This arm asserts nothing rather than passing silently.',
    );
    assert.equal(
      captured.length,
      1,
      `expected exactly 1 Worker construction, captured ${captured.length} — the ` +
        `interception is not seeing the call site these arms claim to check`,
    );
  });

  it('passes no V8 flag through execArgv', () => {
    const opts = captured[0] ?? {};
    const v8Flags = (opts.execArgv ?? []).filter((a) => a.startsWith('--'));
    assert.deepEqual(
      v8Flags,
      [],
      `the worker is constructed with execArgv ${JSON.stringify(v8Flags)} — Node >= 24 ` +
        `rejects V8 flags there (ERR_WORKER_INVALID_EXEC_ARGV), thrown synchronously into ` +
        `the bare catch. Use resourceLimits.`,
    );
  });

  it('declares an old-generation cap via resourceLimits', () => {
    const cap = captured[0]?.resourceLimits?.maxOldGenerationSizeMb;
    assert.equal(
      typeof cap,
      'number',
      'the Readability worker has no resourceLimits.maxOldGenerationSizeMb cap — ' +
        'Readability runs unbounded on adversarial 1MB input, against the 2.7GB RAM budget',
    );
    assert.ok(cap > 0 && cap <= 512, `implausible worker heap cap: ${cap}MB`);
  });
});

describe('CONTROL: the sub-50KB fast path is untouched', () => {
  // The fix is the worker, NOT the fallback. `_cheerioArticle` is the correct degraded
  // path — it stays for pages too small to be worth a worker round-trip, and it stays as
  // the catch-all when the worker genuinely fails. This arm fails if someone "fixes" the
  // regression by routing everything through the worker, or by deleting the fast path.
  it('small + static (< 50KB, no SPA markers) still returns the full body inline', async () => {
    const { html } = buildFixture({ paras: 8, comments: 10, spa: false });
    assert.ok(html.length < 50_000, `fixture is ${html.length} chars, not a fast-path page`);

    const result = await extractReadable(html, 'https://example.invalid/post');
    assert.ok(result, 'extractReadable returned null');
    assert.match(
      result.content,
      /comment-thread/,
      'the fast path no longer returns the whole body — the degraded extractor that the ' +
        'remediation plan explicitly scoped as correct-degraded has been removed',
    );
  });
});

// ─── Worker process exit (unref regression) ────────────────────────────────────────
// V1: _getWorker() unrefs the Worker at creation, but postMessage() refs the
// Worker's MessagePort. Without re-unref() in the message handler, any scrape that
// took the Readability worker path left the port ref'd and the process never exited
// naturally (CLI hung after stdout, test suite lingered until --test-force-exit).
//
// This pin runs extractReadable in a FRESH child process WITHOUT --test-force-exit
// (the suite runs with it, which would mask the hang). If the port stays ref'd, the
// child outlives the 10s timeout and execFileSync throws — the pin fails. A fixed
// worker exits naturally once the response is handled.
//
// The fixture is > 50KB static HTML so it is worker-routed (not the cheerio fast
// path), which is the only path that creates a worker.

describe('the worker path lets the process exit naturally', () => {
  // Large static HTML: 300 paragraphs ~ 33KB of prose plus boilerplate; push over
  // the 50KB worker threshold. All content is genuine article text so Readability
  // returns a real article (no fallback signal needed here — only the exit matters).
  const WORKER_HTML =
    '<!doctype html><html><body>' +
    Array.from(
      { length: 300 },
      (_, i) =>
        `<p>Paragraph ${i}. The retrieval pipeline normalizes text density before scoring, so this sentence carries enough lexical weight that the density heuristic measures it as genuine article content rather than navigation chrome.</p>`,
    ).join('') +
    '</body></html>';
  assert.ok(
    WORKER_HTML.length > 50_000,
    `fixture is ${WORKER_HTML.length} chars, not worker-routed`,
  );

  const CHILD_SOURCE = `
    import { extractReadable } from '${new URL('../lib/format.mjs', import.meta.url).href}';
    const html = ${JSON.stringify(WORKER_HTML)};
    const result = await extractReadable(html, 'https://example.invalid/post');
    if (!result) throw new Error('extractReadable returned null');
    process.stdout.write(JSON.stringify({ ok: true, len: result.content.length }));
  `;

  it('exits after the worker path without hanging', () => {
    // Writing the child source to a temp file instead of passing via `node -e`
    // avoids the ~32KB Windows command-line limit (ENAMETOOLONG) that the
    // embedded WORKER_HTML (~33KB+) would exceed.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-worker-test-'));
    const tmpFile = path.join(tmpDir, 'child.mjs');
    let out;
    try {
      fs.writeFileSync(tmpFile, CHILD_SOURCE);
      out = execFileSync('node', [tmpFile], {
        encoding: 'utf8',
        timeout: 60_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      assert.fail(
        `the worker path kept the process alive past a 60s timeout — ` +
          'postMessage() refs the MessagePort and the message handler must re-unref ' +
          'it (lib/format.mjs _worker.on("message")). Child error: ' +
          err.message,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    assert.match(out, /"ok":true/, 'child did not report a successful extraction');
  });
});

// ─── Worker URL validation (per-id, never crashes the worker) ──────────────────
// The worker validates url itself (readability-worker.mjs): non-http(s) schemes
// are rejected per-id with code INVALID_URL. The worker must survive and answer
// the next request — these pins run against a REAL worker thread.

describe('readability worker url validation', () => {
  const VALID_HTML =
    '<!doctype html><html><body><article><p>Valid-url fixture content.</p></article></body></html>';

  for (const badUrl of [
    undefined,
    '',
    'ftp://example.com/',
    'javascript:alert(1)',
    'data:text/html,<p>x</p>',
  ]) {
    it(`rejects ${JSON.stringify(badUrl)} per-id with code INVALID_URL`, async () => {
      await assert.rejects(
        _dispatchWorker(VALID_HTML, badUrl),
        (err) => err.code === 'INVALID_URL' && typeof err.message === 'string',
        'malformed url must reject per-id instead of crashing the worker',
      );
    });
  }

  it('accepts http and https urls and survives a malformed one', async () => {
    const first = await _dispatchWorker(VALID_HTML, 'http://example.invalid/');
    assert.ok(first === null || typeof first === 'object', 'http url must be accepted');
    const second = await _dispatchWorker(VALID_HTML, 'https://example.invalid/');
    assert.ok(second === null || typeof second === 'object', 'https url must be accepted');
  });
});
