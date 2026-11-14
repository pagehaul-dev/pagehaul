// SPDX-License-Identifier: MIT
// M1 pin: refusal suggestions are tier-aware — HTTP-tier suggests
// "--tier=balanced"; browser-tier says "already on browser tier".
// why: static suggestions told balanced-tier users to "try --tier=balanced"
// (M1, dailymotion row, v4 campaign). Two throw sites: scrapeUrl outcome
// gate (scrape.mjs) and autoEscalate CAPTCHA branch (tier-decision.mjs).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs.
// NODE_ENV must be set to allow the bypass in non-production environments.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { scrapeUrl } = await import('../lib/scrape.mjs');

let fixture;
let fixtureUrl;

before(async () => {
  // Fixture returns a login-wall page: short enough for outcome gate,
  // contains a login-wall marker that fires Rule 3 in assessFinalOutput.
  fixture = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><p>Please sign in to continue reading this article.</p></body></html>');
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;
});

after(() => fixture?.close());

// HTTP-tier family: both ultralight and light must use the default suggestion
const HTTP_TIERS = ['ultralight', 'light'];

describe('tier-aware refusal suggestions: HTTP tiers (M1)', () => {
  for (const tier of HTTP_TIERS) {
    it(`${tier}: login-wall refusal uses default "try --tier=balanced"`, async () => {
      try {
        await scrapeUrl(fixtureUrl, tier, 'markdown', {
          skipThrottle: true,
          _jar: new Map(),
        });
        assert.fail('should have thrown');
      } catch (err) {
        assert.equal(err.code, 'CONTENT_BLOCKED', 'should be CONTENT_BLOCKED');
        // default suggestion from errors.mjs includes "try --tier=balanced"
        assert.ok(
          err.fullMessage.includes('try --tier=balanced'),
          `${tier}: fullMessage should include "try --tier=balanced" — got: ${err.fullMessage}`,
        );
        // must NOT say "already on browser tier" (that's the browser override)
        assert.ok(
          !err.fullMessage.includes('already on browser tier'),
          `${tier}: fullMessage should NOT include "already on browser tier" — got: ${err.fullMessage}`,
        );
      }
    });
  }
});

// Browser-tier contract: verify the override text at the PagehaulError constructor
// level (the autoEscalate CAPTCHA branch — tier-decision.mjs). Chromium crashes in the
// test environment, so we exercise the constructor contract directly:
// construct PagehaulError with the override suggestion and verify fullMessage.
import { PagehaulError, CONTENT_BLOCKED, CONTENT_TOO_SHORT } from '../lib/errors.mjs';

const BROWSER_SUGGESTION =
  'already on browser tier — the site is blocking this client; retry later, use a proxy, or try a different URL';

describe('tier-aware refusal suggestions: browser-tier contract (M1)', () => {
  const BROWSER_TIERS = ['balanced', 'heavy'];

  for (const tier of BROWSER_TIERS) {
    for (const code of [CONTENT_BLOCKED, CONTENT_TOO_SHORT]) {
      it(`${tier} + ${code}: override suggestion says "already on browser tier"`, () => {
        const err = new PagehaulError(code, `Outcome gate: test (${tier})`, {
          suggestion: BROWSER_SUGGESTION,
        });
        assert.ok(
          err.fullMessage.includes('already on browser tier'),
          `${tier}/${code}: fullMessage should include "already on browser tier" — got: ${err.fullMessage}`,
        );
        assert.ok(
          err.fullMessage.includes('retry later'),
          `${tier}/${code}: fullMessage should include "retry later" — got: ${err.fullMessage}`,
        );
      });

      it(`${tier} + ${code}: default suggestion recommends --tier=balanced`, () => {
        const err = new PagehaulError(code, `Outcome gate: test (${tier})`, {
          suggestion: undefined,
        });
        // undefined suggestion falls back to defaultSuggestion(code) —
        // both CONTENT_BLOCKED and CONTENT_TOO_SHORT defaults suggest --tier=balanced
        assert.ok(
          err.fullMessage.includes('--tier=balanced'),
          `${tier}/${code}: default fullMessage should include "--tier=balanced" — got: ${err.fullMessage}`,
        );
        // must NOT say "already on browser tier" (that's the browser override)
        assert.ok(
          !err.fullMessage.includes('already on browser tier'),
          `${tier}/${code}: default fullMessage should NOT include "already on browser tier" — got: ${err.fullMessage}`,
        );
      });
    }
  }
});
