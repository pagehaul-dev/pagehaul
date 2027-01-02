// SPDX-License-Identifier: MIT
// ─── RFC 9309 §2.2.1 — matching groups MUST be combined ──────────────────────
// Regression: robots.mjs selected a group with `.find()`, so only the FIRST
// group matching a token was ever evaluated, and a `*`-derived short-circuit
// returned "allowed" before selection ran at all. A robots file split across
// two `User-agent: *` blocks obeyed only the first half; a robots file whose
// rules live in a non-`*` group was ignored entirely.
//
// RFC 9309 §2.2.1, lines 202-206: "If there is more than one group matching the
// user-agent, the matching groups' rules MUST be combined into one group and
// parsed according to Section 2.2.2."
// RFC 9309 §2.2.1, lines 241-243: "If no group matches the product token and
// there is no group with a user-agent line with the '*' value, or no groups are
// present at all, no rules apply."
//
// WHY EVERY CASE PARSES ITS OWN FIXTURE. The hand-built-fixture version of this
// pin could not distinguish a parser defect from an evaluator defect, and it
// made case D look reachable when it is not — the parser never emits a
// rule-less group (robots.mjs pushes a group only once it has rules, and
// consecutive `User-agent` lines merge into one). Driving `fetchRobotsTxt` makes
// each case state exactly what the product does with a robots file a site can
// actually ship.
//
// WHY EACH CASE GETS ITS OWN DOMAIN. `fetchRobotsTxt` caches by DOMAIN
// (lib/robots.mjs:55,60) — the same trap that made robots-groups.test.mjs
// assert against a stale parse. Same convention as cache-robots.test.mjs.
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
 * The group-selection family. `flat` is only asserted for cases whose rules live
 * in a `*` group — the flat compat surface is `*`-scoped by design and must
 * report nothing for a `pagehaul`-only robots file.
 */
