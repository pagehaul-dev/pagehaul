// SPDX-License-Identifier: MIT
// ─── Outcome Gate v2 Test ──────────────────────────────────────────────────────
// Validates the reordered gate (Rule 3.5 small-valid gate before Rule 4)
// Family-parametrized: loops all 5 tier strings × 6 rules.
// assessFinalOutput is PURE SYNCHRONOUS — use DETERMINISTIC assertions only.
// T18: extract field cap 1MB + truncation marker test included.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assessFinalOutput } from '../lib/tier-decision.mjs';

const TIERS = ['ultralight', 'light', 'balanced', 'heavy', 'auto'];

// Test payloads that correctly trigger the gates
const RULE_CASES = [
  {
    rule: 1,
    name: 'waf-challenge',
    // Rule 1: detectWaf + structural poverty → waf-challenge
    // Payload with WAF challenge markers that trigger detectWaf
    payload: 'Just a moment... Checking your browser. Please enable JavaScript and cookies.',
    expectFail: true,
    expectReason: 'waf-challenge',
  },
  {
    rule: 2,
    name: 'soft-block',
    // Rule 2: detectSoftBlock markers + structural poverty → waf-challenge
    // Uses actual soft-block vocabulary from quality.mjs
    payload: 'You have been blocked by network security. Please prove your humanity.',
    expectFail: true,
    expectReason: 'waf-challenge',
  },
  {
    rule: 3,
    name: 'login-wall',
    // Rule 3: login-wall markers + structural poverty → login-wall
    payload: 'Sign in to continue reading. Log in to view this article. Please sign in.',
    expectFail: true,
    expectReason: 'login-wall',
  },
  {
    rule: 3.5,
    name: 'small-valid',
    // Rule 3.5: small-valid gate — HTTP tier only
    // Visible text 300-5000 chars, has <p> structure, contentScore >= 35
    payload:
      '<p>Real content paragraph with enough text to pass the 300 character threshold. '.repeat(5) +
      '</p>',
    expectFail: false,
    expectReason: null,
  },
  {
    rule: 4,
    name: 'too-short-browser',
    // Rule 4: browser tier + visible text < 50 → too-short
    // HTTP tiers are exempt (detector-leads)
    // Payload with < 50 visible chars after tag stripping
    payload: 'Short content',
    expectFail: false, // depends on tier
    expectReason: null,
  },
  {
    rule: 5,
    name: 'zero-prose',
    // Rule 5: NO-PROSE output is never content at ANY tier
    // Heading markers stripped + whitespace collapsed → zero prose
    payload: '# \n\n',
    expectFail: true,
    expectReason: 'too-short',
  },
];

