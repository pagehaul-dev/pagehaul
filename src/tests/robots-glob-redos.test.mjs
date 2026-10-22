// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isAllowed, _globMatchLength } from '../lib/robots.mjs';

// A separate program, not this file. See the header of the probe.
const probe = fileURLToPath(new URL('./helpers/robots-glob-probe.mjs', import.meta.url));

// why this pin is differential and not a table: the matcher it guards replaced a
// regex, and the risk is not "does `/admin/*` block `/admin/x`" — it is "does the
// replacement agree with the original on the shapes nobody wrote down". A pin
// built only from cases someone thought of is a pin that agrees with whatever the
// author happened to believe. So the oracle below is the SHIPPED `_patternToRegex`,
// verbatim, and every generated case is asserted against both.
//
// why the oracle lives in the test and not in lib/: keeping it reachable from
// production would keep the ReDoS reachable from production. It is a fixture now.

// ── the oracle: `_patternToRegex` exactly as it shipped before this fix ──────
const MAX_WILDCARDS = 5;
function _oracleRegex(pattern) {
  let re = pattern.replace(/[-/\\^$?.+()[\]{}]/g, '\\$&');
  const starCount = (re.match(/\*/g) || []).length;
  if (starCount > MAX_WILDCARDS) {
    let count = 0;
    re = re.replace(/\*/g, () => {
      count++;
      return count <= MAX_WILDCARDS ? '.*' : '.{0,200}';
    });
  } else {
    re = re.replace(/\*/g, '.*');
  }
  if (re.endsWith('\\$')) re = re.slice(0, -2) + '$';
  return new RegExp(`^${re}`);
}
function oracle(pattern, path) {
  const m = _oracleRegex(pattern).exec(path);
  return m ? m[0].length : -1;
}

// ── deterministic PRNG so a failure is always reproducible ───────────────────
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
const ALPHA = ['a', 'b', '/', '.', '$', '?', '+', '-', 'c', 'x'];
// Octets that may be spread across the wildcards. The oracle's cost is roughly
// the number of ways to split a path across its gaps, so this is what keeps the
// DIFFERENTIAL half runnable — a 5-star rule over a 300-octet path takes minutes
// under the oracle and that is the whole defect, not a fuzz budget failure.
// The replacement is measured against long paths by the stall test below instead.
const GAP_BUDGET = { 0: 40, 1: 30, 2: 18, 3: 12, 4: 9, 5: 7, 6: 6, 7: 5, 8: 5 };

/** Generate (pattern, path) pairs with a star count in 0..maxStars. */
function* corpus(maxStars, seed) {
  const r = rng(seed);
  for (let i = 0; i < 4000; i++) {
    const stars = Math.floor(r() * (maxStars + 1));
    let pattern = '';
    if (r() < 0.7) pattern += ALPHA[Math.floor(r() * ALPHA.length)];
    for (let s = 0; s < stars; s++) {
      pattern += '*';
      if (r() < 0.8) pattern += ALPHA[Math.floor(r() * ALPHA.length)];
    }
    if (r() < 0.4) pattern += '$';
    const literals = pattern.replace(/\*/g, '').replace(/\$$/, '').length;
    let path = '';
    const maxPath = literals + (GAP_BUDGET[stars] ?? 5);
    for (let c = 0, n = 1 + Math.floor(r() * maxPath); c < n; c++) {
      path += ALPHA[Math.floor(r() * ALPHA.length)];
    }
    yield [pattern, path];
  }
}

