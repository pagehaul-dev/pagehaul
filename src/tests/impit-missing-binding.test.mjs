// SPDX-License-Identifier: MIT
// why: impit has no Android prebuild (impit's own node-test.yaml matrix has 8
// targets, zero Android). A static `import { Impit } from 'impit'` turned that
// into a process-wide startup failure — all three entry points died at module
// load with a raw stack, and `--version` printed no [CODE] and exited 1
// (measured 2026-10-11). The family loop is all five CLI/process shapes, not the
// reported call-site. Mock-free by necessity: `mock.module('impit', {exports})`
// is forbidden (bare-specifier-mock.test.mjs scans for that shape and goes RED).

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// why: makes `require('impit')` throw the real wrapper error on x86_64 — this is
// impit's FIRST requireNative() branch (impit/index.js:64), ahead of the platform
// check, so it reproduces the Termux shape on normal CI without a mock.
// Set at module scope because Harness B's in-process `await import('../lib/fetch.mjs')`
// must observe it. It cannot leak to sibling files: `node --test` isolates each test
// file in its own child process. `after()` restores it for the in-file case.
const PROBE = '/nonexistent/pagehaul-probe.node';
process.env.NAPI_RS_NATIVE_LIBRARY_PATH = PROBE;
after(() => {
  delete process.env.NAPI_RS_NATIVE_LIBRARY_PATH;
});

// why: two DIFFERENT assertion shapes, and conflating them is what made an earlier
// draft of this pin permanently RED.
//  - the three CLI-info cases reach a POSITIVE response after the fix (`pagehaul v…`,
//    help text) — so they assert `match`.
//  - MCP and HTTP have NO coded response to assert: measured 2026-10-11, a healthy
//    `lib/mcp.mjs` fed empty stdin prints NOTHING and exits 0, and a healthy
//    `serve.mjs` prints `server v… listening on …` and then stays up, so the only
//    observable across a spawn boundary is the banner. Neither emits `[CODE]` or
//    `Suggestion:`. Asserting a coded response there is RED before the fix AND
//    after it — the task could never go GREEN. These assert only that the process
//    did NOT die at module load.
// The shared, load-bearing predicate is `notFatal`: no case may print a bare
// uncoded failure. The two texts are measured, not guessed — impit's loader
// prints "impit couldn't load native bindings" (its own message), and Node
// prefixes the uncaught module-load throw with `index.wrapper.js:7\n throw new
// Error(`. A bare "Fatal: Error:" is pagehaul's OTHER shape and would miss
// both.
const FATAL = /couldn't load native bindings|index\.wrapper\.js:\d+/;
const CASES = [
  {
    name: 'CLI --version',
    cmd: ['scrape.mjs', ['--version']],
    match: /pagehaul v\d/,
    notFatal: FATAL,
  },
  {
    name: 'CLI --help',
    cmd: ['scrape.mjs', ['--help']],
    match: /usage|Usage|COMMANDS|scrape/i,
    notFatal: FATAL,
  },
  {
    name: 'CLI bare',
    cmd: ['scrape.mjs', []],
    match: /usage|Usage|COMMANDS|scrape/i,
    notFatal: FATAL,
  },
  {
    name: 'MCP',
    cmd: ['lib/mcp.mjs', []],
    stdin: '',
    match: null, // healthy MCP + EOF prints nothing — see the why above
    notFatal: FATAL,
  },
  {
    name: 'HTTP',
    cmd: ['serve.mjs', ['--port=0']],
    match: /listening on/, // healthy startup banner, no coded error exists
    notFatal: FATAL,
  },
];

// why: spawn, not exec — needs a separate process (a static import failure is
// process-wide) and needs stdin closed for the MCP EOF case. `stdio: ['pipe',
// 'pipe', 'pipe']` keeps stdout/stderr separable so a coded error on the right
// stream is distinguishable from a crash dump on the wrong one.
// why .flat(): CASES encodes argv as [script, argsArray]. Handing that nested
// shape straight to spawn() stringifies the inner array — Array.prototype.toString
// joins with a comma, so ['--version'] happens to become "--version" and works by
// accident, while [] becomes "" and is passed as a real empty-string argument.
// That made `CLI bare` take the scrape path (args.length 1) and print config
// banners + a coded [SSRF_BLOCKED] instead of usage. Flat() makes the shape mean
// what it looks like it means for every case, not just the single-element ones.
function run(argv, { stdin = '', keepAliveMs = 0 } = {}) {
  const child = spawn(process.execPath, argv.flat(), {
    cwd: SRC,
    env: { ...process.env, NAPI_RS_NATIVE_LIBRARY_PATH: PROBE },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const out = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => {
    out.stdout += d;
  });
  child.stderr.on('data', (d) => {
    out.stderr += d;
  });
  // why: name the combined stream at the call site and bind it to a stable
  // property, so `notFatal` can never test `undefined` (which coerces to the
  // string "undefined" and matches no regex — a vacuous pass). Each case
  // asserts the accessor really returned a string before using it.
  const combined = () => out.stdout + out.stderr;
  if (stdin) child.stdin.write(stdin);
  child.stdin.end();

  // why: 'close', NOT 'exit' — 'exit' fires when the process ends, which can
  // precede the stdio 'data' events that carry the crash dump. Reading the
  // buffers after 'exit' alone is a race: the MCP case passed vacuously for a
  // full run because the stack trace had not been delivered yet. 'close' is
  // emitted only after the stdout/stderr streams have been closed and drained.
  const exited = new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal }));
  });

  // why: serve.mjs starts a server and never exits, so a case that must be
  // killed needs a timer that fires only if the process outlives the banner
  // wait. Every other case exits on its own and is never killed.
  let killTimer = null;
  if (keepAliveMs > 0) {
    killTimer = setTimeout(() => child.kill('SIGKILL'), keepAliveMs);
  }

  return { child, combined, exited, done: () => clearTimeout(killTimer) };
}

