// SPDX-License-Identifier: MIT
// Pin-test for challenge-recovery.mjs — a strategy that cannot produce
// quality-passing content MUST report success:false so the strategy loop
// reaches 'tier-escalation' and the caller refuses.
//
// Regression it prevents: `_recoverViaTokenService` returned `{success:true}`
// carrying the still-challenged page. That short-circuited the strategy loop
// with `shouldEscalate:false`, so browser-extract.mjs took neither the
// `recovered` nor the `shouldEscalate` branch and returned the CAPTCHA page
// as scrape content. The two byte-identical `return {success:true}` lines hid
// it: the quality check was computed and then discarded.
//
// Family-parametrized over the recovery strategies, not the one reported
// site — pinning `_recoverViaTokenService` alone lets a sibling drift.
// Mock-free: fake `page` object (the functions already take one as a
// parameter) + a real 2captcha-shaped http server on 127.0.0.1.
// PAGEHAUL_SSRF_BYPASS is read at CALL time inside ssrf.mjs, so a 127.0.0.1
// solver URL needs it.

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { attemptChallengeRecovery } from '../lib/challenge-recovery.mjs';

// Still-challenged page: a real reCAPTCHA marker, no prose worth scoring.
const CHALLENGE_HTML =
  '<html><body><div class="g-recaptcha" data-sitekey="0xabc"></div>' +
  '<form action="/challenge">Verify you are human</form></body></html>';

function fakePage(html) {
  return {
    // extractSitekey() calls page.evaluate with a selector list
    evaluate: async () => '0xabc',
    content: async () => html,
    goto: async () => {},
    waitForLoadState: async () => {},
  };
}

describe('challenge recovery — strategies escalate instead of returning the challenge', () => {
  let server;
  let savedKey;
  let savedUrl;

  before(async () => {
    savedKey = process.env.PAGEHAUL_2CAPTCHA_KEY;
    savedUrl = process.env.PAGEHAUL_2CAPTCHA_URL;
    process.env.PAGEHAUL_2CAPTCHA_KEY = 'test-key';
    // 2captcha shape: in.php → OK|123, res.php → OK|tok on the first poll
    server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(req.url === '/in.php' ? 'OK|123' : 'OK|tok');
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    server.unref();
    process.env.PAGEHAUL_2CAPTCHA_URL = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    if (savedKey !== undefined) process.env.PAGEHAUL_2CAPTCHA_KEY = savedKey;
    else delete process.env.PAGEHAUL_2CAPTCHA_KEY;
    if (savedUrl !== undefined) process.env.PAGEHAUL_2CAPTCHA_URL = savedUrl;
    else delete process.env.PAGEHAUL_2CAPTCHA_URL;
  });

  // CASES = the strategy families, each paired with the escalation strategy
  // that must run after it. Every case asserts the SAME invariant: when the
  // strategy cannot yield quality-passing content, the loop must not stop
  // early — it must report shouldEscalate:true.
  const CASES = [
    { name: 'token-service-solver', strategy: 'token-service-solver' },
    { name: 'turnstile-solver', strategy: 'turnstile-solver' },
    { name: 'bounded-retry', strategy: 'bounded-retry' },
  ];

  for (const { name, strategy } of CASES) {
    it(`${name} does not stop the loop early on a still-challenged page`, async (t) => {
      // the token service is the slow path (5s poll interval) — bound it
      t.diagnostic(`exercising strategy: ${name}`);
      const result = await attemptChallengeRecovery({
        page: fakePage(CHALLENGE_HTML),
        url: 'https://example.com/',
        challenge: {
          type: 'captcha',
          subtype: 'reCAPTCHA',
          confidence: 0.8,
          recoverable: true,
          recoveryStrategies: [strategy, 'tier-escalation'],
        },
        options: { timeBudget: 20_000, log: () => {} },
      });

      // The load-bearing assertion. Old code returned success:true with the
      // captcha page → shouldEscalate:false → caller returns challenge as content.
      assert.equal(
        result.shouldEscalate,
        true,
        `${name} claimed a recovery the quality check rejected — shouldEscalate must stay true`,
      );
      // A strategy that failed must not smuggle content back to the caller
      assert.notEqual(result.success, true, `${name} reported success on a still-challenged page`);
    });
  }

  it('the escalation strategy reports shouldEscalate and no content', async () => {
    // guard: the family above proves the invariant only if the escalation
    // branch itself is reachable and contentless
    const result = await attemptChallengeRecovery({
      page: fakePage(CHALLENGE_HTML),
      url: 'https://example.com/',
      challenge: {
        type: 'captcha',
        subtype: 'reCAPTCHA',
        confidence: 0.8,
        recoverable: true,
        recoveryStrategies: ['tier-escalation'],
      },
      options: { log: () => {} },
    });
    assert.equal(result.shouldEscalate, true);
    assert.equal(result.success, false);
    assert.equal(result.content, undefined, 'escalation must not carry the challenge page');
  });
});
