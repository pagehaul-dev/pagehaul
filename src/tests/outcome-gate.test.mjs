// SPDX-License-Identifier: MIT
// ─── Outcome Gate Test ──────────────────────────────────────────────────────
// Validates assessFinalOutput: challenge pages exit nonzero at CLI chokepoint,
// long articles about WAFs pass (no false-positives), and the HTTP/MCP paths
// propagate CONTENT_BLOCKED.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assessFinalOutput } from '../lib/engine.mjs';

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
});
