// SPDX-License-Identifier: MIT
// M3 pin: PAGEHAUL_WATCH_HASH_DIR overrides the default hash store path.
// why: watch.mjs hardcoded ~/.pagehaul/watch — env var shown in help text was
// dead (v4 campaign, M3). Fix: lazy accessor honoring the env var.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('watch: PAGEHAUL_WATCH_HASH_DIR override (M3)', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'pagehaul-watch-hash-'));
    process.env.PAGEHAUL_WATCH_HASH_DIR = tmpDir;
  });

  afterEach(async () => {
    delete process.env.PAGEHAUL_WATCH_HASH_DIR;
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('saveHash writes under the env dir, not ~/.pagehaul/watch', async () => {
    // why: core M3 test — env var must actually redirect the hash store
    const { saveHash } = await import('../lib/watch.mjs');
    await saveHash('https://example.com/test', 'abc123', 'content');
    // The hash file is sha256(url) + .json inside the env dir
    const { createHash } = await import('node:crypto');
    const key = createHash('sha256').update('https://example.com/test').digest('hex');
    const hashFile = join(tmpDir, `${key}.json`);
    await assert.doesNotReject(() => stat(hashFile), 'hash file should exist under tmpDir');
  });
});
