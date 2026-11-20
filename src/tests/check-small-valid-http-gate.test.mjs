// SPDX-License-Identifier: MIT
// ─── Pin Test: _checkSmallValidHttpGate Success Path ─────────────────────────────
// Family-parametrized: loops HTTP tier family (ultralight, light) to prevent
// sibling-drift where one tier's implementation regresses while another's passes.
// Tests the SUCCESS PATH specifically — visible text 300-5000 chars, <p> structure,
// contentScore >= 35 on HTTP tiers should return { ok: true, reason: null }.
// Returns null for rejections (meaning "continue to next rule").
// Mock-free: exercises real function logic with deterministic payloads.
// why: the function is module-private in tier-decision.mjs; source-read pattern ensures
// the test covers the actual shipped code, not a stale copy.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { assessContentQuality } from '../lib/quality.mjs';
import {
  SMALL_VALID_MIN_CHARS,
  SMALL_VALID_MAX_CHARS,
  SMALL_VALID_MIN_SCORE,
} from '../lib/constants.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Module-private _visibleText function from tier-walk.mjs (re-implemented locally here)
function _visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Module-private _hasParagraphStructure function from outcome-gate.mjs (re-implemented locally here)
function _hasParagraphStructure(output) {
  const PARAGRAPH_MIN_CHARS = 30;
  const PARAGRAPH_MIN_CHARS_REGEX = PARAGRAPH_MIN_CHARS - 1; // regex uses {n,} which is n+1 chars
  const P_TAG_REGEX = new RegExp(`<p[^>]*>\\s*[^<\\s][^<]{${PARAGRAPH_MIN_CHARS_REGEX},}</p>`, 'i');
  return P_TAG_REGEX.test(output);
}

// Extract _checkSmallValidHttpGate from tier-decision.mjs source
// Format-tolerant: asserts PRESENCE and BEHAVIOR, not exact formatting.
function _smallValidHttpGateSrc() {
  const full = readFileSync(join(__dirname, '..', 'lib', 'outcome-gate.mjs'), 'utf8');
  const start = full.indexOf('function _checkSmallValidHttpGate');
  assert.ok(
    start > -1,
    '_checkSmallValidHttpGate not found in outcome-gate.mjs — pin needs updating',
  );
  const end = full.indexOf('\n}\n', start);
  assert.ok(end > -1, 'function end not found — pin needs updating');
  return full.slice(start, end + 2);
}

// HTTP tier family: these are the only tiers where Rule 3.5 applies
// (auto/balanced/heavy are 'browser' for gate purposes per outcome-gate.mjs)
const HTTP_TIERS = ['ultralight', 'light'];

// Payload that SHOULD pass the small-valid gate:
// - Visible text 300-5000 chars
// - Has <p> structure (wrapping real text)
// - contentScore >= 35
const PASSING_PAYLOAD = `<p>${'Real content paragraph with enough text to pass the threshold. '.repeat(8)}</p>`;

// Verify the payload meets criteria
function _verifyPayloadMeetsCriteria() {
  const visible = _visibleText(PASSING_PAYLOAD);
  assert.ok(
    visible.length >= SMALL_VALID_MIN_CHARS && visible.length <= SMALL_VALID_MAX_CHARS,
    `visible length ${visible.length} not in ${SMALL_VALID_MIN_CHARS}-${SMALL_VALID_MAX_CHARS}`,
  );
  assert.ok(_hasParagraphStructure(PASSING_PAYLOAD), 'payload lacks <p> structure');
  const quality = assessContentQuality(PASSING_PAYLOAD);
  assert.ok(
    quality.contentScore >= SMALL_VALID_MIN_SCORE,
    `contentScore ${quality.contentScore} < ${SMALL_VALID_MIN_SCORE}`,
  );
}

