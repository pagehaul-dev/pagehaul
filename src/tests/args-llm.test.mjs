// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../scrape.mjs';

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
    import('../lib/args.mjs').then(({ SUBCOMMAND_FLAGS }) => {
      const extractFlags = SUBCOMMAND_FLAGS.extract;
      assert.ok(extractFlags.includes('llm-extract'), 'extract should include llm-extract');
      assert.ok(extractFlags.includes('llm-model'), 'extract should include llm-model');
      assert.ok(extractFlags.includes('llm-fallback'), 'extract should include llm-fallback');
    });
  });
});
