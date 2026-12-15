// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { validatePath } from '../lib/ssrf.mjs';

describe('validatePath — path traversal guard', () => {
  it('allows relative paths within cwd', () => {
    const result = validatePath('./output.md');
    assert.ok(typeof result === 'string', 'returns resolved path');
    assert.ok(result.startsWith(process.cwd()), 'stays within cwd');
  });

  it('allows absolute paths within cwd', () => {
    const result = validatePath(process.cwd() + '/output.md');
    assert.ok(result.startsWith(process.cwd()), 'stays within cwd');
  });

  it('rejects path escaping both cwd and home via deep ../', () => {
    // This resolves to /etc/shadow, which is outside both cwd and homedir
    assert.throws(
      () => validatePath('../../../../../../../../../../etc/shadow'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });

  it('allows absolute paths within tmpdir', () => {
    // /tmp is a standard temp directory — allowed for batch files, checkpoints, etc.
    const result = validatePath(path.join(os.tmpdir(), 'exfil.json'));
    assert.ok(typeof result === 'string', 'returns resolved path');
  });

  it('rejects paths to /etc', () => {
    assert.throws(
      () => validatePath('/etc/shadow'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });

  it('rejects paths to /var', () => {
    assert.throws(
      () => validatePath('/var/log/cron'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });
});

// Moved from scrape.test.mjs — CLI path validation tests
describe('CLI path validation (consolidated)', () => {
  it('rejects traversal via --batch file path (MED-7)', () => {
    assert.throws(
      () => validatePath('/etc/passwd'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });

  it('rejects traversal via --proxy-list file path (MED-7)', () => {
    assert.throws(
      () => validatePath('/etc/shadow'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });

  it('rejects traversal via --checkpoint-path (MED-7)', () => {
    assert.throws(
      () => validatePath('/var/log/exfil.json'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });

  it('allows traversal that lands in tmpdir (MED-7)', () => {
    // Absolute path within tmpdir — validates boundary check includes $TMPDIR
    const tmpFile = path.join(os.tmpdir(), 'hint.json');
    const result = validatePath(tmpFile);
    assert.ok(typeof result === 'string', 'returns resolved path');
  });
});