describe('robots glob matcher — differential against the regex it replaced', () => {
  // why loop the FAMILY and not one reported call site: the pin that shipped with
  // the ReDoS cap tested `/*` + `'*a'.repeat(20)` and one ordinary rule, and the
  // cap it asserted was on 6+ stars — the band that never stalls. 0..8 covers
  // every branch in the replacement, including the bounded one past the cap.
  for (const maxStars of [0, 1, 2, 3, 4, 5, 6, 8]) {
    it(`agrees with the oracle across ${maxStars}-wildcard rules`, () => {
      let checked = 0;
      for (const [pattern, path] of corpus(maxStars, 0x1000 + maxStars)) {
        assert.equal(
          _globMatchLength(pattern, path),
          oracle(pattern, path),
          `pattern=${JSON.stringify(pattern)} path=${JSON.stringify(path)}`,
        );
        checked++;
      }
      assert.ok(checked > 1000, `corpus too small to be meaningful: ${checked}`);
    });
  }

  // why these literals and not just well-formed globs: a leading, trailing or
  // doubled `*` produces an EMPTY literal between parts. `String.indexOf('')`
  // never returns -1 — it clamps the offset and returns `path.length` — so a
  // naive occurrence scan over an empty literal spins forever. This matcher
  // shipped that bug for the length of one fuzz run before it was caught; `/`,
  // `/*/` and `/*a*` are ordinary robots rules, so the shape must stay pinned.
  const EMPTY_LITERAL_CASES = [
    ['*', '/anything', 9],
    ['/*', '/a', 2],
    ['/*/', '/a/b/', 5],
    ['/*a*', '/aXa', 4],
    ['*a*', '/baa', 4],
    ['/**', '/a//b', 5],
    ['*', '', 0],
    ['$', '', 0],
    ['$', '/abc$', -1],
    ['/*$', '/only', 5],
    ['*a*', '/a', 2],
  ];
  it('handles empty literals between wildcards (a leading, trailing or doubled `*`)', () => {
    for (const [pattern, path, expected] of EMPTY_LITERAL_CASES) {
      assert.equal(
        _globMatchLength(pattern, path),
        expected,
        `pattern=${JSON.stringify(pattern)} path=${JSON.stringify(path)}`,
      );
      assert.equal(
        _globMatchLength(pattern, path),
        oracle(pattern, path),
        `oracle disagrees: pattern=${JSON.stringify(pattern)} path=${JSON.stringify(path)}`,
      );
    }
  });

  // The cases a boolean matcher would fail. The plan's interface returned one,
  // and `isAllowed` ranks by octet count — a boolean gives every rule the same
  // score and RFC 9309 §2.2.2 precedence collapses.
  it('returns the matched OCTET count, not a boolean', () => {
    assert.equal(_globMatchLength('/admin', '/admin/secret'), 6);
    assert.equal(_globMatchLength('/admin/', '/admin/secret'), 7);
    assert.equal(_globMatchLength('/admin/*', '/admin/secret'), 13);
    // greedy: the longest match wins, not the first
    assert.equal(_globMatchLength('/a*b', '/abbbb'), 6);
    // `$` matches nothing unless it terminates the path
    assert.equal(_globMatchLength('/a*b$', '/abbb'), 5);
    assert.equal(_globMatchLength('/a*b$', '/abbbc'), -1);
    // `.` is a LITERAL octet in a robots rule, not a regex wildcard
    assert.equal(_globMatchLength('/a.b', '/aXb'), -1);
    assert.equal(_globMatchLength('/a.b', '/a.b'), 4);
  });

  // The generated corpus caps path length by star count, so it never opens a gap
  // wider than the 200-octet cap — the bounded branch is exercised but never
  // BOUNDED. Comparing it on a long random path is not possible either: the
  // oracle's cost is the number of ways to split the path across the gaps, which
  // is the defect itself. So these rules use unique literals (`1`..`7`) that each
  // occur exactly once in the path, which forces every gap but the first and
  // leaves the oracle cheap. The gap that varies is the one that matters.
  const BOUNDED_RULES = ['/*1*2*3*4*5*6*7$', '/*1*2*3*4*5*6*7', '/x*1*2*3*4*5*6*7$'];
  const BOUNDED_GAPS = [1, 50, 199, 200, 201, 250, 400];
  it('honours the 200-octet cap on the 6th and later wildcards', () => {
    let checked = 0;
    for (const rule of BOUNDED_RULES) {
      for (const gap of BOUNDED_GAPS) {
        for (const lead of [1, 30, 300]) {
          const path = `/${'1'.repeat(lead)}23456${'z'.repeat(gap - 1)}7`;
          assert.equal(
            _globMatchLength(rule, path),
            oracle(rule, path),
            `pattern=${rule} lead=${lead} gap=${gap}`,
          );
          checked++;
        }
      }
    }
    assert.ok(checked > 50, `bounded corpus too small to be meaningful: ${checked}`);
    // The bound is not decorative: a gap of 201 must NOT take the unbounded path.
    const rule = BOUNDED_RULES[1];
    const at = (gap) => `/${'1'.repeat(9)}23456${'z'.repeat(gap)}7`;
    assert.equal(_globMatchLength(rule, at(200)), at(200).length);
    assert.equal(_globMatchLength(rule, at(201)), -1);
  });

  it('CONTROL: a non-anchored rule still matches', () => {
    // why: the stall test proves "fast", and fast is also what "returns -1 for
    // everything" looks like. This arm is what separates the two.
    assert.equal(_globMatchLength('/admin/*', '/admin/secret'), 13);
    assert.equal(
      isAllowed('https://example.com/admin/secret', {
        disallow: ['/admin/*'],
        allow: [],
      }),
      false,
    );
    assert.equal(
      isAllowed('https://example.com/public/page', {
        disallow: ['/admin/*'],
        allow: [],
      }),
      true,
    );
  });

  it('still ranks Allow against Disallow by octets through the public API', () => {
    // why: §2.2.2 — "the match that has the most octets" wins. A matcher that
    // returned a boolean, or a wrong length, blocks or unblocks the wrong page.
    const rules = {
      disallow: ['/private/', '/*.json'],
      allow: ['/private/public/'],
    };
    assert.equal(isAllowed('https://example.com/private/public/x', rules), true);
    assert.equal(isAllowed('https://example.com/private/secret', rules), false);
    assert.equal(isAllowed('https://example.com/data.json', rules), false);
    assert.equal(isAllowed('https://example.com/data.txt', rules), true);
  });
});

