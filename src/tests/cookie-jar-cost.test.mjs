// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setCookies, getCookies, DOMAIN_MAP_MAX } from '../lib/fetch.mjs';

// why this pin: `setCookies` ran a full O(n) walk of the jar before EVERY insert —
// `for (const [key, val] of target) if (val.expires < now) target.delete(key)` — so a
// crawl paid O(n) per page fetch, i.e. O(n^2) in distinct domains (25M Map iterations at
// the 5,000 cap). The sweep deleted nothing unless something happened to be stale, and the
// read path (getCookies) already dropped stale entries lazily, so the scan bought nothing.
//
// STRUCTURAL, NOT TIMING. This counts Map operations instead of measuring milliseconds.
// The repo already documents that wall-clock asserts flake under parallel `node --test`
// contention on this box (observed 5.7s wall for a 200ms timeout while the behaviour was
// correct) — a cost pin is exactly the shape that fails spuriously. Counting is also the
// sharper claim: it fails if the O(n) scan returns, at ANY jar size, forever. The first
// attempt at this pin WAS a timing benchmark and produced a self-contradictory result
// (a 5,000-entry jar measured FASTER than an empty one) because the cap-eviction loop
// dominated the signal. Recorded here so nobody re-tries it.

/**
 * A real Map that counts how much of it is walked.
 * `setCookies` takes the jar as a parameter, so this needs no production change and no
 * mock — it counts the real function's real behaviour.
 *
 * ALL FOUR iteration surfaces are counted, not just `Symbol.iterator`. The first version
 * of this pin overrode only the symbol and a mutation that rewrote the sweep as
 * `for (const [key, val] of target.entries())` **SURVIVED** — `Map.prototype.entries` is a
 * distinct method that never touches the overridden symbol, so the pin reported zero
 * iterations for a jar that was being walked 5,000 deep. A count that only covers one of
 * four ways to iterate a Map is decorative.
 */
class CountingJar extends Map {
  iterations = 0;

  _counted(iterable) {
    const jar = this;
    // Forbid lazy evaluation: the count must reflect the full walk, not however far a
    // consumer got before breaking out.
    return (function* () {
      for (const entry of iterable) {
        jar.iterations++;
        yield entry;
      }
    })();
  }

  get [Symbol.iterator]() {
    return this._counted(Map.prototype[Symbol.iterator].call(this));
  }
  entries() {
    return this._counted(Map.prototype.entries.call(this));
  }
  keys() {
    return this._counted(Map.prototype.keys.call(this));
  }
  values() {
    return this._counted(Map.prototype.values.call(this));
  }
  forEach(...args) {
    // forEach is a walk too, though not lazy — count it up front since it always runs whole.
    this.iterations += this.size;
    return Map.prototype.forEach.apply(this, args);
  }
}

/** Count Map iterations caused by one setCookies call against a jar of `size` domains. */
function iterationsForOneInsert(size) {
  const jar = new CountingJar();
  const expires = Date.now() + 3_600_000; // all entries LIVE — a sweep would walk, delete nothing
  for (let i = 0; i < size; i++) jar.set(`d${i}.test`, { cookies: 'a=b', expires });

  jar.iterations = 0;
  setCookies('fresh.test', ['x=y'], jar);
  return jar.iterations;
}

describe('setCookies insert cost is independent of jar size', () => {
  it('walks at most ONE entry on insert, at any jar size', () => {
    // O(1), not zero: the cap eviction `target.keys().next()` reads exactly one key when
    // the jar is full. The claim being pinned is that the cost does not SCALE with the
    // jar — a restored sweep makes this 5,000 at the cap. The exact bound is 1, and the
    // size=0 arm proves it is 0 when there is nothing to evict.
    //
    // FAMILY: the empty jar, a mid-size jar, and the full cap. Pinning one size would let
    // the sweep back in at a threshold it happens to be cheap below.
    for (const size of [0, 1, 500, DOMAIN_MAP_MAX]) {
      const iterations = iterationsForOneInsert(size);
      assert.ok(
        iterations <= 1,
        `a ${size}-entry jar was walked ${iterations} times on one insert — ` +
          `insert cost is O(jar size) again`,
      );
    }
  });

  it('CONTROL: it still STORES the cookie', () => {
    // A pin that counts zero iterations is trivially satisfied by a function that stores
    // nothing. Assert the work actually happened.
    const jar = new CountingJar();
    setCookies('example.test', ['a=1', 'b=2'], jar);
    assert.equal(jar.size, 1, 'nothing was stored');
    assert.equal(getCookies('example.test', jar), 'a=1; b=2', 'the cookie pair was not joined');
  });
});

describe('expiry still happens, lazily, on read', () => {
  // The sweep was deleted, so this is the contract that must carry it. If the read path
  // ever stops dropping stale entries, stale cookies start being served — a correctness
  // bug that would be invisible to the cost pin above.
  it('an expired entry is not returned and is dropped from the jar', () => {
    const jar = new Map();
    setCookies('example.test', ['a=1'], jar);
    assert.equal(getCookies('example.test', jar), 'a=1', 'sanity: live cookie is served');

    // Age the entry past COOKIE_TTL_MS rather than waiting 30 minutes.
    jar.get('example.test').expires = Date.now() - 1;
    assert.equal(getCookies('example.test', jar), null, 'an EXPIRED cookie was served');
    assert.equal(jar.size, 0, 'the expired entry was not dropped on read');
  });

  it('CONTROL: a full jar still evicts to the cap', () => {
    // Without the sweep, the cap eviction is the ONLY thing bounding jar memory. If this
    // stops working, a long server run grows unbounded.
    const jar = new Map();
    const expires = Date.now() + 3_600_000;
    for (let i = 0; i < DOMAIN_MAP_MAX; i++) jar.set(`d${i}.test`, { cookies: 'a=b', expires });

    setCookies('overflow.test', ['x=y'], jar);
    assert.equal(jar.size, DOMAIN_MAP_MAX, `jar grew to ${jar.size}, past the cap`);
    assert.ok(jar.has('overflow.test'), 'the new cookie was evicted instead of the oldest');
    assert.ok(!jar.has('d0.test'), 'the oldest domain was not evicted');
  });
});
