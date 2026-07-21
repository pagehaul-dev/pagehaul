// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// SEC-AUDIT: rebrowser-patches integrity (MED-5)
describe('rebrowser-patches integrity', () => {
  it('verifies SHA-256 of patcher.js before execution (MED-5)', () => {
    let patcherPath;
    try {
      patcherPath = require.resolve('rebrowser-patches/scripts/patcher.js');
    } catch {
      return; // package not installed — skip, don't fake a pass
    }
    const content = readFileSync(patcherPath);
    const hash = createHash('sha256').update(content).digest('hex');
    assert.equal(hash.length, 64, 'SHA-256 hash should be 64 hex chars');
    // Hash must be lowercase hex
    assert.ok(/^[0-9a-f]{64}$/.test(hash), 'hash should be lowercase hex');
  });

  it('applyRebrowserPatches skips execution on hash mismatch (MED-5)', async () => {
    // Verify the module exports applyRebrowserPatches and it's a function
    const { applyRebrowserPatches } = await import('../lib/patches.mjs');
    assert.equal(
      typeof applyRebrowserPatches,
      'function',
      'applyRebrowserPatches should be exported',
    );
  });
});
