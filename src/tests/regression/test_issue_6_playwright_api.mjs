// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcDir = join(__dirname, '..', '..');
const LIB = join(srcDir, 'lib');

describe('Issue #6 — Playwright API migration (createIncognitoBrowserContext removed)', () => {
  it('browser.mjs does not use createIncognitoBrowserContext', () => {
    const source = readFileSync(join(LIB, 'browser.mjs'), 'utf8');
    assert.ok(
      !source.includes('createIncognitoBrowserContext'),
      'browser.mjs still contains deprecated createIncognitoBrowserContext',
    );
  });

  it('browser-pool.mjs does not use createIncognitoBrowserContext', () => {
    const source = readFileSync(join(LIB, 'browser-pool.mjs'), 'utf8');
    assert.ok(
      !source.includes('createIncognitoBrowserContext'),
      'browser-pool.mjs still contains deprecated createIncognitoBrowserContext',
    );
  });
});
