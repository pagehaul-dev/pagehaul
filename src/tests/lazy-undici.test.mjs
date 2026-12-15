// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { buildProxyFetchOpts } from '../lib/fetch.mjs';

// why this pin: `undici` was loaded at IMPORT time by TWO sites in fetch.mjs, not one —
// a static `import { Agent } from 'undici'` at the top, and a top-level
// `require('undici')` for `ProxyAgent` guarded by try/catch. Together they pulled 110 of
// the 144 modules a plain `import('./lib/fetch.mjs')` loads, and charged `pagehaul --version`
// (and every unpinned fetch) ~26MB for a dispatcher only the pinned and proxy paths use.
//
// FIXING ONE SITE IS NOT THE FIX. The plan named only the static import, which would have
// satisfied its letter and delivered nothing — the top-level require loads the identical
// 110 modules. This pin asserts on the module GRAPH after the import, so it covers both
// sites and any third one that creeps back, without naming which source line is at fault.
//
// FAMILY: the two eager sites are siblings and the claim covers both automatically — if
// either returns, undici re-enters require.cache and this goes RED. That is the family rule
// applied at the only chokepoint that sees every load route.

// Measured spread on this box (WSL2, Node 25.0.0), import RSS delta in MB:
//   pre-fix  (HEAD):  48.9 50.0 49.2 53.9 55.9   n=5
//   post-fix (fixed): 17.0 18.2 18.3 18.6 28.4   n=5
// The worst post-fix sample and the best pre-fix sample are 20MB apart, so 38MB sits
// roughly 10MB clear of each side. RSS is asserted as a SECONDARY check only — it is
// genuinely noisy (that 28.4 is real drift, not a broken run). The primary assertion below
// is a module-graph count, which cannot flake. Do not tighten 38 toward the post-fix
// samples; that is how a wall-clock pin dies under parallel `node --test` load.

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib');
const FETCH_URL = pathToFileURL(path.join(LIB, 'fetch.mjs')).href;
const RSS_CEILING_MB = 38;

/**
 * One fresh process per exercise: import, count, then run ONE path and count again.
 *
 * A child is required, not an in-process check: this test file imports fetch.mjs itself,
 * so anything undici-loaded here is already paid and every delta below is meaningless.
 *
 * ONE PATH PER PROCESS is load-bearing, and it is not a style choice. A "0 at import,
 * >0 after use" pair is only observable in a process that has not already paid the load.
 * Two versions of this file got that wrong and the mutation harness caught both: first by
 * asserting "modules went up" twice in-process, where the second arm could never pass
 * because the first had already loaded undici; then by walking BOTH control paths in one
 * child, where the proxy step ran first and the Agent step's count was already 110. Both
 * let a stubbed getUndiciAgent survive. A stub is only catchable by the load count, so the
 * load count must be measured from zero — per path, in its own process.
 *
 * `require.cache` is the shared `Module._cache` — every `createRequire` handle in the
 * process writes to the same object — so reading it from the child's own require sees
 * everything fetch.mjs pulled in, whether it arrived by static ESM import or by
 * `require('undici')`. One signal covers both routes; an ESM load hook would only see one.
 */
