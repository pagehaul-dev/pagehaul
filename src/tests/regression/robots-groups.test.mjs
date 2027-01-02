// SPDX-License-Identifier: MIT
// ─── RFC 9309 robots.txt User-agent group scoping ───────────────────────────
// Regression: parser merged ALL groups into flat pool — cross-group rules
// competed and the longer-pattern-wins heuristic gave wrong results.
// RFC 9309 §2.2.2: consecutive User-agent lines form one group; only the
// matching group's rules apply.
//
// T46 class 7 — this file previously carried a test asserting that rules
// preceding the first `User-agent:` line belong to an "implicit * group". That
// is stale and it was measuring nothing at all; both are recorded in the header
// of the CASES block below. The pin that replaced it is family-parametrized
// over the two gated branches in lib/robots.mjs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// Mock ssrf.mjs to avoid DNS — same pattern as cache-robots.test.mjs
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

// Google-style: Twitterbot gets Allow: /search; * gets Disallow: /search
const GOOGLE_SHAPE = `User-agent: Twitterbot
Allow: /search

User-agent: *
Disallow: /search
Allow: /info`;

/**
 * The pre-`User-agent` rule family — T46 class 7.
 *
 * RFC 9309 §2.2.2 is explicit, twice over:
 *   · "The crawler SHOULD ignore 'disallow' and 'allow' rules that are not in
 *     any group (for example, any rule that precedes the first user-agent
 *     line)."  (§2.2.2, RFC text lines 295-297)
 *   · The §2.2 grammar — `group = startgroupline *(startgroupline/emptyline)
 *     *(rule/emptyline)` (RFC text lines 131-138) — makes a `group` unable to
 *     BEGIN with a rule. A leading rule is not a malformed group; it is not a
 *     group at all. That is what makes the "implicit * group" reading
 *     unparseable, independently of the SHOULD.
 * §2.2.1 closes the third case: no matching group and no `*` group means
 * "no rules apply" (lines 241-243) — not "apply the stray rule".
 *
 * The convention this replaced has no normative source: Google's published
 * robots.txt spec is silent on pre-user-agent rules and defers to RFC 9309, and
 * the 1994/1997 robotstxt.org material has no such rule. It is folklore about
 * what old parsers did.
 *
 * WHY THIS FAMILY IS SHAPED THE WAY IT IS. lib/robots.mjs gates TWO branches on
 * `seenAgent` (the `disallow` branch and the `allow` branch). Pinning only one
 * would let the sibling rot — the campaign's family rule. So C1 pins the
 * `disallow` branch with a real `*` group present, C2 pins the `allow` branch
 * the same way, and C3 pins the no-`*`-group shape.
 *
 * WHY THE `groups` SHAPE ASSERTION IS LOAD-BEARING, NOT DECORATIVE. Measured: a
 * verdict-only variant of this pin (isAllowed assertions alone, no shape) is
 * 0 RED / 3 false-green against the guard-deletion mutation, because that
 * mutation keeps the stray rule in an `agents: []` group which `isAllowed`
 * never selects — the verdict stays correct while the parse is wrong. The
 * `every()` absence guard below is what closes that hole: it requires the
 * stray rule to be ABSENT FROM EVERY GROUP, not merely from the selected one.
 * Do not "simplify" this pin down to its verdicts.
 *
 * WHY EACH CASE GETS ITS OWN DOMAIN. `fetchRobotsTxt` caches by DOMAIN
 * (lib/robots.mjs:55,60). The version of this file that preceded the pin used
 * `https://example.com/robots.txt` in every test, so the first fixture was
 * served to all of them and the pre-UA test never parsed its own fixture at
 * all — it asserted against a stale cached parse. Same convention as
 * cache-robots.test.mjs:86,95,108-109.
 */
