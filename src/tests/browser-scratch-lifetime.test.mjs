// SPDX-License-Identifier: MIT
// Family pin: browser scratch lifetime must equal BROWSER lifetime, not scrape lifetime.
// why: browser-runner.mjs used to delete the per-scrape TMPDIR in its `finally`, but a
// successful scrape parks the browser in the warm pool — the browser keeps writing shared
// memory into that TMPDIR, so the NEXT reuse died with SIGILL ("Creating shared memory in
// /tmp/pagehaul-*/... failed: No such file or directory"). Pinning the one reported reuse
// site would leave the sibling kill paths (TTL sweep, page-count cap, duplicate retire,
// closeWarmPool) reaping nothing, so the family is looped below.
// Mock-free: exercises the real forceKillChromium against real temp dirs on a fake browser
// object — no Chromium launch, no mock.module (Node 24.16 has none).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  forceKillChromium,
  _createSessionScratch,
  _bindSessionScratch,
} from '../lib/browser-lifecycle.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// A browser that closes cleanly. `.process()` is never consulted on the success path —
// only the timeout fallback reads the pid — so a fake here is safe and launches nothing.
function fakeBrowser({ hang = false } = {}) {
  return {
    close: hang
      ? () => new Promise((_) => {}) // never settles → drives the SIGKILL fallback
      : async () => {},
  };
}

// Every warm-pool kill path. Each must route through forceKillChromium, because that is
// the single place the scratch is reaped — a path that closed a browser any other way
// would leak its TMPDIR forever.
const KILL_PATHS = [
  { name: 'TTL sweep interval', file: 'browser-pool.mjs', start: 'setInterval(() => {' },
  {
    name: 'getWarmBrowser — TTL expired',
    file: 'browser-pool.mjs',
    start: 'function getWarmBrowser',
  },
  {
    name: 'getWarmBrowser — page-count cap',
    file: 'browser-pool.mjs',
    start: 'function getWarmBrowser',
  },
  {
    name: 'getWarmBrowser — liveness probe failed',
    file: 'browser-pool.mjs',
    start: 'function getWarmBrowser',
  },
  {
    name: 'returnToPool — TTL 0 disables pooling',
    file: 'browser-pool.mjs',
    start: 'function returnToPool',
  },
  {
    name: 'returnToPool — duplicate engine retire',
    file: 'browser-pool.mjs',
    start: 'function returnToPool',
  },
  { name: 'closeWarmPool — CLI exit', file: 'browser-pool.mjs', start: 'function closeWarmPool' },
];

function _fnSrc(file, start) {
  const full = readFileSync(join(__dirname, '..', 'lib', file), 'utf8');
  const i = full.indexOf(start);
  assert.ok(i > -1, `${start} not found in ${file} — pin needs updating`);
  // Slice to the next top-level `}` at column 0, which closes the function body.
  return full.slice(i, full.indexOf('\n}', i));
}

describe('scratch is reaped when the browser dies, not when the scrape ends', () => {
  it('forceKillChromium removes the bound scratch dir (clean close)', async () => {
    const dir = _createSessionScratch();
    assert.ok(existsSync(dir), 'scratch dir must exist before the browser is killed');
    const browser = fakeBrowser();
    _bindSessionScratch(browser, dir);

    await forceKillChromium(browser);

    assert.strictEqual(
      existsSync(dir),
      false,
      'scratch outlived its browser — Chromium reuses this TMPDIR while warm-pooled',
    );
  });

  it('forceKillChromium removes the bound scratch dir (close hangs → SIGKILL path)', async () => {
    // The timeout fallback is a distinct exit path; if the reap only lives in the
    // graceful branch, an unresponsive Chromium leaks its TMPDIR.
    const dir = _createSessionScratch();
    const browser = fakeBrowser({ hang: true });
    _bindSessionScratch(browser, dir);

    await forceKillChromium(browser, 10);

    assert.strictEqual(existsSync(dir), false, 'SIGKILL fallback must reap the scratch too');
  });

  it('an unbound browser is not an error (CDP and session browsers have no scratch)', async () => {
    await assert.doesNotReject(() => forceKillChromium(fakeBrowser()));
  });

  it('a second concurrent close does not double-reap or throw', async () => {
    const dir = _createSessionScratch();
    const browser = fakeBrowser({ hang: true });
    _bindSessionScratch(browser, dir);

    await Promise.allSettled([forceKillChromium(browser, 10), forceKillChromium(browser, 10)]);

    assert.strictEqual(existsSync(dir), false, 'scratch leaked across a double close');
  });
});

describe('family: every warm-pool kill path routes through the reaper', () => {
  for (const { name, file, start } of KILL_PATHS) {
    it(`${name} calls forceKillChromium`, () => {
      assert.match(
        _fnSrc(file, start),
        /forceKillChromium\(/,
        `${name} must kill via forceKillChromium — it is the only place the scratch is reaped`,
      );
    });
  }

  // The KILL_PATHS family above covers the WARM pool only, and that is deliberate — but
  // the batch pool in browser-pool.mjs is a separate browser-death path that closes via
  // `_poolBrowser.close()` without touching forceKillChromium. It is exempt because it
  // never binds a scratch (only browser-runner.mjs does), so there is nothing to reap.
  //
  // Without this pin, that exemption is an assumption: someone could add a
  // _bindSessionScratch call to the batch pool, leaving a TMPDIR with no reaper, and the
  // family loop above would stay green because it never looks at those functions.
  // Pin the EXEMPTION BASIS, not just the exemption: both halves must hold.
  it('the batch pool is exempt only because it never binds a scratch', () => {
    const poolSrc = readFileSync(join(__dirname, '..', 'lib', 'browser-pool.mjs'), 'utf8');

    assert.doesNotMatch(
      poolSrc,
      /_bindSessionScratch/,
      'browser-pool.mjs now binds a scratch — the batch pool MUST be added to KILL_PATHS and its close routed through forceKillChromium, or that TMPDIR leaks forever',
    );

    // The bind must still exist in exactly one place, so "the batch pool has no scratch"
    // stays true by construction rather than by accident of a deleted call.
    const runnerSrc = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');
    assert.match(
      runnerSrc,
      /_bindSessionScratch\(browser, scratchDir\)/,
      'the scratch bind moved — verify the batch pool is still the only path without one',
    );
  });
});

describe('the runner must not reap a scratch its pooled browser is still using', () => {
  const src = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');

  it('binds the scratch to the browser at launch', () => {
    const launchIdx = src.indexOf('browser = await engine.launch()');
    const bindIdx = src.indexOf('_bindSessionScratch(browser, scratchDir)');
    assert.ok(launchIdx > -1, 'launch site not found — pin needs updating');
    assert.ok(bindIdx > -1, 'scratch is never bound to the browser, so it can never be reaped');
    assert.ok(bindIdx > launchIdx, 'bind must follow launch — the browser does not exist before');
  });

  it('gates the finally-block cleanup on NOT having pooled', () => {
    // The regression shape: an unconditional _cleanupSessionScratch(scratchDir) in the
    // finally deletes the TMPDIR out from under a warm-pooled browser.
    assert.match(
      src,
      /if \(!pooled\) _cleanupSessionScratch\(scratchDir\)/,
      'runner must skip scratch cleanup when the browser went to the warm pool',
    );
    assert.doesNotMatch(
      src,
      /^\s*_cleanupSessionScratch\(scratchDir\);$/m,
      'unconditional scratch cleanup in the finally — this is the original bug',
    );
  });
});
