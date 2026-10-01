// SPDX-License-Identifier: MIT
// @ts-check
/**
 * isTrackerDomain — termination, suffix semantics, and the loader's state family.
 *
 * Why the fixtures moved to a temp file: pagehaul no longer ships a domain list.
 * The expectations below used to be read out of the bundled `ad-blocklist.json`,
 * which is gone. They are now read out of a hosts file this test writes itself,
 * so the expectations and the data under them cannot drift apart.
 *
 * Why a worker, not a plain in-process call: the non-terminating loop this file
 * was born to pin never yields, so a `setTimeout` watchdog on this thread would
 * never fire — the watchdog has to live on a thread the spin cannot block. A
 * plain `await isTrackerDomain(x)` in a spinning state is indistinguishable from a
 * slow machine, and the failure mode is a hung suite rather than a red test.
 *
 * Why CASES is one array: the family rule. The defect is a property of the SHAPE
 * of the host, so coverage sweeps the whole shape family — 2-label through
 * 5-label, no dot, leading `www.`, and the suffix path at first-parent and deeper
 * depth — rather than the one call site that happened to be reported.
 *
 * No mock.module: unavailable below Node 24.17, and this family must run on both
 * Node populations.
 */

import { test, describe, after } from 'node:test';
import assert from 'node:assert';
import { Worker } from 'node:worker_threads';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const AD_BLOCKLIST = resolve(__dirname, '..', 'lib', 'ad-blocklist.mjs');

const TMP = mkdtempSync(join(tmpdir(), 'pagehaul-blocklist-'));

/**
 * Write a hosts-format fixture and return its path.
 * @param {string} name
 * @param {string} body
 * @returns {string}
 */
function fixture(name, body) {
  const p = join(TMP, name);
  writeFileSync(p, body, 'utf8');
  return p;
}

// Two oversize shapes, and the distinction is load-bearing — see OVERLONG.
//  - one 300-char LABEL: rejected by the per-label `[a-z0-9-]{0,61}` in the regex
//  - many 60-char LABELS (369 chars total): every label is legal, so ONLY the
//    253-octet DNS cap rejects it. Without OVERLONG this whole file is blind to
//    that cap, and removing it changes nothing — which is exactly what the first
//    mutation run reported.
const OVERLONG = Array.from({ length: 6 }, () => 'a'.repeat(60)).join('.') + '.com';

// A fixture that exercises every line shape the parser must handle at once:
// comments, a `!` title line, hosts-format pairs, a bare hostname, both oversize
// shapes, a malformed entry, a single-label entry, and the tracker fixtures.
const GOOD = fixture(
  'hosts-good',
  [
    '# a comment line',
    '! another comment style',
    '',
    '0.0.0.0 doubleclick.net',
    '0.0.0.0 adservice.google.com',
    '127.0.0.1 localhost',
    'localhost',
    '0.0.0.0 bad_label.example.com',
    `0.0.0.0 ${'x'.repeat(300)}.example.com`,
    `0.0.0.0 ${OVERLONG}`,
    '0.0.0.0 tracker.test',
  ].join('\n'),
);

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
  // Suffix path must still work — these prove the fix did not flatten the matcher
  // into an exact-match lookup.
  ['doubleclick.net', true, 'exact list hit'],
  ['a.doubleclick.net', true, '3-label, hit on the FIRST parent'],
  ['deep.sub.doubleclick.net', true, '4-label, hit on a DEEPER parent'],
  ['www.doubleclick.net', true, 'leading www. stripped, then exact hit'],
  ['adservice.google.com', true, 'exact list hit'],
];

// Generous, because this asserts termination and not speed. A correct call is a
// few Set.has lookups; a spinning one never returns at any budget.
const WATCHDOG_MS = 15000;

/**
 * Runs cases on a worker thread with a given blocklist configuration.
 * `ok: false` means the worker could not finish — i.e. the module did not
 * terminate. That assertion is only expressible off-thread (see the header).
 * @param {Array<[string, boolean, string]>} cases
 * @param {{file?: string, disable?: boolean}} env
 */
