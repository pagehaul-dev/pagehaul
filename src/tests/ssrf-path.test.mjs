// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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
    // From /home/light/projects/pagehaul/src, this resolves to /etc/shadow
    // which is outside both cwd and homedir
    assert.throws(
      () => validatePath('../../../../etc/shadow'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });

  it('rejects absolute paths outside cwd and home', () => {
    assert.throws(
      () => validatePath('/tmp/exfil.json'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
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

  it('rejects traversal via --tier-hint file path (MED-7)', () => {
    assert.throws(
      () => validatePath('../../../../tmp/hint.json'),
      /outside safe boundary|cannot resolve|broken symlink/,
    );
  });
});
