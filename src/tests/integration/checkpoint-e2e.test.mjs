// SPDX-License-Identifier: MIT
// ERR-CKP-001 to ERR-CKP-004: Checkpoint error recovery edge cases
// Tests for corrupted/malformed checkpoint data that loadCheckpoint must handle.
// state-management.test.mjs covers roundtrip, nonexistent, hasCheckpoint, createCheckpointPath.

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCheckpoint } from '../../lib/checkpoint.mjs';

describe('ERR-CKP: Checkpoint error recovery', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pagehaul-ckpt-err-'));

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ERR-CKP-001: returns null when checkpoint version does not match current', () => {
    const p = join(tmpDir, 'version-mismatch.json');
    // CHECKPOINT_VERSION is 2 — write version 1 to trigger mismatch
    writeFileSync(
      p,
      JSON.stringify({
        version: 1,
        queue: ['http://a.com'],
        visited: [],
        results: [],
        head: 0,
      }),
    );
    const result = loadCheckpoint(p);
    assert.equal(result, null);
  });

  it('ERR-CKP-002: returns null when queue is null (Array.isArray guard)', () => {
    const p = join(tmpDir, 'null-queue.json');
    writeFileSync(
      p,
      JSON.stringify({
        version: 2,
        queue: null,
        visited: [],
        results: [],
        head: 0,
      }),
    );
    const result = loadCheckpoint(p);
    assert.equal(result, null);
  });

  it('ERR-CKP-003: normalizes null results to empty array', () => {
    const p = join(tmpDir, 'null-results.json');
    writeFileSync(
      p,
      JSON.stringify({
        version: 2,
        queue: ['http://a.com'],
        visited: [],
        results: null,
        head: 0,
      }),
    );
    const result = loadCheckpoint(p);
    assert.ok(result, 'Should load checkpoint despite null results');
    assert.deepEqual(result.results, [], 'results should be normalized to empty array');
  });

  it('ERR-CKP-004: returns null when head is not a number (typeof guard)', () => {
    const p = join(tmpDir, 'non-number-head.json');
    writeFileSync(
      p,
      JSON.stringify({
        version: 2,
        queue: ['http://a.com'],
        visited: [],
        results: [],
        head: 'not-a-number',
      }),
    );
    const result = loadCheckpoint(p);
    assert.equal(result, null);
  });
});
