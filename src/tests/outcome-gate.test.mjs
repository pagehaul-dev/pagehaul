// SPDX-License-Identifier: MIT
// ─── Outcome Gate Test ──────────────────────────────────────────────────────
// Validates assessFinalOutput: challenge pages exit nonzero at CLI chokepoint,
// long articles about WAFs pass (no false-positives), and the HTTP/MCP paths
// propagate CONTENT_BLOCKED.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { assessFinalOutput } from '../lib/tier-decision.mjs';

describe('assessFinalOutput', () => {
  it('passes real article content', () => {
    const longArticle = `
# Cloudflare

Cloudflare, Inc. is an American web infrastructure and website security company,
providing content delivery network services, DDoS mitigation, Internet security,
and distributed domain name server services.

Cloudflare's services sit between the visitor and the Cloudflare customer's
hosting provider, acting as a reverse proxy for websites. Depending on the
type of protocol used, Cloudflare either accepts or blocks HTTP requests on
the ports for plaintext HTTP or HTTPS.

## History

Cloudflare was founded in 2009 by Matthew Prince, Lee Holloway, and Michelle
Zatlyn. Prince and Holloway had previously worked on Project Honey Pot, a
distributed service for tracking web spam.

The company was initially incubated at the University of Illinois and later
accepted into Y Combinator's Summer 2010 batch. In September 2010, the company
was one of only two startups (out of over 1,000 applicants) selected to present
at the TechCrunch Disrupt conference.

## Technology

Cloudflare's network runs across 310+ cities in 120+ countries. As of 2024,
the company claims to handle approximately 20% of all web traffic globally.

Cloudflare's edge computing platform, Workers, allows developers to deploy
serverless applications across Cloudflare's global network. Workers run on V8
isolation-based technology.
`.trim();

    const result = assessFinalOutput(longArticle, { tier: 'ultralight' });
    assert.strictEqual(result.ok, true, 'Long article should pass');
    assert.strictEqual(result.reason, null);
  });

  it('passes short but valid content from selector extraction', () => {
    const shortSelector = '$49.99';
    const result = assessFinalOutput(shortSelector, { tier: 'ultralight', selector: '.price' });
    assert.strictEqual(result.ok, true, 'Selector-extracted short content should pass');
  });

  it('detects waf-challenge when detectWaf fires + structural poverty', () => {
    // Simulate a short page with WAF challenge markers
    const challenge =
      'Just a moment... Checking your browser. Please enable JavaScript and cookies.';
    const result = assessFinalOutput(challenge, { tier: 'balanced' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, 'waf-challenge');
  });

  it('passes a LONG article that mentions Cloudflare challenge text (no false-positive)', () => {
    // A page ABOUT Cloudflare that quotes challenge text but is structurally rich
    const articleAboutWaf = `
# How Cloudflare WAF Works

Cloudflare's Web Application Firewall (WAF) protects websites from common attacks.
When a request is suspicious, Cloudflare may present a challenge page.

The typical challenge page displays "Just a moment..." and "Checking your browser"
before allowing access. This is Cloudflare's bot management system at work.

## Configuration

To configure the WAF, navigate to the Cloudflare dashboard and select the
Security tab. From there, you can create custom rules, configure rate limiting,
and manage firewall rulesets.

Cloudflare's WAF uses a combination of signature-based detection and behavioral
analysis to identify and block malicious traffic. The system processes millions
of requests per second across its global network of data centers.

### Bot Management

Cloudflare's bot management product distinguishes between good bots (search
engine crawlers, monitoring services) and bad bots (scrapers, credential
stuffing, DDoS). The system uses machine learning to classify bot behavior.

For developers working with Cloudflare's API, the WAF can be configured
programmatically using the Cloudflare API. This allows for automated rule
management and integration with CI/CD pipelines.
`.trim();

    const result = assessFinalOutput(articleAboutWaf, { tier: 'ultralight' });
    assert.strictEqual(
      result.ok,
      true,
      'Long article about WAFs should pass — structural corroboration prevents false-positive',
    );
  });

  it('detects too-short on browser tier with very short output', () => {
    const result = assessFinalOutput('Hi', { tier: 'balanced' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, 'too-short');
  });

  it('does NOT fire too-short on HTTP tier (detector-leads rule)', () => {
    // HTTP tiers are exempt from length-only gating
    const result = assessFinalOutput('Hi', { tier: 'ultralight' });
    assert.strictEqual(result.ok, true, 'HTTP tier should not fire too-short on length alone');
  });

  // ─── V3 family pin: every tier value that can reach the gate ────────────────
  // why sibling-parametrized: v3 campaign finding V3 — zero existing cases passed
  // tier:'auto', so the literal `tier === 'balanced' || tier === 'heavy'` check
  // exempted auto-escalated browser scrapes from the length gate. A fix touching
  // one tier's gating must pin ALL tier values or the family silently drifts.
  describe('Rule 4 family: short payload is gated for every browser-resident tier', () => {
    for (const tier of ['balanced', 'heavy', 'auto']) {
      it(`too-short fires for tier='${tier}'`, () => {
        const result = assessFinalOutput('Hi', { tier });
        assert.strictEqual(result.ok, false, `tier='${tier}' must gate short output`);
        assert.strictEqual(result.reason, 'too-short');
      });
    }
    for (const tier of ['ultralight', 'light']) {
      it(`too-short does NOT fire for tier='${tier}' (detector-leads rule)`, () => {
        const result = assessFinalOutput('Hi', { tier });
        assert.strictEqual(result.ok, true, `HTTP tier '${tier}' is length-exempt`);
      });
    }
  });

  it('detects captcha markers with structural poverty', () => {
    const captcha =
      'Please complete the captcha to verify you are human. CAPTCHA verification required.';
    const result = assessFinalOutput(captcha, { tier: 'balanced' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, 'captcha');
  });

  it('detects login-wall markers with structural poverty', () => {
    const loginWall = 'Sign in to continue reading. Log in to view this article. Please sign in.';
    const result = assessFinalOutput(loginWall, { tier: 'balanced' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, 'login-wall');
  });

  it('selector exemption skips length arm', () => {
    // A .price selector legitimately yields a short string
    const short = '$9.99';
    const result = assessFinalOutput(short, { tier: 'balanced', selector: '.price' });
    assert.strictEqual(
      result.ok,
      true,
      'Selector-exempted content should pass even on browser tier',
    );
  });

  // ─── Format awareness (council F2b): gate the payload, not the wrapper ───

  it('json envelope no longer masks too-short browser-tier output', () => {
    // Envelope metadata alone is >50 chars; the content field is empty.
    const envelope = JSON.stringify({
      url: 'https://example.com/article',
      title: 'Just a moment...',
      content: '',
      textLength: 0,
    });
    const result = assessFinalOutput(envelope, { tier: 'balanced', format: 'json' });
    assert.strictEqual(
      result.ok,
      false,
      'Rule 4 must score the content field, not the envelope — empty content must not pass',
    );
  });

  it('json format passes when the content field is substantial', () => {
    const envelope = JSON.stringify({
      url: 'https://example.com/article',
      content: 'Real content here. '.repeat(40),
      textLength: 960,
    });
    const result = assessFinalOutput(envelope, { tier: 'balanced', format: 'json' });
    assert.strictEqual(result.ok, true);
  });

  it('html format: challenge markup with no real text is caught', () => {
    // Tags stripped → payload is whitespace; a browser tier must flag it.
    const challengeHtml =
      '<html><head><title>Just a moment...</title></head><body><div class="cf-challenge"></div><script>var x=1;</script></body></html>';
    const result = assessFinalOutput(challengeHtml, { tier: 'heavy', format: 'html' });
    assert.strictEqual(result.ok, false, 'html challenge must not pass via tag-length padding');
  });

  it('html format passes real article markup', () => {
    const html = `<html><body><article><p>${'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. '.repeat(3)}</p><p>${'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate. '.repeat(3)}</p></article></body></html>`;
    const result = assessFinalOutput(html, { tier: 'heavy', format: 'html' });
    assert.strictEqual(result.ok, true);
  });
});

// ─── CLI exit-code contract ──────────────────────────────────────────────────
// Council finding: every existing gate test called assessFinalOutput as a pure
// function — deleting the throw sites kept the suite green. This test exercises
// the real CLI chokepoint: challenge HTML served by a local server must produce
// a nonzero exit code with the CONTENT_BLOCKED code on stderr.
describe('outcome gate — CLI exit code', () => {
  it('exits nonzero with [CONTENT_BLOCKED] on challenge page', async () => {
    const { createServer } = await import('node:http');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    const challengeHtml = `<!DOCTYPE html><html><head><title>Just a moment...</title></head>
<body><div><noscript>Enable JavaScript and cookies to continue. cf-challenge</noscript>
Please stand by, while we are checking your browser. Verification required.</div></body></html>`;
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(challengeHtml);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/challenge`;

    try {
      const cli = fileURLToPath(new URL('../scrape.mjs', import.meta.url));
      // tier=light keeps this off the browser path; WAF text + structural poverty
      // fires Rule 1 regardless of tier.
      // SSRF_BYPASS: test-scoped (NODE_ENV unset) — the gate must still fire
      // on localhost mock servers, exactly like integration-engine.test.mjs.
      await execFileAsync(process.execPath, [cli, 'scrape', url, '--tier=light'], {
        timeout: 15000,
        env: { ...process.env, NODE_ENV: 'test', PAGEHAUL_SSRF_BYPASS: '1' },
      });
      assert.fail('expected CLI to exit nonzero on challenge page');
    } catch (err) {
      assert.notStrictEqual(err.code, 'ERR_CHILD_PROCESS_EXIT', 'unreachable');
      assert.notStrictEqual(err.code, 0, 'CLI must not exit 0 on challenge content');
      assert.ok(
        (err.stderr || '').includes('CONTENT_BLOCKED') ||
          (err.stderr || '').includes('waf-challenge'),
        `stderr should carry the gate code — got: ${err.stderr}`,
      );
    } finally {
      server.close();
    }
  });
});