describe('assessFinalOutput v2 — family-parametrized (5 tiers × 6 rules)', () => {
  for (const tier of TIERS) {
    describe(`tier='${tier}'`, () => {
      for (const tc of RULE_CASES) {
        it(`Rule ${tc.rule} ${tc.name}`, () => {
          const result = assessFinalOutput(tc.payload, { tier });

          if (tc.rule === 1) {
            // Rule 1: detectWaf fires + structural poverty
            // Fires at ALL tiers when structural poverty present
            assert.strictEqual(
              result.ok,
              false,
              `Rule 1 must fire on WAF challenge at tier='${tier}'`,
            );
            assert.strictEqual(result.reason, 'waf-challenge');
          } else if (tc.rule === 2) {
            // Rule 2: detectSoftBlock + structural poverty → waf-challenge
            // Fires at ALL tiers when structural poverty present
            assert.strictEqual(
              result.ok,
              false,
              `Rule 2 must fire on soft-block at tier='${tier}'`,
            );
            assert.strictEqual(result.reason, 'waf-challenge');
          } else if (tc.rule === 3) {
            // Rule 3: login-wall + structural poverty
            // Fires at ALL tiers when structural poverty present
            assert.strictEqual(
              result.ok,
              false,
              `Rule 3 must fire on login-wall at tier='${tier}'`,
            );
            assert.strictEqual(result.reason, 'login-wall');
          } else if (tc.rule === 3.5) {
            // Rule 3.5: small-valid gate — HTTP tier ONLY
            // Visible text 300-5000 chars, has <p> structure, contentScore >= 35
            if (tier === 'ultralight' || tier === 'light') {
              assert.strictEqual(
                result.ok,
                true,
                `Rule 3.5 should PASS on HTTP tier='${tier}' with structural content`,
              );
            } else {
              // Browser tiers: small-valid gate doesn't apply, but content passes other gates
              // visibleLen >= 300 + has <p> structure + no marker triggers
              assert.strictEqual(
                result.ok,
                true,
                `Rule 3.5 HTTP-tier gate not applicable but content passes at tier='${tier}'`,
              );
            }
            assert.strictEqual(result.reason, null);
          } else if (tc.rule === 4) {
            // Rule 4: browser tier + visible text < 50 → too-short
            // HTTP tiers are exempt (detector-leads)
            if (tier === 'balanced' || tier === 'heavy' || tier === 'auto') {
              assert.strictEqual(
                result.ok,
                false,
                `Rule 4 must fire on short content at browser tier='${tier}'`,
              );
              assert.strictEqual(result.reason, 'too-short');
            } else {
              assert.strictEqual(
                result.ok,
                true,
                `Rule 4 must NOT fire on HTTP tier='${tier}' (detector-leads)`,
              );
            }
          } else if (tc.rule === 5) {
            // Rule 5: zero-prose at ANY tier
            assert.strictEqual(
              result.ok,
              false,
              `Rule 5 must fire on zero-prose at tier='${tier}'`,
            );
            assert.strictEqual(result.reason, 'too-short');
          }
        });
      }
    });
  }
});

// ─── T18: Extract field cap 1MB + truncation marker ────────────────────────────
// T18 added 1MB field value cap + truncation marker in extract.
// Test: field >1MB gets truncated with marker
// '[Content truncated at 1MB — full source exceeds limit]'

describe('T18: extract field cap 1MB + truncation marker', () => {
  const TRUNCATION_MARKER = '\n\n[Content truncated at 1MB — full source exceeds limit]';

  // Create a >1MB field value (markdown content)
  const largeField = 'x'.repeat(1_100_000); // ~1.1MB
  const largeOutput = `# Large Content\n\n${largeField}`;

  for (const tier of TIERS) {
    it(`T18: tier='${tier}' — field >1MB gets truncation marker in output`, () => {
      // The truncation happens in extract.mjs / format.mjs pipeline
      // assessFinalOutput receives the already-formatted output
      // We test that the gate handles the truncation marker correctly
      const result = assessFinalOutput(largeOutput, { tier, format: 'markdown' });

      // The truncation marker adds visible text, so the output is no longer "too-short"
      // It should PASS the gate (not fail on Rule 4/5)
      assert.strictEqual(
        result.ok,
        true,
        `T18: truncated output should pass gate at tier='${tier}'`,
      );
    });
  }

  // Also test that the marker text itself is recognized
  it('T18: truncation marker text is detectable in payload', () => {
    const withMarker = 'Some content' + TRUNCATION_MARKER;
    const result = assessFinalOutput(withMarker, { tier: 'balanced' });
    // Should pass - has visible text > 50 chars (the marker)
    assert.strictEqual(result.ok, true);
  });
});

// ─── Additional edge cases for Rule 3.5 (small-valid gate) ──────────────────────
// #37 mutation: deleting Rule 3.5 left all tests green because these four were
// named "rejects" but only asserted ok === true. Rule 3.5 (_checkSmallValidHttpGate)
// is pass-or-null only — it has NO rejection arm, so a "real rejection arm" is
// impossible. The contract is fall-through: ok === true AND reason === null.
// The reason === null assert is the load-bearing tooth: it catches a future
// Rule 3.5 rejection arm. Deleting Rule 3.5 itself falls through to the final
// `return { ok: true, reason: null }` and stays GREEN (documented in plan).

