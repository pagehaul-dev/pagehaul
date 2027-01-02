// SPDX-License-Identifier: MIT
// ─── RFC 9309 §2.2.2 — specificity is MATCH octets, not pattern length ───────
// Regression: `isAllowed` scored each rule with `rule.length`, the number of
// characters in the rule's SOURCE TEXT. RFC 9309 §2.2.2 (rfc9309.txt:253-255)
// defines specificity over the match: "The most specific match found MUST be
// used. The most specific match is the match that has the most octets."
//
// Two characters make pattern length disagree with match length, and both are
// wrong in the SAME direction — each inflates a rule that matched less:
//
//   `$`  rfc9309.txt:313-316 — "Designates the end of the match pattern." A
//        zero-width assertion. It is not an octet of any path, so `/foo$`
//        scored 5 against `/foo`'s 4 and beat an exactly-equivalent rule.
//        §2.2.2: "If an 'allow' rule and a 'disallow' rule are equivalent, then
//        the 'allow' rule SHOULD be used." The old metric blocked.
//   `*`  rfc9309.txt:317-320 — "0 or more instances of any character." It DOES
//        consume octets, so scoring it as 1 UNDER-counts a rule that matched
//        the whole path. `/*` scored 2 while matching all 12 octets of
//        `/foo/bar/baz`, and lost to a 4-character `allow`.
//
// Note the direction: neither error is a robots BYPASS in the class-10 sense.
// Both made pagehaul refuse paths a site allowed. Restrictive disobedience, and
// the reason this filed as LOW rather than jumping the queue.
//
// WHY EVERY CASE PARSES ITS OWN FIXTURE (same convention as
// robots-group-merge.test.mjs): a hand-built rules object cannot distinguish a
// parser defect from an evaluator defect, and it cannot prove that a site can
// actually SHIP these patterns. `fetchRobotsTxt` is the only path that shows
// `$` and `*` surviving the parser intact.
//
// WHY EACH CASE GETS ITS OWN DOMAIN: `fetchRobotsTxt` caches by DOMAIN
// (lib/robots.mjs:55,60). A shared domain would collapse the family into one
// parse and every case after the first would assert against a stale ruleset.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';

let fetchRobotsTxt, isAllowed;
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    redactUrl: (url) => url,
    resolveAndPin: async () => ({ ok: true, ip: null }),
    assertProxyUrlSafe: async () => undefined,
  });
  {
    const mod = await import('../../lib/robots.mjs');
    fetchRobotsTxt = mod.fetchRobotsTxt;
    isAllowed = mod.isAllowed;
  }
}

// ─── Fixtures ───────────────────────────────────────────────────────────────

/**
 * The specificity family. Every case is a robots file a real site can ship, and
 * every one of them is a case where `rule.length` and match length DISAGREE —
 * a pin built only from cases where they agree would go green against the
 * original metric.
 */
