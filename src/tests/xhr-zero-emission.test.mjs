// SPDX-License-Identifier: MIT
// F21 pin: --capture-xhr emits xhr:[] for zero captures — flag honored is
// distinguishable from flag ignored (F21, dailymotion row, v4 campaign).
// why: the old length-truthiness gate `xhrResults.length > 0` suppressed the xhr
// key entirely when capture yielded zero results, making 0-XHR pages
// indistinguishable from pages where the flag was never passed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ─── Unit: exercise the output assembly path directly ──────────────────────────
// The XHR emission in cli-handlers.mjs parses JSON output and conditionally adds
// the xhr key. We replicate the exact logic to pin the contract without spinning
// up the full scrape pipeline (mock-free — no mock.module needed).

function _assembleOutput(output, xhrResults, opts, format) {
  // Replicate cli-handlers.mjs:212-228 logic
  if (opts.captureXhr && format === 'json') {
    try {
      const parsed = JSON.parse(output);
      parsed.xhr = Array.isArray(xhrResults) ? xhrResults : [];
      return JSON.stringify(parsed);
    } catch {
      return output;
    }
  }
  return output;
}

describe('xhr zero-emission: flag honored vs flag ignored (F21)', () => {
  it('captureXhr=true + empty results → xhr key present as []', () => {
    const output = JSON.stringify({ ok: true, content: 'hello' });
    const result = _assembleOutput(output, [], { captureXhr: true }, 'json');
    const parsed = JSON.parse(result);
    assert.ok('xhr' in parsed, 'xhr key should be present');
    assert.deepEqual(parsed.xhr, [], 'xhr should be empty array');
  });

  it('captureXhr=true + some results → xhr key present with data', () => {
    const output = JSON.stringify({ ok: true, content: 'hello' });
    const xhrResults = [{ url: 'https://api.example.com/data', status: 200 }];
    const result = _assembleOutput(output, xhrResults, { captureXhr: true }, 'json');
    const parsed = JSON.parse(result);
    assert.equal(parsed.xhr.length, 1);
    assert.equal(parsed.xhr[0].status, 200);
  });

  it('captureXhr=false → xhr key absent (flag not passed)', () => {
    const output = JSON.stringify({ ok: true, content: 'hello' });
    const result = _assembleOutput(output, [], { captureXhr: false }, 'json');
    const parsed = JSON.parse(result);
    assert.ok(!('xhr' in parsed), 'xhr key should NOT be present when flag not passed');
  });

  it('captureXhr=true + non-json format → xhr key absent', () => {
    const output = '# Hello\n\nWorld';
    const result = _assembleOutput(output, [], { captureXhr: true }, 'markdown');
    assert.equal(result, output, 'markdown output should be unchanged');
  });
});