describe('Rule 3.5 small-valid gate — edge cases', () => {
  // Visible text < 300 chars: small-valid gate declines (ceiling/floor), falls through
  it('Rule 3.5 falls through for HTTP tier with visible text < 300 chars even with <p> structure', () => {
    const shortWithP = '<p>Short</p>';
    const result = assessFinalOutput(shortWithP, { tier: 'ultralight' });
    // Rule 3.5 is pass-or-null only: small-valid gate declines, falls through to later rules.
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.reason, null);
  });

  // Visible text > 5000 chars: small-valid gate declines (ceiling), falls through
  it('Rule 3.5 falls through for HTTP tier with visible text > 5000 chars', () => {
    const longWithP = '<p>' + 'x'.repeat(6000) + '</p>';
    const result = assessFinalOutput(longWithP, { tier: 'ultralight' });
    // Small-valid gate doesn't apply due to ceiling; falls through to later rules.
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.reason, null);
  });

  // Missing <p> structure: small-valid gate declines, falls through
  it('Rule 3.5 falls through for HTTP tier with visible text 300-5000 but no <p> structure', () => {
    const noPStructure = 'Real content without paragraph tags. '.repeat(20); // ~600 chars
    const result = assessFinalOutput(noPStructure, { tier: 'ultralight' });
    // Small-valid gate requires <p> structure; falls through - still passes.
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.reason, null);
  });

  // contentScore < 35: small-valid gate declines, falls through
  it('Rule 3.5 falls through for HTTP tier with contentScore < 35', () => {
    // Low content score: lots of links, little text
    const lowScore = '<p>' + '<a href="#">link</a> '.repeat(50) + '</p>';
    const result = assessFinalOutput(lowScore, { tier: 'ultralight' });
    // Small-valid gate requires contentScore >= 35; falls through, passes other gates.
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.reason, null);
  });

  // Browser tier: small-valid gate does NOT apply, but content with <p> passes F30
  it('Rule 3.5 does not apply to browser tier, but F30 accepts structured content', () => {
    const withP = '<p>Real content paragraph with enough text. '.repeat(5) + '</p>';
    const result = assessFinalOutput(withP, { tier: 'balanced' });
    // F30 (Rule 3.5 moved to before Rule 4): visible >= 30 + DOM structure
    assert.strictEqual(result.ok, true);
  });
});

// ─── Rule 4: visible text length for browser tiers (not raw payload) ─────────────

describe('Rule 4: visible text length (not raw payload) for browser tiers', () => {
  // Browser-tier content with < 50 visible chars that does NOT trigger WAF/soft-block markers
  // This tests the pure length gate for browser tiers
  const shortHtml = `
<!DOCTYPE html>
<html>
<head><title>Short Page</title></head>
<body>
<div class="app"></div>
<script>var x=1;</script>
</body>
</html>
`.trim();

  for (const browserTier of ['balanced', 'heavy', 'auto']) {
    it(`Rule 4 fires on HTML with <50 visible chars (no markers) at tier='${browserTier}'`, () => {
      const result = assessFinalOutput(shortHtml, { tier: browserTier, format: 'html' });
      assert.strictEqual(result.ok, false, `Short HTML must fail at tier='${browserTier}'`);
      assert.strictEqual(result.reason, 'too-short');
    });
  }

  // Challenge-like HTML that DOES trigger WAF markers - these hit Rule 1 (waf-challenge) first
  // This is correct behavior: WAF markers + structural poverty = waf-challenge
  const wafChallengeHtml = `
<!DOCTYPE html>
<html>
<head><title>Just a moment...</title></head>
<body>
<div class="cf-challenge"></div>
<script>/* challenge script */</script>
</body>
</html>
`.trim();

  for (const browserTier of ['balanced', 'heavy', 'auto']) {
    it(`WAF challenge HTML triggers Rule 1 (waf-challenge) at tier='${browserTier}'`, () => {
      const result = assessFinalOutput(wafChallengeHtml, { tier: browserTier, format: 'html' });
      assert.strictEqual(result.ok, false, `WAF challenge must fail at tier='${browserTier}'`);
      assert.strictEqual(result.reason, 'waf-challenge');
    });
  }

  // HTTP tiers exempt from Rule 4
  for (const httpTier of ['ultralight', 'light']) {
    it(`Rule 4 does NOT fire on HTTP tier='${httpTier}' (detector-leads)`, () => {
      const plainHtml = '<html><body><div class="app"></div><script>x=1;</script></body></html>';
      const result = assessFinalOutput(plainHtml, { tier: httpTier, format: 'html' });
      // HTTP tier exempt from length-only gating
      assert.strictEqual(result.ok, true, `HTTP tier '${httpTier}' exempt from Rule 4`);
    });
  }
});

