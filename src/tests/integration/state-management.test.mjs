// SPDX-License-Identifier: MIT
// STATE-001: Disk cache cross-request
// Verifies cache write/read roundtrip and checkpoint save/load roundtrip.

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cacheWrite, cacheRead } from '../../lib/cache.mjs';
import {
  saveCheckpoint,
  loadCheckpoint,
  hasCheckpoint,
  createCheckpointPath,
} from '../../lib/checkpoint.mjs';

// ─── STATE-001: Disk cache ─────────────────────────────────────────────────

describe('STATE-001: Disk cache cross-request', () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'pagehaul-cache-'));

  after(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('cached URL returns same content on second read', () => {
    const url = 'http://test-cache.example.com/page';
    const html = '<html><body><h1>Cached</h1></body></html>';

    cacheWrite(url, 'ultralight', 'markdown', html, undefined, { cacheDir });
    const cached = cacheRead(url, 'ultralight', 'markdown', undefined, { cacheDir });

    assert.ok(cached, 'Should return cached content');
    assert.ok(cached.includes('Cached'), 'Cached content should match original');
  });

  it('returns null for cache miss', () => {
    const result = cacheRead('http://miss.example.com/none', 'ultralight', 'markdown', undefined, {
      cacheDir,
    });
    assert.equal(result, null, 'Cache miss should return null');
  });

  it('different tier produces different cache key', () => {
    const url = 'http://tier-test.example.com';
    cacheWrite(url, 'ultralight', 'markdown', 'ultra-content', undefined, { cacheDir });
    cacheWrite(url, 'balanced', 'markdown', 'balanced-content', undefined, { cacheDir });

    const ultra = cacheRead(url, 'ultralight', 'markdown', undefined, { cacheDir });
    const balanced = cacheRead(url, 'balanced', 'markdown', undefined, { cacheDir });

    assert.equal(ultra, 'ultra-content');
    assert.equal(balanced, 'balanced-content');
  });

  it('selector parameter creates distinct cache entries', () => {
    const url = 'http://selector-test.example.com';
    cacheWrite(url, 'ultralight', 'markdown', 'full', undefined, { cacheDir });
    cacheWrite(url, 'ultralight', 'markdown', 'partial', '.main', { cacheDir });

    const full = cacheRead(url, 'ultralight', 'markdown', undefined, { cacheDir });
    const partial = cacheRead(url, 'ultralight', 'markdown', '.main', { cacheDir });

    assert.equal(full, 'full');
    assert.equal(partial, 'partial');
  });
});

// ─── STATE-002: Checkpoint save/resume ──────────────────────────────────────

describe('STATE-002: Checkpoint save/resume', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pagehaul-ckpt-'));

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('save then load returns same state with visited as Set', () => {
    const ckptPath = join(tmpDir, 'test-checkpoint.json');
    const state = {
      queue: ['http://a.com', 'http://b.com'],
      visited: ['http://a.com'],
      results: [{ url: 'http://a.com', status: 200 }],
      head: 1,
      meta: { seedUrl: 'http://a.com', maxDepth: 2 },
    };

    saveCheckpoint(ckptPath, state);
    const loaded = loadCheckpoint(ckptPath);

    assert.ok(loaded, 'Should load checkpoint');
    // why: queue sliced from head — only unprocessed entries saved (head=1 → [b])
    assert.deepEqual(loaded.queue, ['http://b.com']);
    assert.deepEqual(loaded.results, state.results);
    assert.equal(loaded.head, 0, 'head resets to 0 (unprocessed start at index 0)');
    assert.deepEqual(loaded.meta, state.meta);
    assert.ok(loaded.visited instanceof Set, 'visited should be reconstructed as Set');
    assert.ok(loaded.visited.has('http://a.com'), 'visited should contain a.com');
  });

  it('loadCheckpoint returns null for nonexistent file', () => {
    const result = loadCheckpoint(join(tmpDir, 'does-not-exist.json'));
    assert.equal(result, null);
  });

  it('loadCheckpoint returns null for corrupted JSON', () => {
    const corruptPath = join(tmpDir, 'corrupt.json');
    saveCheckpoint(corruptPath, {
      queue: [],
      visited: [],
      results: [],
      head: 0,
    });
    // Overwrite with bad JSON
    writeFileSync(corruptPath, '{invalid json!!!');

    const result = loadCheckpoint(corruptPath);
    assert.equal(result, null);
  });

  it('hasCheckpoint returns true for valid file, false for missing', () => {
    const path1 = join(tmpDir, 'exists.json');
    const path2 = join(tmpDir, 'missing.json');

    saveCheckpoint(path1, { queue: [], visited: [], results: [], head: 0 });

    assert.ok(hasCheckpoint(path1));
    assert.equal(hasCheckpoint(path2), false);
  });

  it('createCheckpointPath is deterministic for same URL', () => {
    // validatePath requires paths inside safe boundary — use cwd (default)
    const p1 = createCheckpointPath('http://example.com');
    const p2 = createCheckpointPath('http://example.com');
    const p3 = createCheckpointPath('http://other.com');

    assert.equal(p1, p2, 'Same URL should produce same path');
    assert.notEqual(p1, p3, 'Different URLs should produce different paths');

    // Clean up generated checkpoint files from cwd
    rmSync(p1, { force: true });
    rmSync(p3, { force: true });
  });
});
