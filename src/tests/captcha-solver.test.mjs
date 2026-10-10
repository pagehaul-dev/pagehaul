// SPDX-License-Identifier: MIT
// Pin-test for captcha-solver.mjs — registry mapping, honest no-key no-ops,
// and the 2captcha-compatible token-service API shape (submit → poll → token).
// Regression it prevents: (1) providers silently no-oping when PAGEHAUL_2CAPTCHA_KEY
// is set but the API shape is wrong; (2) registry losing a provider's failure
// reason; (3) Turnstile solve firing without a selector (always-fails bug).
// Mock-free except the token-service tests (real http server on 127.0.0.1).
// PAGEHAUL_SSRF_BYPASS is read at CALL time inside ssrf.mjs — mock URL needs it.

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  SOLVERS,
  TurnstileSolver,
  RecaptchaV2Solver,
  RecaptchaV3Solver,
  HCaptchaSolver,
  attemptCaptchaSolve,
} from '../lib/captcha-solver.mjs';

describe('captcha-solver registry', () => {
  it('registers 4 solvers in priority order', () => {
    assert.deepEqual(
      SOLVERS.map((s) => s.name),
      ['turnstile', 'recaptcha-v2', 'recaptcha-v3', 'hcaptcha'],
    );
  });

  it('maps captcha.mjs detection types to the right solvers', () => {
    const supports = (type) => SOLVERS.filter((s) => s.types.includes(type)).map((s) => s.name);
    assert.deepEqual(supports('Cloudflare Turnstile'), ['turnstile']);
    // v3 only fires when detection reports the v3 type (detectCaptcha never
    // returns 'reCAPTCHA v3' today — v3 stays dormant until a detector splits it)
    assert.deepEqual(supports('reCAPTCHA'), ['recaptcha-v2']);
    assert.deepEqual(supports('hCaptcha'), ['hcaptcha']);
    assert.deepEqual(supports('reCAPTCHA v3'), ['recaptcha-v3']);
    // honest: generic captcha has no solver
    assert.deepEqual(supports('Generic CAPTCHA'), []);
  });
});

describe('token-service solvers — honest no-key no-op', () => {
  const savedKey = process.env.PAGEHAUL_2CAPTCHA_KEY;

  // family-parametrized: all 3 token-service providers, not just one call-site
  for (const solver of [RecaptchaV2Solver, RecaptchaV3Solver, HCaptchaSolver]) {
    it(`${solver.name} reports honestly without PAGEHAUL_2CAPTCHA_KEY`, async () => {
      delete process.env.PAGEHAUL_2CAPTCHA_KEY;
      const result = await solver.solve({
        page: {},
        type: solver.types[0],
        sitekey: '0xabc',
        pageurl: 'https://example.com/',
      });
      assert.equal(result.success, false);
      assert.equal(result.token, null);
      assert.match(result.reason, /PAGEHAUL_2CAPTCHA_KEY/);
    });

    it(`${solver.name} reports missing sitekey honestly`, async () => {
      process.env.PAGEHAUL_2CAPTCHA_KEY = 'test-key';
      const result = await solver.solve({ page: {}, type: solver.types[0], sitekey: null });
      assert.equal(result.success, false);
      assert.match(result.reason, /sitekey/);
    });
  }

  it('restores PAGEHAUL_2CAPTCHA_KEY after no-key tests', () => {
    // why: the mock-server tests below need the key set
    if (savedKey !== undefined) process.env.PAGEHAUL_2CAPTCHA_KEY = savedKey;
  });
});