function runFamilyInWorker(cases, env = {}) {
  return new Promise((resolvePromise) => {
    const worker = new Worker(
      `
      import { parentPort } from 'node:worker_threads';
      // Env must be set BEFORE the module is imported: the loader reads
      // PAGEHAUL_BLOCKLIST_FILE per call, but never at a point where a change
      // after import would be missed.
      process.env.PAGEHAUL_BLOCKLIST_FILE = ${JSON.stringify(env.file ?? '')};
      if (${env.disable ? 'true' : 'false'}) process.env.PAGEHAUL_AD_BLOCK_DISABLE = '1';
      const { isTrackerDomain } = await import(${JSON.stringify(AD_BLOCKLIST)});
      const out = [];
      try {
        for (const host of ${JSON.stringify(cases.map((c) => c[0]))}) {
          // A spin here never returns, so the loop below never advances.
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
      // terminate() is the only path that works on the failing arm — and an
      // orphaned worker must never keep the event loop alive after a red.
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
  const result = await runFamilyInWorker(CASES, { file: GOOD });

  assert.strictEqual(
    result.done,
    true,
    result.error === 'timeout'
      ? `isTrackerDomain did not terminate within ${WATCHDOG_MS}ms on at least one host ` +
          `shape — the suffix loop is not advancing the string it slices. ` +
          `Cases are in source order: ${CASES.map((c) => c[0]).join(', ')}`
      : `isTrackerDomain failed to complete the family: ${result.error}`,
  );

  // Re-derive from the worker's own answers, so a mismatch names the host rather
  // than an index into an array.
  const actual = new Map(result.out);
  const wrong = CASES.filter(([host, expected]) => actual.get(host) !== expected).map(
    ([host, expected]) => `${host}: expected ${expected}, got ${actual.get(host)}`,
  );
  assert.deepStrictEqual(wrong, [], `suffix matching changed:\n  ${wrong.join('\n  ')}`);
});

test('isTrackerDomain strips leading www. before matching', async () => {
  // Separate from the family so the behaviour has a name, but it is the same
  // module and the same call — no mock, no second implementation.
  const result = await runFamilyInWorker([['www.doubleclick.net', true]], { file: GOOD });
  assert.strictEqual(result.done, true, `did not terminate: ${result.error}`);
  assert.strictEqual(result.out[0][1], true, 'www.doubleclick.net should match doubleclick.net');
});

test('the fixture the expectations are written against still contains them', () => {
  // Guards the expectations themselves. If the fixture above is edited and loses
  // doubleclick.net, the two tests above fail for a reason that has nothing to do
  // with the loop, and the mutation proof would credit a fix that changed nothing.
  //
  // Compared as PARSED LIST ENTRIES, not as raw substrings: the fixture
  // deliberately contains `bad_label.example.com`, and a substring check for the
  // miss fixture `example.com` matches inside it. That mistake reported a stale
  // fixture on a perfectly fresh one.
  const entries = new Set(
    readFileSync(GOOD, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'))
      .map((l) => l.split(/\s+/).pop()),
  );

  for (const entry of ['doubleclick.net', 'adservice.google.com', 'tracker.test']) {
    assert.ok(entries.has(entry), `the fixture no longer lists ${entry} — the fixtures are stale`);
  }
  for (const entry of ['example.com', 'co', 'sub.domain.example.com']) {
    assert.ok(!entries.has(entry), `the fixture now lists ${entry} — a "miss" fixture is stale`);
  }
});

describe('the loader absorbs every configuration state', () => {
  /**
   * Import the module fresh with a given env, and report what the loader did.
   * Runs in-process: the loader is keyed on configuration, so each env yields a
   * distinct cache entry and no worker is needed to isolate it.
   * @param {{file?: string, disable?: boolean}} env
   */
  async function probe(env) {
    if (env.disable) process.env.PAGEHAUL_AD_BLOCK_DISABLE = '1';
    else delete process.env.PAGEHAUL_AD_BLOCK_DISABLE;
    if (env.file === undefined) delete process.env.PAGEHAUL_BLOCKLIST_FILE;
    else process.env.PAGEHAUL_BLOCKLIST_FILE = env.file;

    // Fresh module instance so no state leaks between cases.
    const mod = await import(`${AD_BLOCKLIST}?t=${encodeURIComponent(String(env.file ?? 'off'))}`);
    return {
      hit: await mod.isTrackerDomain('doubleclick.net'),
      miss: await mod.isTrackerDomain('example.com'),
      localhost: await mod.isTrackerDomain('localhost'),
    };
  }

  const origFile = process.env.PAGEHAUL_BLOCKLIST_FILE;
  const origDisable = process.env.PAGEHAUL_AD_BLOCK_DISABLE;

  // why loop: this is the WHOLE state family the loader can meet. Every entry must
  // answer without throwing — the caller at browser-extract.mjs:47 turns ANY throw
  // into route.abort('blockedbyclient') on every intercepted request, i.e. a blank
  // page. "Does not throw" is the load-bearing assertion, not the verdict.
  const STATES = [
    ['unset', {}, { hit: false, miss: false }],
    ['disabled', { disable: true, file: GOOD }, { hit: false, miss: false }],
    ['valid file', { file: GOOD }, { hit: true, miss: false }],
    ['missing file', { file: join(TMP, 'does-not-exist') }, { hit: false, miss: false }],
    ['directory instead of a file', { file: TMP }, { hit: false, miss: false }],
    ['empty file', { file: fixture('empty', '') }, { hit: false, miss: false }],
    [
      'corrupt / binary file',
      { file: fixture('corrupt', '  not hosts at all\nÿÿÿ') },
      { hit: false, miss: false },
    ],
  ];

  for (const [label, env, expected] of STATES) {
    test(`${label} answers without throwing`, async () => {
      const r = await probe(env);
      assert.equal(r.hit, expected.hit, `${label}: doubleclick.net`);
      assert.equal(r.miss, expected.miss, `${label}: example.com`);
    });
  }

  test('a bad list never blocks localhost', async () => {
    // why separately: a hosts file legitimately contains `127.0.0.1 localhost`.
    // Admitting the single label would make isTrackerDomain('localhost') true, and
    // the browser-tier route handler would abort every request to the user's own
    // machine. This is the over-block the domain regex exists to prevent.
    for (const env of [{ file: GOOD }, {}, { file: join(TMP, 'does-not-exist') }]) {
      const r = await probe(env);
      assert.equal(r.localhost, false, 'localhost must never be blocked');
    }
  });

  test('rejects malformed and oversized entries', async () => {
    // Set the env HERE, not by relying on the previous test's leftovers — a stale
    // PAGEHAUL_BLOCKLIST_FILE from an earlier case makes every entry look absent,
    // which is the same red as a parser that rejects everything.
    delete process.env.PAGEHAUL_AD_BLOCK_DISABLE;
    process.env.PAGEHAUL_BLOCKLIST_FILE = GOOD;
    const mod = await import(`${AD_BLOCKLIST}?t=malformed`);
    // bad_label (underscore), the 300-char LABEL and the 369-char MANY-LABEL name
    // must all be absent; tracker.test is present.
    assert.equal(await mod.isTrackerDomain('bad_label.example.com'), false, 'underscore accepted');
    assert.equal(await mod.isTrackerDomain(`${'x'.repeat(300)}.example.com`), false, 'oversized');
    // why this one is separate: it is the ONLY assertion covering the 253-octet cap.
    // The 300-char label above is already rejected by the per-label regex, so it
    // passes whether or not the cap exists.
    assert.equal(await mod.isTrackerDomain(OVERLONG), false, '253-octet cap not enforced');
    assert.equal(await mod.isTrackerDomain('tracker.test'), true, 'valid entry missing');
  });

  test('the unreadable-file warning never leaks URL credentials', async () => {
    // why: found by the redaction source-scan pin during this task's own blast
    // radius — it flagged `_warnOnce`'s `${msg}` sink. The pin was right and the
    // code was wrong: redacting the PATH argument left `err.message`, which quotes
    // the very same path, leaking it one clause later.
    //
    // This is the behavioural arm of that fix. The source scan can only see the
    // shape of the sink; it cannot tell that a plain filesystem path must survive
    // redaction intact or the warning becomes useless. Asserting both halves is
    // what makes the sink-level redaction correct rather than merely present.
    const SECRET_URL = 'https://operator:hunter2@lists.example/hosts?token=SECRET';
    const mod = await import(`${AD_BLOCKLIST}?t=warn-leak`);

    const written = [];
    const realWrite = process.stderr.write;
    process.stderr.write = (chunk) => {
      written.push(String(chunk));
      return true;
    };
    try {
      delete process.env.PAGEHAUL_AD_BLOCK_DISABLE;
      process.env.PAGEHAUL_BLOCKLIST_FILE = SECRET_URL;
      await mod.isTrackerDomain('doubleclick.net');
    } finally {
      process.stderr.write = realWrite;
    }

    const out = written.join('');
    assert.ok(out.includes('pagehaul: blocklist'), `no warning was emitted: ${out}`);
    assert.ok(!out.includes('hunter2'), `userinfo leaked: ${out}`);
    assert.ok(!out.includes('token=SECRET'), `query string leaked: ${out}`);
    // The redaction must not be so aggressive that it erases the diagnosis.
    assert.ok(out.includes('lists.example'), `the warning lost the host it needs: ${out}`);
  });

  after(() => {
    if (origFile) process.env.PAGEHAUL_BLOCKLIST_FILE = origFile;
    else delete process.env.PAGEHAUL_BLOCKLIST_FILE;
    if (origDisable) process.env.PAGEHAUL_AD_BLOCK_DISABLE = origDisable;
    else delete process.env.PAGEHAUL_AD_BLOCK_DISABLE;
  });
});