function probeFreshImport(exercise) {
  const step = {
    proxy: `const po = m.buildProxyFetchOpts('http://proxy.invalid:8080');
      built = po.dispatcher ? po.dispatcher.constructor.name : null;
      await po.dispatcher.close();`,
    agent: `const a = m._getUndiciAgent();
      built = a ? a.constructor.name : null;
      await a.close();`,
  }[exercise];

  const src = `
    // plain CJS require: \`node -e\` runs as CommonJS, and require.cache is the shared
    // Module._cache that every createRequire handle in the process writes to.
    const count = () => Object.keys(require.cache).filter((k) => k.includes('undici')).length;
    (async () => {
      const before = process.memoryUsage().rss;
      const m = await import(${JSON.stringify(FETCH_URL)});
      const after = process.memoryUsage().rss;
      const atImport = count();
      let built = null;
      ${step}
      process.stdout.write(JSON.stringify({
        atImport, afterUse: count(), built, rssMB: (after - before) / 1e6,
      }));
    })().catch((e) => { process.stderr.write(String(e && e.stack)); process.exit(1); });
  `;
  const out = execFileSync('node', ['-e', src], {
    cwd: path.join(LIB, '..'),
    encoding: 'utf8',
    timeout: 60_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(out);
}

// Probed ONCE at module scope, one child per story. Every arm below reads an immutable
// snapshot, so no arm can perturb another's measurement.
const PLAIN = probeFreshImport(null);
const VIA_PROXY = probeFreshImport('proxy');
const VIA_AGENT = probeFreshImport('agent');

describe('undici is not loaded by importing lib/fetch.mjs', () => {
  it('loads ZERO undici modules (the primary, exact assertion)', () => {
    assert.equal(
      PLAIN.atImport,
      0,
      `importing fetch.mjs loaded ${PLAIN.atImport} undici modules — an eager load is ` +
        `back (static import, top-level require, or a new one). undici is 110 modules / ` +
        `~26MB and is only needed by the pinned-dispatcher and proxy paths.`,
    );
  });

  it('SECONDARY: the deferral shows up as lower resident memory', () => {
    assert.ok(
      PLAIN.rssMB < RSS_CEILING_MB,
      `import RSS delta was ${PLAIN.rssMB.toFixed(1)}MB, over the ${RSS_CEILING_MB}MB ceiling — ` +
        `if the module-graph assertion above still passes, this threshold is wrong, not the code`,
    );
  });
});

describe('CONTROL: deferring undici did not break the paths that need it', () => {
  // Without these arms the pin is satisfied by an import that throws, or by one that never
  // wires a dispatcher — a far worse regression than the 26MB it was protecting.

  it('the proxy path loads undici ON DEMAND and returns a working ProxyAgent', () => {
    assert.equal(VIA_PROXY.atImport, 0, 'the proxy probe already had undici at import');
    assert.equal(
      VIA_PROXY.built,
      'ProxyAgent',
      'buildProxyFetchOpts did not produce an undici ProxyAgent',
    );
    assert.ok(
      VIA_PROXY.afterUse > 0,
      `the proxy path ran but undici never loaded (${VIA_PROXY.afterUse} modules) — the ` +
        `getter is broken, and "not eager" passes for the wrong reason`,
    );
  });

  it('the shared Agent path loads undici ON DEMAND and returns a real undici Agent', () => {
    // The other half of the family. `Agent` has TWO construction sites — the shared
    // connection-reuse agent and the per-request pinned dispatcher — and both moved to the
    // lazy getter. A control covering only the proxy path let this one rot silently: a
    // mutation making getUndiciAgent return a hand-rolled `class Agent { close() {} }`
    // satisfied a name-and-shape assertion and killed nothing. The load count is the claim
    // a stub cannot fake — a stub never requires undici.
    assert.equal(VIA_AGENT.atImport, 0, 'the Agent probe already had undici at import');
    assert.equal(VIA_AGENT.built, 'Agent', '_getUndiciAgent did not produce an undici Agent');
    assert.ok(
      VIA_AGENT.afterUse > 0,
      `_getUndiciAgent ran but undici never loaded (${VIA_AGENT.afterUse} modules) — the ` +
        `Agent getter is not lazy, it is fake`,
    );
  });

  it('a request with no proxy sets no dispatcher', () => {
    // The `instanceof ProxyAgent` -> constructor-name change in _buildDispatcher exists
    // because naming the class there would load undici on every unpinned direct fetch.
    // This pins the observable half of that: no proxy, no dispatcher.
    const opts = buildProxyFetchOpts(undefined);
    assert.equal(opts.dispatcher, undefined, 'a proxy-less request was given a dispatcher');
  });
});
