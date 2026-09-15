// SPDX-License-Identifier: MIT
// T15 pin: acceptance-layer redesign — visible-text detection, small-valid
// acceptance, CAPTCHA-walk completion, format-stable gate codes.
// why: acceptance decisions ran on raw HTML with a naive detector —
// MediaWiki script-interior FPs (F15), WAF interstitials passed (F19),
// CAPTCHA at HTTP blocked the auto walk (F5), thin JS shells passed (F6),
// small-valid pages escalated needlessly (F30), gate codes varied by format (F18).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { detectCaptcha } from '../lib/captcha.mjs';
import { assessFinalOutput } from '../lib/engine.mjs';
import { formatOutput } from '../lib/format.mjs';

const FIXTURES = join(import.meta.dirname, 'fixtures');
const CHALLENGES = join(FIXTURES, 'challenges');

// ─── Fixture loading ─────────────────────────────────────────────────────────

async function loadFixture(relPath) {
  return readFile(join(FIXTURES, relPath), 'utf-8');
}

async function loadChallengeFixture(relPath) {
  return readFile(join(CHALLENGES, relPath), 'utf-8');
}

// ─── F15: MediaWiki script-interior should NOT trigger captcha detection ─────

describe('F15: MediaWiki script-interior — detectCaptcha strips scripts', () => {
  it('MediaWiki page with wgConfirmEdit in <script> → no captcha detected', async () => {
    // why: the bare /captcha/ pattern matched wgConfirmEdit inside <script>
    // tags — MediaWiki config blobs are NOT challenge pages (F15, v4 campaign)
    const html = await loadFixture('mediawiki-script-interior.html');
    const result = detectCaptcha(html);
    assert.equal(
      result.detected,
      false,
      `should not detect captcha in MediaWiki page — got: ${JSON.stringify(result)}`,
    );
  });

  it('MediaWiki formatted output passes assessFinalOutput', async () => {
    // why: the gate runs on formatted output (post formatOutput), not raw HTML.
    // A 458-char MediaWiki markdown with real paragraphs must pass.
    const html = await loadFixture('mediawiki-script-interior.html');
    const formatted = await formatOutput(html, 'http://test.com', 'markdown');
    const gate = assessFinalOutput(formatted, { tier: 'auto' });
    assert.equal(gate.ok, true, `MediaWiki page should pass gate — got: ${JSON.stringify(gate)}`);
  });
});

// ─── F19: WAF interstitial should still be refused ──────────────────────────

describe('F19: WAF interstitial — still refused by outcome gate', () => {
  it('imdb AWS-WAF interstitial fails assessFinalOutput (structural poverty)', async () => {
    // why: the gate receives formatted output from formatOutput. The 1995-char
    // WAF HTML converts to a 4-char '# \n\n' — structural poverty gate catches it.
    // Pipeline: raw HTML → formatOutput → '# \n\n' → assessFinalOutput.
    const html = await loadChallengeFixture('imdb-aws-waf.html');
    const formatted = await formatOutput(html, 'http://test.com', 'markdown');
    assert.ok(
      formatted.length < 20,
      `WAF formatted output should be thin (${formatted.length} chars)`,
    );
    const gate = assessFinalOutput(formatted, { tier: 'ultralight' });
    assert.equal(
      gate.ok,
      false,
      `WAF interstitial should fail gate — got: ${JSON.stringify(gate)}`,
    );
    assert.ok(
      gate.reason === 'waf-challenge' || gate.reason === 'too-short',
      `should be waf-challenge or too-short — got: ${gate.reason}`,
    );
  });
});

// ─── F30: small-valid pages accepted without escalation ──────────────────────

describe('F30: small-valid — accepted without browser escalation', () => {
  it('small but structurally valid HTML passes assessFinalOutput', async () => {
    // why: a 90-byte valid page with <p>Contact us at...</p> should pass the gate
    // after formatting. Before the fix, it escalated through 2 browser launches (F30).
    // Formatted output: '# \n\nContact us at info@example.com' (34 chars).
    const html = await loadFixture('small-valid.html');
    const formatted = await formatOutput(html, 'http://test.com', 'markdown');
    const gate = assessFinalOutput(formatted, { tier: 'ultralight' });
    assert.equal(gate.ok, true, `small valid page should pass gate — got: ${JSON.stringify(gate)}`);
  });

  it('thin JS shell (no real text) still fails', async () => {
    // why: a page with only JS and no visible text content should NOT pass —
    // the no-prose rule (Rule 5) catches it: '# \n\n' collapses to empty.
    const thinShell = '<html><head><script>var x = 1;</script></head><body></body></html>';
    const formatted = await formatOutput(thinShell, 'http://test.com', 'markdown');
    const gate = assessFinalOutput(formatted, { tier: 'balanced' });
    assert.equal(gate.ok, false, `thin shell should fail — got: ${JSON.stringify(gate)}`);
  });
});

// ─── F18: format-stable gate codes ──────────────────────────────────────────

describe('F18: format-stable — same payload same code regardless of format', () => {
  it('JSON with no content field → fails gate (malformed envelope)', async () => {
    // why: before the fix, the same thin JSON envelope exited with different
    // codes depending on format — gate behavior should be consistent.
    // F30 rule: JSON.parse succeeds but parsed.content is NOT a string → falls through.
    const jsonOutput = JSON.stringify({ title: 'Test', data: [1, 2, 3] });
    const gate = assessFinalOutput(jsonOutput, { tier: 'auto', format: 'json' });
    assert.equal(
      gate.ok,
      false,
      `JSON without content field should fail — got: ${JSON.stringify(gate)}`,
    );
  });

  it('JSON with substantial content field → passes gate', async () => {
    const longContent = 'This is real article content. '.repeat(20);
    const jsonOutput = JSON.stringify({ content: longContent, title: 'Test' });
    const gate = assessFinalOutput(jsonOutput, { tier: 'auto', format: 'json' });
    assert.equal(
      gate.ok,
      true,
      `substantial JSON content should pass — got: ${JSON.stringify(gate)}`,
    );
  });
});