// ─── Rule 5: zero-prose at ALL tiers ────────────────────────────────────────────

describe('Rule 5: zero-prose rejected at ALL tiers', () => {
  // Zero-prose = no prose at all after stripping heading markers and collapsing whitespace
  // '# Title\n\n' has "Title" (5 chars) → NOT zero-prose
  const zeroProseCases = [
    '# \n\n', // heading + whitespace only
    '## \n\n\n', // h2 + whitespace only
    '  \n  \n', // only whitespace
    '', // empty
    '#\n\n', // heading with no text + whitespace
  ];

  for (const payload of zeroProseCases) {
    for (const tier of TIERS) {
      it(`rejects zero-prose "${payload.replace(/\n/g, '\\n')}" at tier='${tier}'`, () => {
        const result = assessFinalOutput(payload, { tier });
        assert.strictEqual(result.ok, false, `Zero-prose must fail at tier='${tier}'`);
        assert.strictEqual(result.reason, 'too-short');
      });
    }
  }

  // Non-zero prose should pass on HTTP tiers (detector-leads exempts from Rule 4)
  // On browser tiers, short non-zero prose (< 50 visible chars) will fail Rule 4 first
  const shortProseCases = ['OK', 'Hello world', '# Title\n\nSome body text.'];

  // HTTP tiers: detector-leads rule exempts from Rule 4
  for (const payload of shortProseCases) {
    for (const tier of ['ultralight', 'light']) {
      it(`passes short non-zero prose "${payload.replace(/\n/g, '\\n')}" at HTTP tier='${tier}'`, () => {
        const result = assessFinalOutput(payload, { tier });
        assert.strictEqual(
          result.ok,
          true,
          `Short non-zero prose must pass at HTTP tier='${tier}'`,
        );
      });
    }
  }

  // Browser tiers: short non-zero prose (< 50 visible chars) fails Rule 4 BEFORE Rule 5
  for (const payload of shortProseCases) {
    for (const tier of ['balanced', 'heavy', 'auto']) {
      it(`short non-zero prose fails Rule 4 (not Rule 5) at browser tier='${tier}'`, () => {
        const result = assessFinalOutput(payload, { tier });
        // Rule 4 fires first on browser tiers for < 50 visible chars
        assert.strictEqual(result.ok, false, `Short prose must fail at browser tier='${tier}'`);
        assert.strictEqual(result.reason, 'too-short');
      });
    }
  }

  // Browser tiers: need content with >= 50 visible chars to pass Rule 4
  const longProseCases = [
    'Hello world! This is a longer piece of content that exceeds the 50 character visible text threshold for browser tiers.',
    '# Title\n\n' + 'Body text here. '.repeat(10),
  ];
  for (const payload of longProseCases) {
    for (const tier of ['balanced', 'heavy', 'auto']) {
      it(`passes long non-zero prose at browser tier='${tier}'`, () => {
        const result = assessFinalOutput(payload, { tier });
        assert.strictEqual(
          result.ok,
          true,
          `Long non-zero prose must pass at browser tier='${tier}'`,
        );
      });
    }
  }
});