const PRE_UA_CASES = [
  {
    // C1 — the `disallow` branch, with a real `*` group behind it.
    name: 'C1 pre-UA Disallow is dropped, not merged into the * group',
    domain: 'https://c1-preua-disallow.example.net',
    body: `Disallow: /secret
User-agent: *
Disallow: /public`,
    groups: [{ agents: ['*'], allow: [], disallow: ['/public'] }],
    flatDisallow: ['/public'],
    // /secret allowed (stray rule ignored), /public blocked (the real * group).
    verdicts: { secret: true, public: false },
    stray: '/secret',
  },
  {
    // C2 — the OTHER gated branch. Without this the `allow` guard can rot
    // independently of the `disallow` guard.
    name: 'C2 pre-UA Allow is dropped and does not un-block the * group',
    domain: 'https://c2-preua-allow.example.net',
    // The stray path is deliberately one that appears NOWHERE else in the
    // fixture. An earlier draft used `/secret` for the stray Allow while the
    // real `*` group legitimately disallowed `/secret` — the absence guard then
    // RED on correct code, because it could not tell the stray occurrence from
    // the legitimate one. A pin that fails on correct code gets reverted, and
    // the regression ships again.
    body: `Allow: /stray-allow
User-agent: *
Disallow: /secret`,
    groups: [{ agents: ['*'], allow: [], disallow: ['/secret'] }],
    flatDisallow: ['/secret'],
    // /secret blocked: the stray Allow must not become the selected group's rule.
    verdicts: { secret: false },
    stray: '/stray-allow',
  },
  {
    // C3 — no `*` group anywhere, so §2.2.1 "no rules apply" governs.
    name: 'C3 pre-UA rule with no * group at all is dropped (no rules apply)',
    domain: 'https://c3-preua-nogroup.example.net',
    // Same reason as C2: `/stray-disallow` appears nowhere else, so its absence
    // is unambiguous. Googlebot's legitimate `Allow: /secret` is untouched by it.
    body: `Disallow: /stray-disallow
User-agent: Googlebot
Allow: /secret`,
    groups: [{ agents: ['googlebot'], allow: ['/secret'], disallow: [] }],
    flatDisallow: [],
    // pagehaul is neither Googlebot nor *, so nothing applies → allowed.
    verdicts: { secret: true },
    stray: '/stray-disallow',
  },
];

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('RFC 9309 group scoping', () => {
  it('fetchRobotsTxt returns groups array', async () => {
    if (!hasMockModule) return;
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => GOOGLE_SHAPE,
    });
    const rules = await fetchRobotsTxt('https://shape-a.example.net/robots.txt');
    assert.ok(Array.isArray(rules.groups), 'rules must have groups array');
    assert.ok(rules.groups.length >= 2, 'Google-shape has 2 groups');
  });

  it('flat disallow/allow contain ONLY the * group rules', async () => {
    if (!hasMockModule) return;
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => GOOGLE_SHAPE,
    });
    const rules = await fetchRobotsTxt('https://shape-b.example.net/robots.txt');
    // * group: Disallow: /search, Allow: /info
    assert.ok(rules.disallow.includes('/search'), 'flat disallow has /search from * group');
    assert.ok(rules.allow.includes('/info'), 'flat allow has /info from * group');
    // Twitterbot group: Allow: /search — must NOT appear in flat arrays
    assert.ok(
      !rules.allow.includes('/search'),
      'flat allow must NOT contain cross-group rules (Twitterbot Allow: /search)',
    );
  });

  it('blocks cross-group leak: Twitterbot Allow /search does NOT override * Disallow /search', () => {
    if (!hasMockModule) return;
    // Manually constructed rules matching Google-shape parsing
    const rules = {
      groups: [
        { agents: ['twitterbot'], allow: ['/search'], disallow: [] },
        { agents: ['*'], allow: ['/info'], disallow: ['/search'] },
      ],
      disallow: ['/search'],
      allow: ['/info'],
      sitemap: null,
    };
    // pagehaul falls into * group — /search is disallowed
    assert.equal(isAllowed('https://example.com/search', rules), false);
    // /info is explicitly allowed
    assert.equal(isAllowed('https://example.com/info', rules), true);
  });

  it('pagehaul group wins over * when present', () => {
    if (!hasMockModule) return;
    const rules = {
      groups: [
        { agents: ['pagehaul'], allow: ['/docs/*'], disallow: ['/admin'] },
        { agents: ['*'], allow: ['/admin'], disallow: ['/docs/*'] },
      ],
      disallow: ['/docs/*'],
      allow: ['/admin'],
      sitemap: null,
    };
    // pagehaul group: Allow /docs/* → /docs/api.html is allowed
    assert.equal(isAllowed('https://example.com/docs/api.html', rules), true);
    // pagehaul group: Disallow /admin → /admin is blocked
    assert.equal(isAllowed('https://example.com/admin', rules), false);
  });

  it('falls back to * group when no pagehaul group exists', () => {
    if (!hasMockModule) return;
    const rules = {
      groups: [{ agents: ['*'], allow: [], disallow: ['/groups'] }],
      disallow: ['/groups'],
      allow: [],
      sitemap: null,
    };
    assert.equal(isAllowed('https://example.com/groups', rules), false);
    assert.equal(isAllowed('https://example.com/page', rules), true);
  });
});