describe('token-service solvers — 2captcha-compatible API shape', () => {
  let base;
  let server;
  let savedKey;
  let savedUrl;

  before(async () => {
    savedKey = process.env.PAGEHAUL_2CAPTCHA_KEY;
    savedUrl = process.env.PAGEHAUL_2CAPTCHA_URL;
    process.env.PAGEHAUL_2CAPTCHA_KEY = 'test-key';
    // why: fake 2captcha — submit OK|123, poll CAPCHA_NOT_READY once then OK|tok
    let polls = 0;
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const u = new URL(req.url, 'http://x');
        // SEC pin (review fix): the API key travels in the POST body, never the
        // query string — proxies and TLS terminators log the URL line
        assert.equal(u.search.includes('test-key'), false, 'API key leaked into query string');
        if (u.pathname === '/in.php') {
          assert.equal(req.method, 'POST');
          assert.equal(form.get('key'), 'test-key');
          assert.equal(form.get('pageurl'), 'https://example.com/');
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('OK|123');
        } else if (u.pathname === '/res.php') {
          assert.equal(req.method, 'POST');
          assert.equal(form.get('id'), '123');
          polls++;
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end(polls === 1 ? 'CAPCHA_NOT_READY' : 'OK|tok');
        } else {
          res.writeHead(404);
          res.end('not found');
        }
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    server.unref();
    base = `http://127.0.0.1:${server.address().port}`;
    process.env.PAGEHAUL_2CAPTCHA_URL = base;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    if (savedKey !== undefined) process.env.PAGEHAUL_2CAPTCHA_KEY = savedKey;
    else delete process.env.PAGEHAUL_2CAPTCHA_KEY;
    if (savedUrl !== undefined) process.env.PAGEHAUL_2CAPTCHA_URL = savedUrl;
    else delete process.env.PAGEHAUL_2CAPTCHA_URL;
  });

  // family-parametrized over the 3 providers — one fix to the shared submit/poll
  // machinery must stay landed in every provider
  for (const solver of [RecaptchaV2Solver, RecaptchaV3Solver, HCaptchaSolver]) {
    it(`${solver.name} submits, polls, and returns the token`, async () => {
      const result = await solver.solve(
        { page: {}, type: solver.types[0], sitekey: '0xabc', pageurl: 'https://example.com/' },
        { timeout: 12_000 }, // 3 polls max at 5s interval — settles after 1 NOT_READY
      );
      assert.equal(result.success, true, `reason: ${result.reason}`);
      assert.equal(result.token, 'tok');
    });
  }

  it('preserves the service error slug on submit failure', async () => {
    // dedicated server: /in.php returns ERROR_WRONG_USER_KEY (real 2captcha shape)
    const errServer = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ERROR_WRONG_USER_KEY');
    });
    await new Promise((resolve) => errServer.listen(0, '127.0.0.1', resolve));
    errServer.unref();
    try {
      process.env.PAGEHAUL_2CAPTCHA_URL = `http://127.0.0.1:${errServer.address().port}`;
      const result = await RecaptchaV2Solver.solve({
        page: {},
        type: 'reCAPTCHA',
        sitekey: '0xabc',
        pageurl: 'https://example.com/',
      });
      assert.equal(result.success, false);
      assert.match(result.reason, /ERROR_WRONG_USER_KEY/);
    } finally {
      process.env.PAGEHAUL_2CAPTCHA_URL = base;
      errServer.closeAllConnections?.();
      await new Promise((resolve) => errServer.close(resolve));
    }
  });
});