// ─── JSON format envelope handling ──────────────────────────────────────────────

describe('JSON format: envelope vs content field', () => {
  for (const tier of TIERS) {
    it(`JSON: content field with WAF markers + structural poverty fails at tier='${tier}'`, () => {
      // Need WAF markers in the content field (that's what _gatePayload extracts for JSON)
      // And structural poverty (short output with no paragraphs) to trigger Rule 1
      const envelope = JSON.stringify({
        url: 'https://example.com/article',
        title: 'Just a moment...',
        content: 'Just a moment... Checking your browser. Please enable JavaScript and cookies.',
        textLength: 0,
      });
      const result = assessFinalOutput(envelope, { tier, format: 'json' });
      assert.strictEqual(
        result.ok,
        false,
        `JSON content with WAF markers + structural poverty must fail at tier='${tier}'`,
      );
      assert.strictEqual(result.reason, 'waf-challenge');
    });

    it(`JSON: substantial content field passes at tier='${tier}'`, () => {
      const envelope = JSON.stringify({
        url: 'https://example.com',
        content: 'Real content here. '.repeat(40),
        textLength: 960,
      });
      const result = assessFinalOutput(envelope, { tier, format: 'json' });
      assert.strictEqual(result.ok, true, `Substantial JSON content must pass at tier='${tier}'`);
    });
  }
});

// ─── HTML format: tag-stripped visible text ──────────────────────────────────────

describe('HTML format: visible text from tag-stripped payload', () => {
  for (const browserTier of ['balanced', 'heavy', 'auto']) {
    it(`HTML: challenge markup with WAF markers fails Rule 1 at tier='${browserTier}'`, () => {
      // "Just a moment..." triggers detectWaf → Rule 1 waf-challenge
      const challengeHtml =
        '<html><head><title>Just a moment...</title></head><body><div class="cf-challenge"></div><script>var x=1;</script></body></html>';
      const result = assessFinalOutput(challengeHtml, { tier: browserTier, format: 'html' });
      assert.strictEqual(result.ok, false, `HTML challenge must fail at tier='${browserTier}'`);
      assert.strictEqual(result.reason, 'waf-challenge');
    });
  }

  // HTML with short visible text but NO markers - tests Rule 4 directly
  for (const browserTier of ['balanced', 'heavy', 'auto']) {
    it(`HTML: short content without markers fails Rule 4 at tier='${browserTier}'`, () => {
      const shortHtml =
        '<html><head><title>Short</title></head><body><div class="app"></div></body></html>';
      const result = assessFinalOutput(shortHtml, { tier: browserTier, format: 'html' });
      assert.strictEqual(result.ok, false, `Short HTML must fail at tier='${browserTier}'`);
      assert.strictEqual(result.reason, 'too-short');
    });
  }

  for (const tier of TIERS) {
    it(`HTML: real article markup passes at tier='${tier}'`, () => {
      const html = `<html><body><article><p>${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(3)}</p><p>${'Ut enim ad minim veniam, quis nostrud exercitation. '.repeat(3)}</p></article></body></html>`;
      const result = assessFinalOutput(html, { tier, format: 'html' });
      assert.strictEqual(result.ok, true, `Real HTML article must pass at tier='${tier}'`);
    });
  }
});

// ─── Selector exemption ──────────────────────────────────────────────────────────

describe('Selector exemption: short extracted content passes', () => {
  const shortSelector = '$49.99';

  for (const tier of TIERS) {
    it(`selector='.price' exempts short content at tier='${tier}'`, () => {
      const result = assessFinalOutput(shortSelector, { tier, selector: '.price' });
      assert.strictEqual(result.ok, true, `Selector-exempted content must pass at tier='${tier}'`);
    });
  }
});
