// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { validatePath } from '../lib/ssrf.mjs';

describe('validatePath', () => {
  it('accepts a normal valid path (cwd)', () => {
    const result = validatePath(process.cwd());
    assert.ok(result);
    assert.ok(result.startsWith(process.cwd()));
  });

  it('rejects path with null bytes', () => {
    assert.throws(() => validatePath('/valid/path\x00/evil'), { message: /null byte/i });
  });

  it('rejects null bytes before path.resolve', () => {
    // If null byte stripping happens before resolution, path.resolve sees the
    // cleaned string. Rejecting immediately (fail-closed) is the safest approach.
    const pathWithNull = '\x00/etc/passwd';
    assert.throws(() => validatePath(pathWithNull), { message: /null byte/i });
  });

  it('rejects broken symlink (fail-closed)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpath-test-'));
    const brokenLink = path.join(tmpDir, 'broken');
    try {
      fs.symlinkSync('/nonexistent-target-that-does-not-exist', brokenLink);
      assert.throws(() => validatePath(brokenLink), { message: /reject|cannot|broken|resolve/i });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects traversal outside allowed boundaries', () => {
    // Absolute paths that aren't under cwd, home, or tmpdir are rejected
    assert.throws(() => validatePath('/'));
    // /tmp is allowed — it's a standard temp directory
    assert.ok(validatePath(os.tmpdir()));
  });

  it('rejects relative path traversal that escapes cwd', () => {
    // A path that goes up enough levels to leave home/cwd
    // path.resolve normalises ../ components, realpath resolves
    // symlinks, then the boundary check catches the escape.
    const deepUp = new Array(50).fill('..').join('/');
    assert.throws(() => validatePath(deepUp));
  });

  it('normalizes path separators via path.resolve', () => {
    // path.resolve normalizes `..` components. This test verifies
    // that the returned path is the resolved canonical path.
    const cwd = process.cwd();
    const parent = path.dirname(cwd);
    const basename = path.basename(cwd);
    const roundtrip = path.join(parent, basename);
    // roundtrip is the same as cwd (just not canonicalised by realpath)
    // validatePath resolves symlinks via realpathSync so the result
    // should equal the real path of cwd.
    const result = validatePath(roundtrip);
    assert.ok(result);
    assert.strictEqual(result, fs.realpathSync(cwd));
  });

  it('does not confuse unicode lookalike dots for path traversal', () => {
    // Fullwidth dots (U+FF0E) look like regular dots but are NOT
    // treated as `..` by path.resolve — they're just a directory name.
    // If the implementation only checks for `../` as a substring, this
    // would bypass. Since path.resolve handles them as literal chars,
    // the `..` segments do real traversal and escape every boundary.
    // Enough `..` to reach the filesystem root from any cwd depth.
    assert.throws(() => validatePath('．．/../../../../../../../../etc/passwd'));
  });

  it('returns canonical realpath, not unresolved path', () => {
    // The function should return the realpath (symlink-resolved) path
    // rather than the unresolved path.resolve result.
    const cwd = process.cwd();
    const result = validatePath(cwd);
    assert.strictEqual(result, fs.realpathSync(cwd));
  });
});
