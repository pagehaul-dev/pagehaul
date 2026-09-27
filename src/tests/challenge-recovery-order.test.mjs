// SPDX-License-Identifier: MIT
// ─── Challenge Recovery Order Pin ──────────────────────────────────────────────
// Regression pin for the D5 integration in browser-extract.mjs.
//
// BUG: the challenge-recovery block assigned `finalHtml` while the `let finalHtml`
// declaration sat BELOW it. That is a temporal-dead-zone ReferenceError. It was
// swallowed by the block's own non-fatal catch, so challenge recovery silently
// never applied its recovered content — the whole feature was a no-op on
// balanced/heavy tiers, with only a misleading "[recovery] check failed" log.
//
// This test needs no browser and no mock.module: the ordering defect is a
// property of the source text, so the ordering is what we assert.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { checkAndRecoverChallenge } from '../lib/challenge-recovery.mjs';

const LIB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib');
const source = readFileSync(join(LIB_DIR, 'browser-extract.mjs'), 'utf8');

/** Source text of extractFromContext() — the only function that declares finalHtml. */
function extractFromContextBody() {
  const start = source.indexOf('export async function extractFromContext');
  assert.ok(start !== -1, 'extractFromContext must exist in browser-extract.mjs');
  return source.slice(start);
}

describe('challenge recovery / finalHtml declaration order', () => {
  it('declares finalHtml before any assignment to it (no TDZ ReferenceError)', () => {
    const body = extractFromContextBody();
    const declIndex = body.search(/\blet\s+finalHtml\b/);
    // First write that is NOT the declaration itself
    const assignIndex = body.search(/\bfinalHtml\s*=[^=]/);

    assert.ok(declIndex !== -1, 'finalHtml must be declared with let');
    assert.ok(assignIndex !== -1, 'finalHtml must be assigned somewhere');
    assert.ok(
      declIndex < assignIndex,
      `finalHtml assigned at offset ${assignIndex} but declared at ${declIndex} — ` +
        'the assignment lands in the temporal dead zone and throws ReferenceError',
    );
  });

  it('seeds finalHtml from html so the no-challenge path is unchanged', () => {
    const body = extractFromContextBody();
    assert.match(
      body,
      /let\s+finalHtml\s*=\s*html\b/,
      'finalHtml must be seeded with the raw page content',
    );
  });

  it('has exactly one finalHtml declaration (a redeclare would shadow the recovery write)', () => {
    const body = extractFromContextBody();
    const declarations = body.match(/\blet\s+finalHtml\b/g) ?? [];
    assert.equal(
      declarations.length,
      1,
      `found ${declarations.length} finalHtml declarations, want 1`,
    );
  });

  it('cookie-gate fallback judges the recovered content, not the pre-recovery challenge', () => {
    // Companion fix: the F16 soft-block branch read `html`, so a recovered page
    // was never re-checked. It must read `finalHtml`.
    const body = extractFromContextBody();
    assert.match(
      body,
      /detectSoftBlock\(finalHtml\)/,
      'cookie-gate fallback must run detectSoftBlock on the post-recovery content',
    );
  });
});

describe('checkAndRecoverChallenge result shape consumed by browser-extract', () => {
  // The recovered `html` is what `finalHtml = recovery.html` consumes. If the
  // contract drifts, the ordering pin above stops being the whole story.
  const NO_PAGE = {
    html: '<html><body>x</body></html>',
    tier: 'balanced',
    url: 'https://example.com/',
  };

  for (const [tier, shouldEscalate] of [
    ['ultralight', true],
    ['light', true],
  ]) {
    it(`refuses recovery on HTTP tier ${tier} (no page)`, async () => {
      const r = await checkAndRecoverChallenge({ ...NO_PAGE, tier, page: undefined });
      assert.equal(r.recovered, false, `${tier} must not report recovery`);
      assert.equal(r.shouldEscalate, shouldEscalate);
      assert.equal(r.html, undefined, `${tier} must not return html — nothing was recovered`);
    });
  }

  it('leaves a challenge-free page untouched and does not escalate', async () => {
    const r = await checkAndRecoverChallenge({
      html:
        '<html><body><article><h1>Real content</h1><p>' +
        'Lorem ipsum. '.repeat(200) +
        '</p></article></body></html>',
      tier: 'balanced',
      url: 'https://example.com/',
      page: { waitForLoadState: async () => {}, goto: async () => {}, content: async () => '' },
    });
    assert.equal(r.recovered, false);
    assert.equal(r.shouldEscalate, false, 'a clean page must not trigger escalation');
    assert.equal(r.html, undefined, 'no recovery means no replacement html');
  });
});