// WHY a source-scan and not a behavioural pin (measured, not assumed): the poll guard is
// unreachable in a live call — the submit guard runs OUTSIDE the try/catch and throws before
// the poll loop is entered, and both URLs derive from one const `serviceUrl`, so there is no
// test-controllable input where submit validates and poll does not. A live blocked-URL case
// proves only the submit guard. The poll guard exists solely in the source, so its only
// observable proof is the source.
describe('both CAPTCHA fetch sites validate their URL (source-scan)', () => {
  const stripComments = (src) => {
    // state machine lifted from redact-urls-in-text.test.mjs — blank LINE-INITIAL comments
    // only, carry `/*` forward with inBlock, leave trailing comments in scope. A blanket
    // strip would gut the https:// literals this codebase is dense with.
    const code = [];
    let inBlock = false;
    for (const l of src.split('\n')) {
      const t = l.trimStart();
      if (inBlock) {
        code.push('');
        if (t.includes('*/')) inBlock = false;
      } else if (t.startsWith('/*')) {
        code.push('');
        if (!t.includes('*/', 2)) inBlock = true;
      } else if (t.startsWith('//')) {
        code.push('');
      } else {
        code.push(l);
      }
    }
    return code.join('\n');
  };

  it('assertUrlSafe guards BOTH the submit and the poll fetch site', () => {
    const src = readFileSync(new URL('../lib/captcha-solver.mjs', import.meta.url), 'utf8');
    const code = stripComments(src);

    // Premise axis 1 — name-anchoring: each regex matches its own variable name and NOT the
    // other's, so the two scans below cannot both be satisfied by the bare substring
    // `assertUrlSafe(` — a single guard on either site must fail one of them.
    const submitRe = /assertUrlSafe\(\s*submitUrl\.toString\(\)\s*\)/;
    const pollRe = /assertUrlSafe\(\s*pollUrl\.toString\(\)\s*\)/;
    const submitOnly = 'await assertUrlSafe(submitUrl.toString());';
    assert.match(submitOnly, submitRe);
    assert.doesNotMatch(submitOnly, pollRe, 'premise broken: poll regex matches the submit name');
    const pollOnly = 'await assertUrlSafe(pollUrl.toString());';
    assert.match(pollOnly, pollRe);
    assert.doesNotMatch(pollOnly, submitRe, 'premise broken: submit regex matches the poll name');

    // Premise axis 2 — comment-stripping: a line-initial `//` carrying the exact literal
    // matches BEFORE stripping and must NOT survive it. This is what makes a refactor that
    // "documents" the guard instead of coding it fail the scan below.
    const commentedOut = '  // await assertUrlSafe(pollUrl.toString());';
    assert.match(commentedOut, pollRe, 'premise broken: pre-strip literal must match');
    assert.doesNotMatch(stripComments(commentedOut), pollRe, 'comment survived the strip');
    assert.match(stripComments('    await assertUrlSafe(pollUrl.toString());'), pollRe);

    // The scan. A scan that passes green over a real defect is worse than no pin, so both
    // premise axes are checked above before this runs. Red on either site losing its guard:
    // submit is the cold-start block, poll is the 5s DNS-rebind window (POLL_INTERVAL_MS
    // === DNS_CACHE_TTL === 5000, and the poll POST carries the API key in its body).
    assert.match(code, submitRe, 'submit fetch site lost its assertUrlSafe (cold-start block)');
    assert.match(code, pollRe, 'poll fetch site lost its assertUrlSafe (rebind window reopens)');
  });
});

describe('attemptCaptchaSolve walker', () => {
  it('reports no-solver honestly for Generic CAPTCHA', async () => {
    const result = await attemptCaptchaSolve({}, 'Generic CAPTCHA', {});
    assert.equal(result.success, false);
    assert.match(result.reason, /no solver available/);
  });

  it('returns first success from the registry', async () => {
    // fake page with a CF challenge detection stub — TurnstileSolver runs
    // detection via page.evaluate; a page whose evaluate reports a turnstile
    // widget with no solveable elements fails soft, and the walker preserves
    // the last failure reason
    const fakePage = { evaluate: async () => null }; // no challenge visible
    const result = await attemptCaptchaSolve(fakePage, 'Cloudflare Turnstile', {});
    assert.equal(result.success, false);
    assert.match(result.reason, /no Cloudflare challenge visible/);
  });

  it('TurnstileSolver fails soft on a broken page (never throws)', async () => {
    const brokenPage = {
      evaluate: async () => {
        throw new Error('page closed');
      },
    };
    const result = await TurnstileSolver.solve({ page: brokenPage, type: 'Cloudflare Turnstile' });
    assert.equal(result.success, false);
    assert.match(result.reason, /no Cloudflare challenge visible/);
  });
});
