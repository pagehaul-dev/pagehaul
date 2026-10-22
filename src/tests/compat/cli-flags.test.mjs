// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, SUBCOMMANDS } from '../../lib/args.mjs';

// Test categories:
// 1. Bare URL backward compat (2 tests)
// 2. Unknown flags silently ignored (2 tests)
// 3. Special parse flags: no-rotate-ua, header array (3 tests)
// 4. Flag value parsing: tier, format (2 tests)
// 5. Subcommand routing (2 tests)

describe('CLI Flags Compat', () => {
  // --- Bare URL backward compat ---
  it('bare URL without subcommand works', () => {
    const result = parseArgs(['https://example.com']);
    assert.equal(result.subcommand, null);
    assert.equal(result.url, 'https://example.com');
  });

  it('subcommand + URL works', () => {
    const result = parseArgs(['scrape', 'https://example.com']);
    assert.equal(result.subcommand, 'scrape');
    assert.equal(result.url, 'https://example.com');
  });

  // --- Unknown flags silently ignored ---
  it('unknown flag is collected in _unknown', () => {
    const result = parseArgs(['https://example.com', '--nonexistent-flag']);
    assert.deepEqual(result._unknown, ['nonexistent-flag']);
  });

  it('unknown flag with value does not crash', () => {
    const result = parseArgs(['https://example.com', '--totally-bogus=value']);
    assert.equal(result['totally-bogus'], 'value');
    assert.deepEqual(result._unknown, ['totally-bogus']);
  });

  // --- Special parse flags ---
  it('--no-rotate-ua is a bare boolean', () => {
    const result = parseArgs(['https://example.com', '--no-rotate-ua']);
    assert.equal(result['no-rotate-ua'], true);
  });

  it('--header is repeatable (array)', () => {
    const result = parseArgs([
      'https://example.com',
      '--header=Accept: text/html',
      '--header=Authorization: Bearer token',
    ]);
    assert.deepEqual(result.headers, ['Accept: text/html', 'Authorization: Bearer token']);
  });

  it('single --header produces array', () => {
    const result = parseArgs(['https://example.com', '--header=X-Custom: value']);
    assert.ok(Array.isArray(result.headers));
    assert.equal(result.headers.length, 1);
  });

  // --- Flag value parsing ---
  it('--tier=ultralight parses correctly', () => {
    const result = parseArgs(['https://example.com', '--tier=ultralight']);
    assert.equal(result.tier, 'ultralight');
  });

  it('--format=json parses correctly', () => {
    const result = parseArgs(['https://example.com', '--format=json']);
    assert.equal(result.format, 'json');
  });

  // --- Subcommand routing ---
  it('all 11 subcommands are recognized', () => {
    const expected = [
      'scrape',
      'crawl',
      'extract',
      'map',
      'serve',
      'doctor',
      'config',
      'completion',
      'init',
      'session-sweep',
      'session-list',
    ];
    for (const sub of expected) {
      assert.ok(SUBCOMMANDS.has(sub), `SUBCOMMANDS should contain "${sub}"`);
    }
  });
});
