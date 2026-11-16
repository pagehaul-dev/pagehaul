// SPDX-License-Identifier: MIT
// why: extractReadable cut the source at 1MB and said so only by appending a prose marker INSIDE
// `content`. A machine consumer reading the json envelope for `_truncated` therefore saw a clean
// document and could not tell the 1MB cut from a page that genuinely ended there. The marker stays
// (text consumers need it); this pins the structural signal that sits beside it.
//
// Note on reachability: `formatOutput` slices at 500K before calling `extractReadable`, so the 1MB
// gate only fires for callers that invoke `extractReadable` directly. The envelope arm below pins
// the wiring that carries the flag when it does fire.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractReadable, formatOutput } from '../lib/format.mjs';

const URL_ = 'https://example.com/big';
const SMALL = '<html><body><article><h1>Short</h1><p>Normal content.</p></article></body></html>';

// The family: the flag must be present when the cut happened and absent when it did not. A field
// that is always true is as useless as no field — it stops meaning anything.
const cases = [
  {
    name: 'over 1MB',
    html: `<html><body><article><h1>Title</h1><p>${'x'.repeat(1_000_050)}</p></article></body></html>`,
    expected: true,
  },
  { name: 'under 1MB', html: SMALL, expected: false },
];

describe('extractReadable reports the 1MB cut through diagnostics', () => {
  for (const { name, html, expected } of cases) {
    it(`${name}: diagnostics.truncated === ${expected}`, async () => {
      assert.equal(html.length > 1_000_000, expected, 'fixture sits on the intended side of gate');
      const diagnostics = {};
      const result = await extractReadable(html, URL_, diagnostics);
      assert.ok(result, 'extractReadable must return a result');
      if (expected) {
        assert.equal(diagnostics.truncated, true, 'the cut must be reported out-of-band');
        assert.ok(
          result.content.includes('[Content truncated at 1MB'),
          'the in-band marker must stay — text consumers have no other channel',
        );
      } else {
        assert.ok(!('truncated' in diagnostics), 'an uncut document must not claim truncation');
      }
    });
  }
});

describe('formatOutput honours a truncation recorded during extraction', () => {
  for (const fmt of ['json', 'jsonl']) {
    it(`${fmt}: a caller-declared truncated doc is flagged in the envelope`, async () => {
      const out = await formatOutput(SMALL, URL_, fmt, { diagnostics: { truncated: true } });
      assert.equal(JSON.parse(out)._truncated, true, 'the envelope must carry the fact');

      const clean = await formatOutput(SMALL, URL_, fmt, { diagnostics: {} });
      assert.ok(!('_truncated' in JSON.parse(clean)), 'absent when nothing was cut');
    });
  }
});
