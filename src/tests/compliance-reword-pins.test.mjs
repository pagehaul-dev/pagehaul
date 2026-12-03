// SPDX-License-Identifier: MIT
// why: pins the §32 compliance-remediation reword claims (2026-12-03) —
// each asserts a willfulness-narrative string is GONE from the shipped docs.
// A regression reintroducing any of these strings must go RED here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('README contains no "cannot be disabled at runtime" claim (N-1)', () => {
  const readme = read('README.md');
  assert.ok(
    !readme.includes('cannot be disabled at runtime'),
    'README must not claim safeguards cannot be disabled — four opt-outs ship',
  );
  assert.ok(
    readme.includes('enabled by default and configurable at runtime'),
    'README must state the defaults are configurable',
  );
});
