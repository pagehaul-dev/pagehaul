// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../scrape.mjs';
import { SUBCOMMAND_FLAGS } from '../lib/args.mjs';

describe('LLM CLI flags', () => {
  it('accepts --llm-extract', () => {
    const result = parseArgs(['extract', 'https://example.com', '--llm-extract']);
    assert.equal(result['llm-extract'], true);
  });

  it('accepts --llm-model', () => {
    const result = parseArgs(['extract', 'https://example.com', '--llm-model=claude-3-opus']);
    assert.equal(result['llm-model'], 'claude-3-opus');
  });

  it('accepts --llm-fallback', () => {
    const result = parseArgs(['extract', 'https://example.com', '--llm-fallback']);
    assert.equal(result['llm-fallback'], true);
  });

  it('rejects --llm-url as unknown flag (SSRF security regression)', () => {
    const result = parseArgs(['extract', 'https://example.com', '--llm-url=http://evil.com']);
    // --llm-url is NOT in KNOWN_FLAGS — it should appear in _unknown
    assert.ok(
      result._unknown && result._unknown.includes('llm-url'),
      '--llm-url should be flagged as unknown (SSRF vector, env-var-only)',
    );
  });
});

describe('extract subcommand flags', () => {
  it('includes llm-extract, llm-model, llm-fallback', () => {
    // why the static import and a sync body: this used to be
    // `import('../lib/args.mjs').then(...)` on a NON-async `it`. The runner saw
    // a function returning undefined, declared the test passed, and moved on —
    // the load and all three assertions ran after the result was already
    // recorded, and a rejection was invisible. Planting a deliberately false
    // assertion in that block still reported 5/5 green.
    //
    // A static import is safe here: args.mjs imports only version.mjs, and the
    // already-static `../scrape.mjs` import re-exports from args.mjs, so it was
    // loaded in this process before this line regardless.
    const extractFlags = SUBCOMMAND_FLAGS.extract;
    assert.ok(extractFlags.includes('llm-extract'), 'extract should include llm-extract');
    assert.ok(extractFlags.includes('llm-model'), 'extract should include llm-model');
    assert.ok(extractFlags.includes('llm-fallback'), 'extract should include llm-fallback');
  });
});
