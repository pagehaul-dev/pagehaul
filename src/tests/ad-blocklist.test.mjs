// SPDX-License-Identifier: MIT
// @ts-check
/**
 * isTrackerDomain — termination and suffix semantics.
 *
 * why this file exists: the module had NO test at all, and its parent-suffix
 * loop never reassigned the string it sliced. `idx` was re-read from the
 * shortened `suffix` but applied to the untouched `h`, so it converged on a
 * fixed point instead of reaching -1. Every host with 3+ labels that is not
 * itself a list entry and does not hit on its first parent spun forever:
 * `www.example.co.uk`, `cdn.eu.jquery.com`, `127.0.0.1`. Reached in production
 * from setupSsrfRoute's per-request handler in browser-extract.mjs, where one
 * such host pins a core and `page.goto` never resolves.
 *
 * Why a worker, not a plain in-process call: a non-terminating loop here never
 * yields, so a `setTimeout` watchdog on this thread would never fire — the
 * watchdog has to live on a thread the spin cannot block. The worker is what
 * makes "terminates" assertable at all; a plain `await isTrackerDomain(x)` in a
 * spinning state is indistinguishable from a slow machine, and the failure mode
 * is a hung suite rather than a red test.
 *
 * Why CASES is one array, not several tests: the family rule. The defect is a
 * property of the shape of the host, so the coverage has to sweep the whole
 * shape family — 2-label, 3-label, 4-label, 5-label, no dot, leading `www.`,
 * and the suffix path at first-parent and deeper-parent depth — rather than
 * the one call site that happened to be reported. A test that only pins
 * `127.0.0.1` would pass against the old bug for every production host.
 *
 * No mock.module: unavailable below Node 24.17, and this family must run on
 * both Node populations.
 */

import { test } from 'node:test';
import assert from 'node:assert';
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const AD_BLOCKLIST = resolve(__dirname, '..', 'lib', 'ad-blocklist.mjs');

// Each verdict is the real list's answer for the host beside it, read from
// ad-blocklist.json rather than assumed — a case whose expectation is wrong
// would otherwise make the mutation proof lie. `doubleclick.net` and
// `adservice.google.com` are in the list; `example.com` and the TLD `co` are
// not, which is what makes the suffix path the only way some of these can
// return true. The last test in this file fails if either fact stops holding.
const CASES = [
  // host, expected, why this shape is in the family
  ['example.com', false, '2-label miss — the shape that always terminated'],
  ['ab.cd', false, '2-label miss, single-char first label'],
  ['a.bc', false, '2-label miss, single-char first label'],
  ['localhost', false, 'no dot at all'],
  ['a.b.co', false, '3-label miss — the originally reported shape'],
  ['x.y.z', false, '3-label miss, all single-char labels'],
  ['abc.def.ghi', false, '3-label miss, no single-char label anywhere'],
  ['www.example.co.uk', false, '4-label miss — ordinary production hostname'],
  ['sub.domain.example.com', false, '4-label miss'],
  ['cdn.eu.jquery.com', false, '4-label miss'],
  ['127.0.0.1', false, '4-label IP literal'],
  ['10.0.0.1', false, '4-label IP literal'],
  ['a.b.c.d.e', false, '5-label miss'],
  // Suffix path must still work — these are the only cases that prove the fix
  // did not flatten the matcher into an exact-match lookup.
  ['doubleclick.net', true, 'exact list hit'],
  ['a.doubleclick.net', true, '3-label, hit on the FIRST parent'],
  ['deep.sub.doubleclick.net', true, '4-label, hit on a DEEPER parent'],
  ['www.doubleclick.net', true, 'leading www. stripped, then exact hit'],
  ['adservice.google.com', true, 'exact list hit'],
];

// Generous, because this asserts termination and not speed. A correct call is a
// few Set.has lookups; a spinning one never returns at any budget. The margin
// exists only so a loaded parallel run cannot produce a false red.
const WATCHDOG_MS = 15000;

