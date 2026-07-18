// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const benchPath = join(__dirname, '..', '..', '..', 'benchmark', 'bench.mjs');
const benchSource = readFileSync(benchPath, 'utf8');

describe('Issue #7 — benchmark imports scrapeBalanced/scrapeHeavy from browser.mjs', () => {
  it('imports scrapeBalanced from browser.mjs', () => {
    assert.ok(
      benchSource.includes('scrapeBalanced') &&
        benchSource.includes("from '../src/lib/browser.mjs'"),
      'scrapeBalanced is not imported from browser.mjs',
    );
  });

  it('imports scrapeHeavy from browser.mjs', () => {
    assert.ok(
      benchSource.includes('scrapeHeavy') && benchSource.includes("from '../src/lib/browser.mjs'"),
      'scrapeHeavy is not imported from browser.mjs',
    );
  });
});
