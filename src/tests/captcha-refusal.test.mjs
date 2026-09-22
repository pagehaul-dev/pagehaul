// SPDX-License-Identifier: MIT
// ─── Captcha Refusal (V2r pin, campaign v4) ──────────────────────────────────
// why: 2026-09-12 sentinel gate — reddit served HTTP 200 + a "Prove your
// humanity" challenge to HTTP tiers; autoEscalate's CAPTCHA branch returned
// the challenge page as final content (exit 0: 892-char markdown, 1908-char
// json envelope). A tier result with captchaDetected === true is NEVER emitted
// as content — the branch refuses [CONTENT_BLOCKED] naming the captcha type.
// Sibling family (same invariant): the hasRealContent arms in the escalation
// loop (balanced tier) and in _raceWithBalanced pass a captcha-detected browser
// challenge on raw length alone — both are guarded in engine.mjs; this pin
// exercises the shared end-to-end path (scrapeUrl → autoEscalate → branch).
// Fixture is deliberately prose-rich (≥3 lines, a >80-char sentence line) so
// the downstream outcome gate's structural-poverty check does NOT catch it —
// the pin must fail if the branch (not the gate) regresses.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// local loopback target — SSRF validation must be bypassed for it (same
// pattern as robots-fetch-path.test.mjs; NODE_ENV unset = local dev)
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';
delete process.env.NODE_ENV;

// Mirrors the live reddit shape: reCAPTCHA script src (detectCaptcha →
// 'reCAPTCHA'), "Prove your humanity" marker, and challenge prose long enough
// to pass the outcome gate pre-fix — exactly the poverty escape that made the
// live rows dishonest (gate-blind) rather than merely short.
const CHALLENGE_HTML = `<!doctype html>
<html>
<head>
<title>Prove your humanity</title>
<script src="https://www.google.com/recaptcha/api.js" async defer></script>
</head>
<body>
<h1>Prove your humanity</h1>
<p>We've received multiple requests from your address. Before you can continue on to the page you requested, we need to make sure you are a real person and not an automated script.</p>
<p>Please complete the verification below and your request will be reviewed automatically.</p>
<p>If you believe this was a mistake, contact support and quote your request identifier.</p>
</body>
</html>`;

let server;
let baseUrl;

before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(CHALLENGE_HTML);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('V2r: autoEscalate refuses captcha-detected pages (never challenge-as-content)', () => {
  // the family: both dishonest sentinel rows — markdown body + json envelope
  const CASES = [{ format: 'markdown' }, { format: 'json' }];

  for (const { format } of CASES) {
    it(`throws CONTENT_BLOCKED naming the captcha type (${format})`, async () => {
      const { scrapeUrl } = await import('../lib/scrape.mjs');
      await assert.rejects(
        scrapeUrl(baseUrl, 'auto', format, { skipThrottle: true }),
        (err) =>
          err.code === 'CONTENT_BLOCKED' &&
          err.message.includes('reCAPTCHA') &&
          // the refusal must come from the CAPTCHA branch, not the outcome
          // gate backstop — gate refusal means the branch regressed
          !err.message.includes('Outcome gate'),
      );
    });
  }
});