// T46 class 7 — the family pin. Separate describe so its names read as the
// regression they prevent rather than mixing into the group-scoping suite.
describe('T46 class 7 — rules preceding the first User-agent line are ignored (RFC 9309 §2.2.2)', () => {
  for (const c of PRE_UA_CASES) {
    it(c.name, async () => {
      if (!hasMockModule) return;
      globalThis.fetch = async () => ({
        ok: true,
        headers: { get: () => null },
        text: async () => c.body,
      });
      const rules = await fetchRobotsTxt(`${c.domain}/robots.txt`);

      // 1. The exact parse shape. `agents` is always an ARRAY in robots.mjs:96
      //    (`currentGroup.agents.push(...)` into an array literal initialised at
      //    :80) — asserting a bare string here would RED on correct code.
      assert.deepEqual(
        rules.groups.map((g) => ({ agents: g.agents, allow: g.allow, disallow: g.disallow })),
        c.groups,
        `group parse for ${c.name} changed`,
      );

      // 2. The stray rule must be ABSENT FROM EVERY GROUP. This is the
      //    load-bearing half: guard-deletion keeps the rule in an `agents: []`
      //    group that isAllowed never selects, so verdict-only pins stay green
      //    against it (measured 0 RED / 3 false-green).
      assert.ok(
        rules.groups.every((g) => !g.disallow.includes(c.stray) && !g.allow.includes(c.stray)),
        `the rule preceding the first User-agent line (${c.stray}) must be dropped ` +
          'from ALL groups, not merely from the selected one (RFC 9309 §2.2.2)',
      );

      // 3. The flat arrays derive from the * group only (robots.mjs:118-120).
      assert.deepEqual(rules.disallow, c.flatDisallow, `flat disallow for ${c.name}`);

      // 4. The observable verdicts.
      for (const [path, expected] of Object.entries(c.verdicts)) {
        assert.equal(
          isAllowed(`${c.domain}/${path}`, rules),
          expected,
          `isAllowed(/${path}) for ${c.name}`,
        );
      }
    });
  }

  it('the pin is not vacuous: every case carries a stray rule and a distinct domain', () => {
    // why: a family pin over an empty list, or over cases that all share one
    // domain (which the robots domain cache would collapse into a single
    // parse), would pass green while checking nothing. Cheap to state, and it
    // is the failure this file already shipped once.
    assert.ok(PRE_UA_CASES.length >= 2, 'the family must cover both gated branches');
    const domains = PRE_UA_CASES.map((c) => c.domain);
    assert.equal(new Set(domains).size, domains.length, 'each case needs its own domain');
    for (const c of PRE_UA_CASES) {
      assert.ok(c.stray, `${c.domain} carries no stray rule to be dropped`);
      assert.ok(Object.keys(c.verdicts).length > 0, `${c.domain} asserts no verdict`);
    }
  });
});
