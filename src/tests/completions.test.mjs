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
});