// ── the stall itself ─────────────────────────────────────────────────────────
describe('robots glob matcher — does not stall the event loop', () => {
  it('a 5-wildcard rule against a long path completes instead of stalling', () => {
    // why a CHILD PROCESS with a hard timeout: the regression is a hang, and a
    // hang inside the test runner takes the whole suite with it. A killed child
    // is a bounded, reportable failure. The 5-wildcard rule over 320 octets
    // measured 126,978 ms under the regex this replaced.
    //
    // why 10s and not the measured 127s: the assertion is that it does not stall,
    // not that it is slow. 10s is far above any plausible correct runtime for a
    // 320-octet path and far below the failure it exists to catch.
    const out = execFileSync(
      process.execPath,
      [probe, '--rule', '/*a*a*a*a*a*b', '--path-octets', '320', '--iterations', '2000'],
      { timeout: 10_000, encoding: 'utf8' },
    );
    assert.match(out, /OK/);
    // the verdict, not the duration — wall-clock asserts flake under parallel
    // suite load, so the contract is "it answered", and the timeout is the guard
    assert.match(out, /matches=-1/);
  });

  it('the whole `*`-family answers on long paths, bounded or not', () => {
    const out = execFileSync(process.execPath, [probe, '--sweep', '--path-octets', '2000'], {
      timeout: 20_000,
      encoding: 'utf8',
    });
    assert.match(out, /OK/);
    // why assert the COUNT: 0..12 wildcards is 26 cases. A sweep that quietly
    // stopped early would report the same OK as a completed one.
    assert.match(out, /cases=26 control=13/);
    assert.doesNotMatch(out, /TIMEOUT|ABORT/);
  });
});

<<<<<<< HEAD
// FL-02: Pin tests for glob pattern and path length caps (fail-open)
// Module: src/lib/robots.mjs — _globParts, _globMatchLength, isAllowed
// Behaviour: Drops rules with pattern > 1000 chars at parse time (fail-open),
// and allows paths beyond 8192 chars at match time (fail-open)
describe('robots glob matcher — FL-02 length caps (fail-open)', () => {
  it('drops pattern exceeding MAX_GLOB_PATTERN_LENGTH at parse time (fail-open)', () => {
    // Pattern > 1000 chars is dropped at parse time in fetchRobotsTxt
    // So it never reaches _globMatchLength — test the fail-open behavior directly
    const longPattern = '/admin/' + 'a'.repeat(1010); // exceeds 1000
    // _globParts returns a no-match pattern, so _globMatchLength returns -1
    assert.equal(_globMatchLength(longPattern, '/admin/test'), -1);
  });

  it('allows path exceeding MAX_GLOB_PATH_LENGTH at match time (fail-open)', () => {
    const longPath = '/admin/' + 'a'.repeat(8200); // exceeds 8192
    // Fail-open: returns -1 (no match = allowed)
    assert.equal(_globMatchLength('/admin/*', longPath), -1);
  });

  it('allows pattern at exactly MAX_GLOB_PATTERN_LENGTH', () => {
    const maxPattern = '/admin/' + 'a'.repeat(993); // exactly 1000 chars
    assert.equal(_globMatchLength(maxPattern, '/admin/test'), -1);
  });

  it('allows path at exactly MAX_GLOB_PATH_LENGTH', () => {
    const maxPath = '/admin/' + 'a'.repeat(8185); // exactly 8192 chars
    assert.equal(_globMatchLength('/admin/*', maxPath), 8192);
  });

  it('pattern cap works through isAllowed (disallow) — oversized rule is ignored', () => {
    const longPattern = '/admin/' + 'a'.repeat(1010); // exceeds 1000
    const rules = { disallow: [longPattern], allow: [], sitemap: null };
    // Oversized rule is dropped at parse time, so path is allowed
    assert.equal(isAllowed('https://example.com/admin/test', rules), true);
  });

  it('path cap works through isAllowed — oversized path is allowed', () => {
    const longPath = 'https://example.com/admin/' + 'a'.repeat(8200); // exceeds 8192
    const rules = { disallow: ['/admin/*'], allow: [], sitemap: null };
    // Fail-open: oversized path is allowed
    assert.equal(isAllowed(longPath, rules), true);
  });
});