describe('_checkSmallValidHttpGate — family-parametrized success path', () => {
  // Verify test payload meets criteria once
  it('test payload meets small-valid criteria', () => {
    _verifyPayloadMeetsCriteria();
  });

  for (const tier of HTTP_TIERS) {
    describe(`tier='${tier}'`, () => {
      it('returns { ok: true, reason: null } for valid HTTP-tier content', () => {
        const src = _smallValidHttpGateSrc();

        // Evaluate the function in a controlled scope with all dependencies
        const fn = new Function(
          '_visibleText',
          '_hasParagraphStructure',
          'assessContentQuality',
          'SMALL_VALID_MIN_CHARS',
          'SMALL_VALID_MAX_CHARS',
          'SMALL_VALID_MIN_SCORE',
          `
          ${src}
          return _checkSmallValidHttpGate;
        `,
        );

        const checkSmallValidHttpGate = fn(
          _visibleText,
          _hasParagraphStructure,
          assessContentQuality,
          SMALL_VALID_MIN_CHARS,
          SMALL_VALID_MAX_CHARS,
          SMALL_VALID_MIN_SCORE,
        );

        const result = checkSmallValidHttpGate(PASSING_PAYLOAD, { tier }, PASSING_PAYLOAD);

        assert.strictEqual(
          result.ok,
          true,
          `_checkSmallValidHttpGate should PASS on tier='${tier}' with valid content`,
        );
        assert.strictEqual(
          result.reason,
          null,
          `reason should be null on success for tier='${tier}'`,
        );
      });

      it('returns null for HTTP tier with visible text < 300 chars even with <p> structure', () => {
        const shortWithP = '<p>Short content</p>';
        const src = _smallValidHttpGateSrc();

        const fn = new Function(
          '_visibleText',
          '_hasParagraphStructure',
          'assessContentQuality',
          'SMALL_VALID_MIN_CHARS',
          'SMALL_VALID_MAX_CHARS',
          'SMALL_VALID_MIN_SCORE',
          `
          ${src}
          return _checkSmallValidHttpGate;
        `,
        );

        const checkSmallValidHttpGate = fn(
          _visibleText,
          _hasParagraphStructure,
          assessContentQuality,
          SMALL_VALID_MIN_CHARS,
          SMALL_VALID_MAX_CHARS,
          SMALL_VALID_MIN_SCORE,
        );

        const result = checkSmallValidHttpGate(shortWithP, { tier }, shortWithP);

        assert.strictEqual(
          result,
          null,
          `Should return null (continue to next rule) for tier='${tier}' with visible text < ${SMALL_VALID_MIN_CHARS} chars`,
        );
      });

      it('returns null for HTTP tier with visible text > 5000 chars (ceiling)', () => {
        const longWithP = '<p>' + 'x'.repeat(6000) + '</p>';
        const src = _smallValidHttpGateSrc();

        const fn = new Function(
          '_visibleText',
          '_hasParagraphStructure',
          'assessContentQuality',
          'SMALL_VALID_MIN_CHARS',
          'SMALL_VALID_MAX_CHARS',
          'SMALL_VALID_MIN_SCORE',
          `
          ${src}
          return _checkSmallValidHttpGate;
        `,
        );

        const checkSmallValidHttpGate = fn(
          _visibleText,
          _hasParagraphStructure,
          assessContentQuality,
          SMALL_VALID_MIN_CHARS,
          SMALL_VALID_MAX_CHARS,
          SMALL_VALID_MIN_SCORE,
        );

        const result = checkSmallValidHttpGate(longWithP, { tier }, longWithP);

        assert.strictEqual(
          result,
          null,
          `Should return null (continue to next rule) for tier='${tier}' with visible text > ${SMALL_VALID_MAX_CHARS} chars`,
        );
      });

      it('returns null for HTTP tier missing <p> structure', () => {
        const noPStructure = 'Real content without paragraph tags. '.repeat(20); // ~600 chars
        const src = _smallValidHttpGateSrc();

        const fn = new Function(
          '_visibleText',
          '_hasParagraphStructure',
          'assessContentQuality',
          'SMALL_VALID_MIN_CHARS',
          'SMALL_VALID_MAX_CHARS',
          'SMALL_VALID_MIN_SCORE',
          `
          ${src}
          return _checkSmallValidHttpGate;
        `,
        );

        const checkSmallValidHttpGate = fn(
          _visibleText,
          _hasParagraphStructure,
          assessContentQuality,
          SMALL_VALID_MIN_CHARS,
          SMALL_VALID_MAX_CHARS,
          SMALL_VALID_MIN_SCORE,
        );

        const result = checkSmallValidHttpGate(noPStructure, { tier }, noPStructure);

        assert.strictEqual(
          result,
          null,
          `Should return null (continue to next rule) for tier='${tier}' without <p> structure`,
        );
      });

      it('returns null for HTTP tier with contentScore < 35', () => {
        // Low content score: lots of links, little text
        const lowScore = '<p>' + '<a href="#">link</a> '.repeat(50) + '</p>';
        const src = _smallValidHttpGateSrc();

        const fn = new Function(
          '_visibleText',
          '_hasParagraphStructure',
          'assessContentQuality',
          'SMALL_VALID_MIN_CHARS',
          'SMALL_VALID_MAX_CHARS',
          'SMALL_VALID_MIN_SCORE',
          `
          ${src}
          return _checkSmallValidHttpGate;
        `,
        );

        const checkSmallValidHttpGate = fn(
          _visibleText,
          _hasParagraphStructure,
          assessContentQuality,
          SMALL_VALID_MIN_CHARS,
          SMALL_VALID_MAX_CHARS,
          SMALL_VALID_MIN_SCORE,
        );

        const result = checkSmallValidHttpGate(lowScore, { tier }, lowScore);

        assert.strictEqual(
          result,
          null,
          `Should return null (continue to next rule) for tier='${tier}' with contentScore < ${SMALL_VALID_MIN_SCORE}`,
        );
      });
    });
  }

  // Browser tiers should NOT pass through this gate (returns null to continue)
  for (const browserTier of ['balanced', 'heavy', 'auto']) {
    it(`returns null for browser tier='${browserTier}' (gate not applicable)`, () => {
      const src = _smallValidHttpGateSrc();

      const fn = new Function(
        '_visibleText',
        '_hasParagraphStructure',
        'assessContentQuality',
        'SMALL_VALID_MIN_CHARS',
        'SMALL_VALID_MAX_CHARS',
        'SMALL_VALID_MIN_SCORE',
        `
        ${src}
        return _checkSmallValidHttpGate;
      `,
      );

      const checkSmallValidHttpGate = fn(
        _visibleText,
        _hasParagraphStructure,
        assessContentQuality,
        SMALL_VALID_MIN_CHARS,
        SMALL_VALID_MAX_CHARS,
        SMALL_VALID_MIN_SCORE,
      );

      const result = checkSmallValidHttpGate(
        PASSING_PAYLOAD,
        { tier: browserTier },
        PASSING_PAYLOAD,
      );

      assert.strictEqual(
        result,
        null,
        `Should return null for browser tier='${browserTier}' (gate not applicable)`,
      );
    });
  }
});
