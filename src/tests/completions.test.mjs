// SPDX-License-Identifier: MIT
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateCompletions } from '../lib/completions.mjs';

describe('shell completions', () => {
  test('bash output contains function definition', () => {
    const script = generateCompletions('bash');
    assert.match(script, /_pagehaul/);
    assert.match(script, /compgen|complete/);
  });

  test('zsh output contains completion function', () => {
    const script = generateCompletions('zsh');
    assert.match(script, /_pagehaul|compdef/);
  });

  test('fish output contains complete command', () => {
    const script = generateCompletions('fish');
    assert.match(script, /complete -c pagehaul/);
  });

  test('all outputs contain all subcommands', () => {
    for (const shell of ['bash', 'zsh', 'fish']) {
      const script = generateCompletions(shell);
      assert.match(script, /scrape/);
      assert.match(script, /crawl/);
      assert.match(script, /extract/);
      assert.match(script, /doctor/);
      assert.match(script, /config/);
    }
  });

  test('unknown shell returns empty string', () => {
    const script = generateCompletions('powershell');
    assert.equal(script, '');
  });

  // why: fish offered --block-webrtc and --sitemap while parseArgs exits 1 on both as
  // unknown flags — completing a flag that hard-fails is worse than not completing it.
  // Loop every shell so the next removed flag fails here instead of shipping.
  test('every completed flag is a KNOWN_FLAG (no dead completions)', async () => {
    const { KNOWN_FLAGS } = await import('../lib/args.mjs');
    // Acks outside KNOWN_FLAGS on purpose: --help is handled before parseArgs, and
    // --no-rotate-ua is matched as a bare boolean before the generic flag branch —
    // keeping it out of KNOWN_FLAGS is what makes `--no-rotate-ua=x` still exit 1.
    const outsideParser = new Set(['help', 'no-rotate-ua', 'rotate-ua']);
    for (const shell of ['bash', 'zsh', 'fish']) {
      const script = generateCompletions(shell);
      const offered = new Set(
        [...script.matchAll(/(?:-l |--)([a-z][a-z0-9-]*)/g)].map((m) => m[1]),
      );
      assert.ok(offered.size > 10, `${shell}: expected many completed flags`);
      for (const flag of offered) {
        assert.ok(
          KNOWN_FLAGS.has(flag) || outsideParser.has(flag),
          `${shell} completes "--${flag}", which parseArgs rejects`,
        );
      }
    }
  });
});
