// SPDX-License-Identifier: MIT
// why: CLIVULN-03 — watchHashDir() returns PAGEHAUL_WATCH_HASH_DIR without
// validatePath, so an attacker-controlled env var with ../ could write hash files
// outside ~/.pagehaul/watch/. Pin: ../ is rejected and hash writes stay inside
// the safe boundary. No mock.module — real validatePath behavior is the contract.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { homedir } from 'node:os';
import * as watch from '../lib/watch.mjs';

const ORIGINAL_WATCH_HASH_DIR = process.env.PAGEHAUL_WATCH_HASH_DIR;
const DEFAULT_DIR = join(homedir(), '.pagehaul', 'watch');

beforeEach(() => {
  delete process.env.PAGEHAUL_WATCH_HASH_DIR;
});

afterEach(() => {
  if (ORIGINAL_WATCH_HASH_DIR !== undefined) {
    process.env.PAGEHAUL_WATCH_HASH_DIR = ORIGINAL_WATCH_HASH_DIR;
  } else {
    delete process.env.PAGEHAUL_WATCH_HASH_DIR;
  }
});

describe('watchHashDir rejects path traversal (CLIVULN-03)', () => {
  it('rejects ../ in PAGEHAUL_WATCH_HASH_DIR → PATH_TRAVERSAL', () => {
    process.env.PAGEHAUL_WATCH_HASH_DIR = '../../../etc/pagehaul';
    assert.throws(
      () => watch.watchHashDir(),
      (err) => err.code === 'PATH_TRAVERSAL',
    );
  });

  it('rejects absolute path outside home/cwd/tmp', () => {
    process.env.PAGEHAUL_WATCH_HASH_DIR = '/etc/pagehaul';
    assert.throws(
      () => watch.watchHashDir(),
      (err) => err.code === 'PATH_TRAVERSAL',
    );
  });

  it('allows default dir (no env var)', () => {
    // why: no env var → default ~/.pagehaul/watch which is under home (safe boundary)
    const dir = watch.watchHashDir();
    assert.equal(dir, DEFAULT_DIR);
  });

  it('allows a subdir of home', () => {
    process.env.PAGEHAUL_WATCH_HASH_DIR = join(homedir(), '.pagehaul', 'watch');
    assert.doesNotThrow(() => watch.watchHashDir());
  });
});

describe('saveHash validates target path before writing', () => {
  let tmpDir;

  beforeEach(async () => {
    const { mkdtemp } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    tmpDir = await mkdtemp(join(tmpdir(), 'pagehaul-watch-pin-'));
    process.env.PAGEHAUL_WATCH_HASH_DIR = tmpDir;
  });

  afterEach(async () => {
    delete process.env.PAGEHAUL_WATCH_HASH_DIR;
    const { rm } = await import('node:fs/promises');
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('writes hash file under the validated dir', async () => {
    await watch.saveHash('https://example.com/page', 'abc123', 'content');
    const { createHash } = await import('node:crypto');
    const { stat } = await import('node:fs/promises');
    const key = createHash('sha256').update('https://example.com/page').digest('hex');
    const hashFile = join(tmpDir, `${key}.json`);
    await assert.doesNotReject(() => stat(hashFile), 'hash file should exist under validated dir');
  });
});