// Runs the whole family on a worker thread and reports what came back.
//
// `ok: false` means the worker could not finish every case in the budget —
// i.e. the module did not terminate. That is the assertion the old bug fails,
// and it is only expressible off-thread (see the header).
function runFamilyInWorker(cases) {
  return new Promise((resolvePromise) => {
    const worker = new Worker(
      `
      import { parentPort } from 'node:worker_threads';
      import { isTrackerDomain } from ${JSON.stringify(AD_BLOCKLIST)};
      const out = [];
      try {
        for (const host of ${JSON.stringify(cases.map((c) => c[0]))}) {
          // A spin here never returns, so the loop below never advances. That
          // is the point: the parent thread is the only thing that can notice.
          out.push([host, await isTrackerDomain(host)]);
        }
        parentPort.postMessage({ done: true, out });
      } catch (err) {
        parentPort.postMessage({ done: false, error: String((err && err.message) || err) });
      }
      `,
      { eval: true },
    );

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Always tear the worker down. A spinning one ignores a graceful close, so
      // terminate() is the only path that works on the failing arm — and this
      // is also why an orphaned worker must never be left to keep the event
      // loop alive after a red.
      worker.terminate().catch(() => {});
      resolvePromise(value);
    };

    const timer = setTimeout(() => finish({ done: false, error: 'timeout' }), WATCHDOG_MS);
    worker.on('message', (msg) => finish(msg));
    worker.on('error', (err) =>
      finish({ done: false, error: String((err && err.message) || err) }),
    );
    worker.on('exit', (code) =>
      finish({ done: false, error: `worker exited early with code ${code}` }),
    );
  });
}

test('isTrackerDomain returns a verdict for every host shape (terminates)', async () => {
  const result = await runFamilyInWorker(CASES);

  assert.strictEqual(
    result.done,
    true,
    result.error === 'timeout'
      ? `isTrackerDomain did not terminate within ${WATCHDOG_MS}ms on at least one host ` +
          `shape — the suffix loop is not advancing the string it slices. ` +
          `Cases are in source order: ${CASES.map((c) => c[0]).join(', ')}`
      : `isTrackerDomain failed to complete the family: ${result.error}`,
  );

  // Re-derive the family from the worker's own answers, so a mismatch names the
  // host rather than an index into an array.
  const actual = new Map(result.out);
  const wrong = CASES.filter(([host, expected]) => actual.get(host) !== expected).map(
    ([host, expected]) => `${host}: expected ${expected}, got ${actual.get(host)}`,
  );
  assert.deepStrictEqual(wrong, [], `suffix matching changed:\n  ${wrong.join('\n  ')}`);
});

test('isTrackerDomain strips leading www. before matching', async () => {
  // Separate from the family so the behaviour has a name, but it is the same
  // module and the same call — no mock, no second implementation.
  const result = await runFamilyInWorker([['www.doubleclick.net', true]]);
  assert.strictEqual(result.done, true, `did not terminate: ${result.error}`);
  assert.strictEqual(result.out[0][1], true, 'www.doubleclick.net should match doubleclick.net');
});

test('the shipped blocklist is non-empty and contains the fixtures this test pins', () => {
  // Guards the expectations themselves. If `scripts/build-blocklist.mjs` is
  // re-run against different sources and drops doubleclick.net, the two tests
  // above fail for a reason that has nothing to do with the loop, and the
  // mutation proof would credit a fix that changed nothing.
  const list = JSON.parse(
    readFileSync(resolve(__dirname, '..', 'lib', 'ad-blocklist.json'), 'utf8'),
  );
  for (const entry of ['doubleclick.net', 'adservice.google.com']) {
    assert.ok(
      list.includes(entry),
      `ad-blocklist.json no longer contains ${entry} — the fixtures are stale`,
    );
  }
  for (const entry of ['example.com', 'co']) {
    assert.ok(
      !list.includes(entry),
      `ad-blocklist.json now contains ${entry} — a "miss" fixture is stale and this test would pass for the wrong reason`,
    );
  }
});