// Harness A — the sibling family: five CLI/process shapes.
describe('impit missing native binding — entry points survive module load', () => {
  for (const c of CASES) {
    const keepAlive = c.name === 'HTTP' ? 8000 : 0;
    it(`${c.name} does not die at module load${c.match ? ' and prints its normal output' : ''}`, async () => {
      const r = run(c.cmd, { stdin: c.stdin ?? '', keepAliveMs: keepAlive });
      try {
        if (keepAlive > 0) {
          // HTTP: wait for the banner (or the kill timer) instead of a fixed sleep.
          const banner = new Promise((resolve) => {
            const t = setInterval(() => {
              if (/listening on/.test(r.combined())) {
                clearInterval(t);
                resolve(true);
              }
            }, 25);
            setTimeout(() => {
              clearInterval(t);
              resolve(false);
            }, keepAlive);
          });
          assert.ok(await banner, 'HTTP never printed a startup banner');
          r.child.kill('SIGKILL');
        }
        const exit = await r.exited;

        const out = r.combined();
        // why: a rename of `combined()` would leave `out` undefined, and
        // `/Fatal:/.test(undefined)` coerces to the string "undefined" and
        // matches nothing — every case would pass without reading any output.
        assert.equal(typeof out, 'string', `${c.name} captured no output stream`);

        assert.ok(
          !c.notFatal.test(out),
          `${c.name} printed a bare uncoded failure:\n${out.slice(-800)}`,
        );
        if (c.match) {
          assert.match(out, c.match, `${c.name} printed no normal output`);
        }
        if (keepAlive === 0) {
          // why: the pre-fix shape is exit 1 with a raw stack; the post-fix
          // shape is exit 0. Asserting only "not killed by a signal" would pass
          // on both. The CLI-info trio (--version/--help/bare) exits 0 when
          // healthy; MCP exits 0 on EOF. So 0 is the right expectation here.
          assert.equal(
            exit.code,
            0,
            `${c.name} exited with code ${exit.code}:\n${out.slice(-500)}`,
          );
        }
      } finally {
        r.done();
        if (keepAlive > 0 && r.child.exitCode === null && r.child.signalCode === null) {
          r.child.kill('SIGKILL');
        }
      }
    });
  }
});

// Harness B — in-process. A spawned child's return value is not observable in
// the parent, so the null-client contract is asserted here.
describe('impit missing native binding — fetch.mjs loads and falls through', () => {
  it('the static import of impit is gone — fetch.mjs loads under a broken binding', async () => {
    const mod = await import('../lib/fetch.mjs');
    assert.equal(typeof mod._getImpitClient, 'function', '_getImpitClient must still be exported');
    const client = await mod._getImpitClient({ browser: 'chrome' });
    assert.equal(client, null, 'a failed impit load must yield null, not a throw');
  });

  it('the tier-0 path falls through to tier 1 on a null client', async () => {
    const mod = await import('../lib/fetch.mjs');
    // why: assert on the FAILURE SHAPE, not on content. Tier 0 must not throw a
    // binding error; it must hand off to tier 1, which then fails for a network
    // reason (or succeeds). A binding leak surfaces as a message about native
    // bindings; any network-shaped error proves the fall-through happened.
    // why: a purely negative assertion is vacuous — if the fall-through returned
    // null/undefined, the test would pass while tier 1 never ran. The positive
    // proof is that tier 1's resolveAndPin rejects 127.0.0.1:9 with SSRF_BLOCKED,
    // a code ONLY tier 1 produces (fetch.mjs:728). This also pins the exact
    // error shape so a silent `return null` mutation goes RED.
    let err = null;
    try {
      await mod.fetchUltraLight('http://127.0.0.1:9/nope', {
        timeout: 3000,
        skipThrottle: true,
        _jar: new Map(),
      });
    } catch (e) {
      err = e;
    }
    assert.ok(
      err !== null,
      'tier 0 resolved without error against 127.0.0.1:9 — the fall-through is not actually fetching',
    );
    const msg = String(err?.message || '');
    assert.ok(
      !/native binding|NODE_MODULE_VERSION|was compiled against a different Node|impit couldn't load/i.test(
        msg,
      ),
      `tier 0 leaked the binding failure instead of falling through: ${msg.slice(0, 300)}`,
    );
    assert.equal(
      err.code,
      'SSRF_BLOCKED',
      `expected tier-1 SSRF_BLOCKED proving fall-through ran, got code ${err.code}: ${msg.slice(0, 200)}`,
    );
  });

  // why: a module that throws during evaluation is NOT retained in Node's require
  // cache (measured 2026-10-12: 4 failed requires entered the factory 4 times), so
  // without the latch every tier-0 request re-resolves impit and re-throws. The
  // delta is asserted, not the absolute count, because Harness B's earlier tests
  // already loaded impit in this same process — counting from zero would depend on
  // test order. If the latch's early-return is deleted, the count climbs by 6 here.
  it('a failed impit load is latched, not retried per request', async () => {
    const lazy = await import('../lib/lazy-deps.mjs');
    const mod = await import('../lib/fetch.mjs');

    await mod._getImpitClient({ browser: 'chrome' });
    const before = lazy._getImpitLoadCount();
    assert.ok(before >= 1, `expected at least one real load attempt, got ${before}`);

    for (let i = 0; i < 6; i++) {
      await mod._getImpitClient({ browser: 'chrome' });
      await mod._getImpitClient({ browser: 'firefox' });
    }
    assert.equal(
      lazy._getImpitLoadCount(),
      before,
      'impit load is not latched — every tier-0 request re-resolves the broken module',
    );
  });
});