const OCTET_CASES = [
  {
    // THE FILED DEFECT, and the only one of the plan's original five that was
    // real. `/foo` and `/foo$` match the same 4 octets of `/foo`. Under
    // pattern-length they scored 4 and 5, so the disallow won a tie it did not
    // win — and §2.2.2 says an equivalent allow SHOULD be used.
    name: '`$` is zero-width: an equivalent Allow is not out-scored by its own `$` twin',
    domain: 'https://octet-dollar-tie.example.net',
    body: `User-agent: *
Disallow: /foo$
Allow: /foo`,
    parse: { allow: ['/foo'], disallow: ['/foo$'] },
    verdicts: { foo: true, foobar: true },
    // The discriminating half: `/foo$` must NOT match `/foobar` (it is anchored),
    // so the disallow cannot apply there at all, and the allow carries it.
    why: '4 octets each; pattern length called it 4 vs 5',
    kills: ['pattern'],
  },
  {
    // The case that KILLS the "$ counts as zero" under-correction, and the reason
    // a mutation subtracting 1 from a `$` rule's match was able to survive the
    // first three versions of this family. A `$` rule that matches is
    // zero-width CONTEXT, not zero width SCORE: `/foo$` against `/foo` consumed
    // all 4 octets of the path, and discounting it to 3 hands the win to a
    // 3-character `/fo` that matched a strict PREFIX. The mutation
    // `m[0].length - (rule.endsWith('$') ? 1 : 0)` produced ALLOW here where the
    // RFC requires BLOCK, and every other case in the family agreed with it —
    // measured, not assumed. The `*` case above cannot catch it (no `$` in
    // play) and the `$`-tie case cannot (3 vs 4 still resolves the same way), so
    // without this case the family had a blind spot in the exact direction it
    // exists to cover.
    name: 'a `$` match consumes every octet it matched — it is not discounted',
    domain: 'https://octet-dollar-uncounted.example.net',
    body: `User-agent: *
Disallow: /foo$
Allow: /fo`,
    parse: { allow: ['/fo'], disallow: ['/foo$'] },
    verdicts: { foo: false },
    why: '/foo$ matched 4 octets vs /fo 3; discounting $ to 3 would wrongly allow',
    kills: ['dollarAsOne'],
  },
  {
    // A NON-matching rule has no octets, so it cannot be specific. The plan
    // filed this as a defect expecting ALLOW, on the reasoning that
    // "allow matched 8 octets vs 4" — but `/foo/bar` does not match the path
    // `/foo` at all. Only `/foo$` matches, so the only verdict available is
    // BLOCK. Verified independently before this pin was written; the plan's
    // expectation was wrong, not the product.
    //
    // This case is here because it is the INVERSE guard: a fix that scores
    // non-matching rules as maximally specific would turn this ALLOW.
    name: 'a rule that does not match contributes no octets and cannot win',
    domain: 'https://octet-nomatch.example.net',
    body: `User-agent: *
Disallow: /foo$
Allow: /foo/bar`,
    parse: { allow: ['/foo/bar'], disallow: ['/foo$'] },
    verdicts: { foo: false, 'foo/bar': true },
    why: '/foo/bar does not match /foo, so only the disallow applies',
    discriminates: false,
  },
  {
    // The `*` half. `/*` consumes the whole 12-octet path and scored 2, losing
    // to a 4-character `allow` that matched a strict prefix of it. Under
    // §2.2.2 the longer match wins, so this is BLOCK. Google documents this
    // exact shape the same way.
    //
    // This is the case that pins the UNDER-count direction. The `$` case above
    // pins the OVER-count direction; a fix for one does not fix the other, so
    // both are required for the metric to be right rather than merely different.
    name: '`*` consumes octets: a whole-path Disallow outranks a short Allow prefix',
    domain: 'https://octet-star-expands.example.net',
    body: `User-agent: *
Disallow: /*
Allow: /foo`,
    parse: { allow: ['/foo'], disallow: ['/*'] },
    verdicts: { 'foo/bar/baz': false, foo: true },
    why: '/* matches 12 octets, /foo matches 4; pattern length called it 2 vs 4',
    kills: ['pattern', 'starAsOne'],
  },
  {
    // The tie that must SURVIVE the fix. `/a` and `/*` both match 2 octets of
    // `/a`, so this is a genuine equivalence and `allow` wins. If a fix scored
    // `*` as expanding-but-shorter, or as longer, this flips and the pin catches
    // an over-correction as readily as an under-correction.
    name: 'a genuine tie still resolves to Allow (§2.2.2 equivalence)',
    domain: 'https://octet-real-tie.example.net',
    body: `User-agent: *
Disallow: /*
Allow: /a`,
    parse: { allow: ['/a'], disallow: ['/*'] },
    verdicts: { a: true },
    why: 'both match 2 octets — the one case where the OLD metric was right',
    discriminates: false,
  },
  {
    // The no-wildcard control. Neither `$` nor `*` is involved, so both metrics
    // agree. It is here so a future refactor that breaks ordinary longest-match
    // scoring is distinguishable from one that only mishandles the specials.
    name: 'plain longest-match precedence is unchanged when no special is present',
    domain: 'https://octet-plain.example.net',
    body: `User-agent: *
Disallow: /admin/settings
Allow: /admin`,
    parse: { allow: ['/admin'], disallow: ['/admin/settings'] },
    verdicts: { admin: true, 'admin/settings': false },
    why: 'no specials; both metrics agree, so this is the control',
    discriminates: false,
  },
  {
    // §2.2.1 lines 241-243 — no matching group means no rules apply, so the
    // metric is never consulted. Guards the "nothing matched" path against a
    // fix that assumes at least one match exists.
    name: 'no matching group applies no rules, so the metric is never reached',
    domain: 'https://octet-nogroup.example.net',
    body: `User-agent: Googlebot
Disallow: /g-only

User-agent: Bingbot
Disallow: /b-only`,
    parse: null, // no `*` group — asserted via the flat surface only
    verdicts: { 'g-only': true, 'b-only': true },
    why: '§2.2.1 — no rules apply',
  },
];

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('T46 class 11 — RFC 9309 §2.2.2 scores the MATCH, not the pattern', () => {
  for (const c of OCTET_CASES) {
    it(c.name, async () => {
      if (!hasMockModule) return;
      globalThis.fetch = async () => ({
        ok: true,
        headers: { get: () => null },
        text: async () => c.body,
      });
      const rules = await fetchRobotsTxt(`${c.domain}/robots.txt`);

      // 1. The parse shape. Without this a case cannot prove which pattern it
      //    is exercising — if `$` or `*` were ever stripped at the parser, the
      //    verdict below would still pass while testing nothing.
      if (c.parse) {
        const star = rules.groups.find((g) => g.agents.includes('*')) ?? rules.groups[0];
        assert.deepEqual(
          { allow: star.allow, disallow: star.disallow },
          c.parse,
          `pattern parse for ${c.domain} changed — the specials must survive the parser`,
        );
      } else {
        assert.ok(
          !rules.groups.some((g) => g.agents.includes('*')),
          `${c.domain} unexpectedly grew a * group`,
        );
      }

      // 2. The observable verdicts — the only thing a crawler obeys.
      for (const [path, expected] of Object.entries(c.verdicts)) {
        assert.equal(
          isAllowed(`${c.domain}/${path}`, rules),
          expected,
          `isAllowed(/${path}) for ${c.name} (${c.why})`,
        );
      }
    });
  }

  it('the pin is not vacuous: every case detects at least one wrong metric', () => {
    // why: a case can only catch a bug if some METRIC disagrees with the RFC on
    // it. Asserting specifically "differs from `rule.length`" is too narrow and
    // is exactly what left the `$`-undercount case (octet-dollar-uncounted) with
    // no coverage: `rule.length` and the correct metric AGREE on it, and only
    // the half-right `$-discounts-to-zero` metric gets it wrong. Requiring
    // agreement with the old metric would have rejected the one case that kills
    // that mutation.
    //
    // So each case declares which WRONG metrics it must reject, and this test
    // runs all of them. Every case must reject at least one — a case that
    // rejects none is a case that can never fail for a metric reason.
    // why these three and not more: each is a metric a plausible-but-wrong fix
    // would produce, and `octet-star-expands`/`octet-dollar-uncounted` are each
    // pinned to kill exactly one of them. A fourth ("discount `$` all the way to
    // zero width") was written and then DELETED — it agrees with the correct
    // metric on every case in this family, because on the only `$` rule shape
    // here (`/foo$` against `/foo`) the subtraction is arithmetically a no-op:
    // `4 - (4 - 5 + 1) = 4`. A metric no case can reject is not coverage, it is
    // a line that would let a future reader believe otherwise.
    const WRONG = {
      // the ORIGINAL filed metric: pattern length, over-counting `$`
      pattern: (r) => r.length,
      // the plan's "known ceiling": `*` charged one character instead of the
      // octets it consumed
      starAsOne: 'starAsOne',
      // the UNDER-correction that survived three rounds: `$` discounted by one
      dollarAsOne: (r, m) => m[0].length - (r.endsWith('$') ? 1 : 0),
    };

    // why the correct metric is inlined rather than stored as CORRECT: it is the
    // only scorer that must not be a sentinel, and one fewer name to keep in sync.
    const scoreAll = (c) =>
      Object.keys(c.verdicts).map((path) => {
        const p = `/${path}`;
        const out = {
          path: p,
          correct: winner(c.parse.allow, c.parse.disallow, p, (_r, m) => m[0].length),
        };
        for (const k of Object.keys(WRONG)) {
          out[k] = winner(c.parse.allow, c.parse.disallow, p, WRONG[k]);
        }
        return out;
      });

    const discriminating = OCTET_CASES.filter((c) => c.discriminates !== false);
    const controls = OCTET_CASES.filter((c) => c.discriminates === false);
    assert.ok(discriminating.length >= 3, 'need a case per metric direction');
    assert.ok(controls.length >= 2, 'need controls to prove ordinary scoring is untouched');

    for (const c of OCTET_CASES) {
      assert.ok(Object.keys(c.verdicts).length > 0, `${c.domain} asserts no verdict`);
      if (!c.parse) continue;

      // The verdict keys are BARE (`foo`); the verdict assertion above rebuilds
      // a full URL from them. This must reconstruct the path the same way, since
      // the rules carry a leading slash and `^\/foo` never matches a bare `foo`.
      const outcomes = scoreAll(c);

      assert.ok(
        outcomes.every((o) => o.correct !== null),
        `${c.domain}: the reference scorer returned null, so this case compares nothing ` +
          `(${JSON.stringify(outcomes)})`,
      );

      const rejected = Object.keys(WRONG).filter((k) => outcomes.some((o) => o[k] !== o.correct));

      if (c.discriminates === false) {
        assert.ok(
          rejected.length === 0,
          `${c.domain} is marked a control but rejects ${rejected.join(', ')} — ` +
            'it is a discriminating case mislabelled, or ordinary scoring changed',
        );
      } else {
        assert.ok(
          rejected.length > 0,
          `${c.domain} rejects NO wrong metric — it cannot fail for a metric reason`,
        );
        // and its declared killer must actually be among them
        for (const k of c.kills ?? []) {
          assert.ok(
            rejected.includes(k),
            `${c.domain} declares it kills the ${k} metric but that metric agrees with it`,
          );
        }
      }
    }
  });

  it('the pin detects BOTH metric directions, not just one', () => {
    // why: `$` and `*` fail in OPPOSITE directions — `$` inflates, `*` deflates.
    // A fix that only removed the `$` over-count would leave `*` wrong and pass
    // a `$`-only family. These two assertions name the two cases that cover the
    // two directions, so deleting either one is a visible loss of coverage.
    const byDollar = OCTET_CASES.find((c) => c.domain.includes('octet-dollar-tie'));
    const byStar = OCTET_CASES.find((c) => c.domain.includes('octet-star-expands'));
    assert.ok(byDollar, 'the `$` over-count case is missing');
    assert.ok(byStar, 'the `*` under-count case is missing');
    assert.notEqual(byDollar.domain, byStar.domain);
    // `$` inflates its rule, so pattern length must OVER-count it relative to
    // the match. `*` deflates its rule, so it must UNDER-count. If both metrics
    // moved the same way, one of these two cases is testing the wrong thing.
    assert.ok(
      byDollar.parse.disallow[0].length > byDollar.parse.allow[0].length,
      'the `$` case no longer exercises an over-count',
    );
    assert.ok(
      byStar.parse.disallow[0].length < byStar.parse.allow[0].length,
      'the `*` case no longer exercises an under-count',
    );
  });
});

