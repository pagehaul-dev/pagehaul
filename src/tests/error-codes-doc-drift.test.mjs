// SPDX-License-Identifier: MIT
// Drift pin: docs/ERROR-CODES.md must match what scripts/gen-error-codes.mjs generates
// from source (ERROR_CODES keys, DEFAULT_SUGGESTIONS, failure-classifier retryability).
//
// why a pin and not just a script: the doc drifted 51-vs-79 before anyone noticed,
// and a source-scan pin is decorative until proven able to fail. This test fails RED
// if any code is added/removed/renamed without regenerating the doc.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from '../../scripts/gen-error-codes.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..');
const DOC_PATH = resolve(ROOT, 'docs/ERROR-CODES.md');

describe('ERROR-CODES.md drift pin', () => {
  it('doc matches generator output', () => {
    const current = readFileSync(DOC_PATH, 'utf8');
    const generated = generate();
    assert.equal(
      current,
      generated,
      'docs/ERROR-CODES.md has drifted from source. Run: node scripts/gen-error-codes.mjs\n' +
        '(or use --diff to see what moved)',
    );
  });
});
