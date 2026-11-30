// SPDX-License-Identifier: MIT
// Windows CI legs run `npm run test:ci` under cmd.exe, which does not expand
// $(...) or shell globs — npm scripts must not rely on POSIX shell features.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('CI scripts are POSIX-safe on Windows', () => {
  it('test:ci runs without shell command substitution', () => {
    assert.ok(
      !pkg.scripts['test:ci'].includes('$('),
      'test:ci must not use $(...) — cmd.exe on windows-latest does not expand it',
    );
  });
});