/**
 * Reference implementation of the §2.2.2 loop, used only to prove the family
 * discriminates. Kept local and independent of the product on purpose — a pin
 * that borrows the product's own scoring would agree with a broken product.
 *
 * @param {string[]} allow - allow rules
 * @param {string[]} disallow - disallow rules
 * @param {string} path - path to test
 * @param {((rule: string, match: RegExpExecArray) => number) | 'starAsOne'} score - metric
 * @returns {string|null} winning rule type
 */
function winner(allow, disallow, path, score) {
  // why the `> best` on a `-1` floor rather than `>= 0`: a rule matching the
  // EMPTY string at position 0 scores 0, which is a real match and must be
  // able to win. Starting the floor at 0 makes every such rule unreachable and
  // the whole scorer returns null — which is how the first version of this
  // helper reported "both metrics agree" for all nine paths.
  const metric = typeof score === 'string' ? null : score;
  const best = { len: -1, type: null };
  const consider = (rules, type) => {
    for (const rule of rules) {
      const m = new RegExp(`^${ruleToRe(rule)}`).exec(path);
      if (!m) continue;
      const len =
        metric !== null
          ? metric(rule, m)
          : // 'starAsOne': match length, but a `*` is charged one character
            rule.includes('*')
            ? rule.length
            : m[0].length;
      if (len > best.len) {
        best.len = len;
        best.type = type;
      }
    }
  };
  consider(allow, 'allow');
  consider(disallow, 'disallow');
  return best.type;
}

/**
 * Mirror of the product's `_patternToRegex` for the reference scorer.
 * @param {string} rule - robots pattern
 * @returns {string} regex source
 */
function ruleToRe(rule) {
  let re = rule.replace(/[-/\\^$?.+()[\]{}]/g, '\\$&').replace(/\*/g, '.*');
  if (re.endsWith('\\$')) re = re.slice(0, -2) + '$';
  return re;
}