const MERGE_CASES = [
  {
    // The filed defect. Two `*` groups: the second's rules were discarded.
    name: 'two `*` groups are unioned — the second is not discarded',
    domain: 'https://merge-two-star.example.net',
    body: `User-agent: *
Disallow: /private

User-agent: *
Disallow: /admin`,
    groups: [
      { agents: ['*'], allow: [], disallow: ['/private'] },
      { agents: ['*'], allow: [], disallow: ['/admin'] },
    ],
    flat: { disallow: ['/private', '/admin'], allow: [] },
    verdicts: { private: false, admin: false },
  },
  {
    // The bypass. Two `pagehaul` groups and no `*` group: the flat arrays are
    // empty, so the old `!rules.disallow.length && !rules.allow.length`
    // short-circuit returned true for EVERY path — both rules ignored, not just
    // the second. Measured at the parser, not hand-built.
    name: 'two `pagehaul` groups are unioned and neither is short-circuited away',
    domain: 'https://merge-two-pagehaul.example.net',
    body: `User-agent: pagehaul
Disallow: /a

User-agent: pagehaul
Disallow: /b`,
    groups: [
      { agents: ['pagehaul'], allow: [], disallow: ['/a'] },
      { agents: ['pagehaul'], allow: [], disallow: ['/b'] },
    ],
    // `*`-scoped surface: a robots file with no `*` group contributes nothing.
    flat: { disallow: [], allow: [] },
    verdicts: { a: false, b: false },
  },
  {
    // Precedence must survive the merge. A token group REPLACES the `*` group
    // (§2.2.1 lines 241-243) — it is not merged with it. If this ever goes
    // wrong, pagehaul obeys rules addressed to every other crawler.
    name: '`pagehaul` and `*` are a precedence pair, not a match set',
    domain: 'https://merge-precedence.example.net',
    body: `User-agent: pagehaul
Disallow: /admin

User-agent: *
Disallow: /public`,
    groups: [
      { agents: ['pagehaul'], allow: [], disallow: ['/admin'] },
      { agents: ['*'], allow: [], disallow: ['/public'] },
    ],
    flat: { disallow: ['/public'], allow: [] },
    verdicts: { admin: false, public: true },
  },
  {
    // The anti-pattern guard. Merging must be a UNION fed to the
    // longest-match-wins loop — NOT "evaluate each group and allow if any
    // allows". That alternative would let a short `allow` in a later group beat
    // a long `disallow` in an earlier one, inverting §2.2.2 specificity.
    name: 'a longer Allow in a later group beats a shorter Disallow in an earlier one',
    domain: 'https://merge-specificity.example.net',
    body: `User-agent: *
Disallow: /shop

User-agent: *
Allow: /shop/cart`,
    groups: [
      { agents: ['*'], allow: [], disallow: ['/shop'] },
      { agents: ['*'], allow: ['/shop/cart'], disallow: [] },
    ],
    flat: { disallow: ['/shop'], allow: ['/shop/cart'] },
    verdicts: { shop: false, 'shop/cart': true },
  },
  {
    // The DISCRIMINATING specificity case, and the reason the case above is not
    // enough. "Allow if any group allows" and "longest match wins" AGREE on the
    // case above — a long allow beating a short disallow is the same answer both
    // ways, so an anti-pattern pin built only from it goes green against the
    // exact mutation it exists to catch. Measured: with only the earlier case,
    // that mutation scored 7 pass / 0 fail.
    //
    // They diverge when an allow matches at a SHORTER length than a disallow:
    //   longest-match  → `/admin` (len 6) beats `/admin/settings` (len 14) → BLOCKED
    //   any-group-allows → `/admin` matches somewhere → ALLOWED  (a bypass)
    // RFC 9309 §2.2.2 gives the longer, more specific rule precedence, so blocked
    // is correct. Without this case the merge could be implemented as an OR over
    // groups and every other assertion here would still pass.
    name: 'a shorter Allow in a later group does NOT beat a longer Disallow (§2.2.2 precedence)',
    domain: 'https://merge-specificity-inverse.example.net',
    body: `User-agent: *
Disallow: /admin/settings

User-agent: *
Allow: /admin`,
    groups: [
      { agents: ['*'], allow: [], disallow: ['/admin/settings'] },
      { agents: ['*'], allow: ['/admin'], disallow: [] },
    ],
    flat: { disallow: ['/admin/settings'], allow: ['/admin'] },
    // /admin itself: only the allow matches → allowed.
    // /admin/settings: the longer disallow wins → blocked. This is the assertion
    // that dies if the union is ever scored per-group and OR-ed.
    verdicts: { admin: true, 'admin/settings': false },
  },
  {
    // §2.2.1 lines 241-243: no token group and no `*` group means no rules
    // apply. The merge must not turn "nothing matches" into "everything is
    // disallowed" — the union of an empty match set is empty, not universal.
    name: 'no matching group at all still means allowed (§2.2.1)',
    domain: 'https://merge-nomatch.example.net',
    body: `User-agent: Googlebot
Disallow: /g-only

User-agent: Bingbot
Disallow: /b-only`,
    groups: [
      { agents: ['googlebot'], allow: [], disallow: ['/g-only'] },
      { agents: ['bingbot'], allow: [], disallow: ['/b-only'] },
    ],
    flat: { disallow: [], allow: [] },
    verdicts: { 'g-only': true, 'b-only': true },
  },
];

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('T46 class 10 — RFC 9309 §2.2.1 combines every matching group', () => {
  for (const c of MERGE_CASES) {
    it(c.name, async () => {
      if (!hasMockModule) return;
      globalThis.fetch = async () => ({
        ok: true,
        headers: { get: () => null },
        text: async () => c.body,
      });
      const rules = await fetchRobotsTxt(`${c.domain}/robots.txt`);

      // 1. The parse shape. Without this the case cannot prove WHICH split it
      //    is exercising — a fixture that stopped splitting would silently make
      //    every verdict below vacuous.
      assert.deepEqual(
        rules.groups.map((g) => ({ agents: g.agents, allow: g.allow, disallow: g.disallow })),
        c.groups,
        `group parse for ${c.name} changed`,
      );

      // 2. The `*`-scoped compat surface unions every `*` group.
      assert.deepEqual(rules.disallow, c.flat.disallow, `flat disallow for ${c.name}`);
      assert.deepEqual(rules.allow, c.flat.allow, `flat allow for ${c.name}`);

      // 3. The observable verdicts — the only thing a crawler actually obeys.
      for (const [path, expected] of Object.entries(c.verdicts)) {
        assert.equal(
          isAllowed(`${c.domain}/${path}`, rules),
          expected,
          `isAllowed(/${path}) for ${c.name}`,
        );
      }
    });
  }

  it('the pin is not vacuous: every case splits into ≥2 groups on its own domain', () => {
    // why: a family pin whose cases stop splitting stops testing the merge —
    // `.find()` and `.filter()` would agree perfectly. Each case must assert a
    // real multi-group parse and carry at least one verdict, and no two cases
    // may share a domain or the robots cache collapses them into one parse.
    assert.ok(MERGE_CASES.length >= 4, 'the family must cover both gated branches and specificity');
    const domains = MERGE_CASES.map((c) => c.domain);
    assert.equal(new Set(domains).size, domains.length, 'each case needs its own domain');
    for (const c of MERGE_CASES) {
      assert.ok(c.groups.length >= 2, `${c.domain} no longer exercises a multi-group merge`);
      assert.ok(Object.keys(c.verdicts).length > 0, `${c.domain} asserts no verdict`);
    }
  });

  it('a `*`-only rules object with no matching group still allows — no universal block', () => {
    // why: the merge returns true when the match set is empty. An implementation
    // that flattened all groups regardless of token would instead evaluate every
    // crawler's rules against pagehaul, and this hand-built shape (no `groups`
    // key at all — the fetch-failure default from lib/robots.mjs:134) is the one
    // input that reaches the flat-array fallback branch.
    const rules = { disallow: [], allow: [], sitemap: null };
    assert.equal(isAllowed('https://merge-fallback.example.net/anything', rules), true);
  });
});
