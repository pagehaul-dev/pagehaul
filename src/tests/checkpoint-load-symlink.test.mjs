// SPDX-License-Identifier: MIT
// Regression pin for CodeQL #44: loadCheckpoint must fail closed on a symlinked
// checkpoint path (TOCTOU between validatePath and read). Symlink must never be
// followed, so a valid payload at the target must still yield null.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadCheckpoint } from '../lib/checkpoint.mjs';

const TMP_DIR = path.join(process.cwd(), '.test-checkpoint-symlink-tmp');
const testFiles = [];

function trackFile(filePath) {
  testFiles.push(filePath);
}

before(() => {
  fs.mkdirSync(TMP_DIR, { recursive: true });
});

after(() => {
  for (const f of testFiles) {
    try {
      fs.unlinkSync(f);
    } catch {
      // already gone, or never created
    }
  }
  try {
    fs.rmdirSync(TMP_DIR);
  } catch {
    // non-empty or already removed
  }
});

describe('loadCheckpoint symlink guard', () => {
  it('fails closed when checkpoint path is a symlink (POSIX O_NOFOLLOW / Windows lstat)', (t) => {
    const realTarget = path.join(TMP_DIR, 'real-target.json');
    const symlinkPath = path.join(TMP_DIR, 'link.json');
    trackFile(realTarget);
    trackFile(symlinkPath);

    // A valid checkpoint payload at the target — if the symlink were followed,
    // loadCheckpoint would return parsed state; fail-closed means we must NOT
    // read it, so the assert below must see null.
    fs.writeFileSync(
      realTarget,
      JSON.stringify({ version: 2, queue: [], visited: [], results: [], head: 0 }),
      'utf8',
    );

    // Plant the symlink. On Windows without Developer Mode this throws EPERM.
    try {
      fs.symlinkSync(realTarget, symlinkPath);
    } catch (err) {
      if (process.platform === 'win32' && err.code === 'EPERM') {
        t.skip('cannot create symlinks on this Windows runner (no Developer Mode)');
        return;
      }
      throw err;
    }

    assert.equal(
      loadCheckpoint(symlinkPath),
      null,
      'symlinked checkpoint must fail closed without reading the target',
    );
  });

  it('returns null for missing checkpoint (ENOENT preserved)', () => {
    assert.equal(loadCheckpoint(path.join(TMP_DIR, 'does-not-exist.json')), null);
  });
});
