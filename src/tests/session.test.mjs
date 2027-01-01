// SPDX-License-Identifier: MIT
/* eslint-disable no-empty, no-unsafe-finally -- intentional empty catch blocks in test cleanup; teardowns rethrow non-ENOENT errors */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  getSessionDir,
  clearSession,
  _validateSessionName,
  SESSION_NAME_RE,
  SESSIONS_DIR,
  _getTtlMs,
  _getMaxSessions,
  _getSweepDisabled,
  SESSION_SWEEP_INTERVAL_MS,
  _activeSessions,
  _activeSessionCounts,
  markSessionActive,
  markSessionInactive,
  isSessionActive,
  _listRemainingSessions,
  _dirSize,
  sweepSessions,
  listSessions,
  _getSweepAllowRoot,
  _tightenDirPerms,
} from '../lib/session.mjs';

const SRC_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// ─── Isolated temp directory for tests ───────────────────────────────────────
// why: prevents sweep/clear tests from touching real user sessions
let testDir;

before(() => {
  testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-session-test-'));
});

after(() => {
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {}
  // cleanup any sessions created via getSessionDir (uses real SESSIONS_DIR)
  for (const name of _activeSessions) {
    try {
      markSessionInactive(name);
      clearSession(name);
    } catch {}
  }
});

// ─── Helper: create session dir + file in temp dir ──────────────────────────
function createTestSession(dir, name, opts = {}) {
  const sessionDir = path.join(dir, name);
  fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  // create a small file so dirSize can measure
  fs.writeFileSync(path.join(sessionDir, 'cookies.json'), '{}');
  // stagger mtime for deterministic LRU ordering if requested
  if (opts.mtimeMs !== undefined) {
    fs.utimesSync(sessionDir, new Date(opts.mtimeMs), new Date(opts.mtimeMs));
  }
  return sessionDir;
}

// ─── getSessionDir ──────────────────────────────────────────────────────────
describe('getSessionDir', () => {
  it('creates directory with session name', () => {
    const name = `test-sess-${Date.now()}`;
    try {
      const dir = getSessionDir(name);
      assert.ok(fs.existsSync(dir));
      assert.ok(dir.endsWith(name));
    } finally {
      try {
        clearSession(name);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('creates with 0o700 permissions', () => {
    const name = `test-perms-${Date.now()}`;
    try {
      const dir = getSessionDir(name);
      const stat = fs.statSync(dir);
      if (process.platform !== 'win32') {
        // NTFS has no POSIX permission bits — skip mode assertion on Windows
        const mode = (stat.mode & 0o777).toString(8);
        assert.equal(mode, '700');
      }
    } finally {
      try {
        clearSession(name);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('rejects invalid names', () => {
    assert.throws(() => getSessionDir(''), /Invalid session name/);
    assert.throws(() => getSessionDir('../etc'), /Invalid session name/);
    assert.throws(() => getSessionDir('a b'), /Invalid session name/);
  });

  it('is idempotent — calling twice returns same dir', () => {
    const name = `test-idempotent-${Date.now()}`;
    try {
      const d1 = getSessionDir(name);
      const d2 = getSessionDir(name);
      assert.equal(d1, d2);
    } finally {
      try {
        clearSession(name);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });
});

// ─── clearSession ───────────────────────────────────────────────────────────
describe('clearSession', () => {
  it('deletes session directory', () => {
    const name = `test-clear-${Date.now()}`;
    const dir = getSessionDir(name);
    assert.ok(fs.existsSync(dir), 'session dir exists after creation');
    clearSession(name);
    assert.ok(!fs.existsSync(dir), 'session dir gone after clear');
  });

  it('is idempotent — clearing nonexistent session is safe', () => {
    clearSession('nonexistent-session-xyz');
    // no throw = pass
  });

  it('throws on active session', () => {
    const name = `test-clear-active-${Date.now()}`;
    const dir = getSessionDir(name);
    markSessionActive(name);
    try {
      assert.throws(() => clearSession(name), /Cannot clear active session/);
      assert.ok(fs.existsSync(dir), 'active dir should NOT be deleted');
    } finally {
      markSessionInactive(name);
      try {
        clearSession(name);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });
});

// ─── In-use registry ────────────────────────────────────────────────────────
describe('in-use registry', () => {
  // why: clean registry between tests — Set is module-level
  after(() => {
    markSessionInactive('reg-a');
    markSessionInactive('reg-b');
    markSessionInactive('reg-c');
  });

  it('markSessionActive / isSessionActive / markSessionInactive lifecycle', () => {
    assert.equal(isSessionActive('reg-a'), false);
    markSessionActive('reg-a');
    assert.equal(isSessionActive('reg-a'), true);
    markSessionInactive('reg-a');
    assert.equal(isSessionActive('reg-a'), false);
  });

  it('markSessionInactive is idempotent', () => {
    markSessionActive('reg-b');
    markSessionInactive('reg-b');
    // second call should not throw
    markSessionInactive('reg-b');
    assert.equal(isSessionActive('reg-b'), false);
  });

  it('multiple active sessions tracked independently', () => {
    markSessionActive('reg-a');
    markSessionActive('reg-c');
    assert.equal(isSessionActive('reg-a'), true);
    assert.equal(isSessionActive('reg-c'), true);
    markSessionInactive('reg-a');
    assert.equal(isSessionActive('reg-a'), false);
    assert.equal(isSessionActive('reg-c'), true);
    markSessionInactive('reg-c');
  });

  it('_activeSessions Set is accessible for testing', () => {
    assert.ok(_activeSessions instanceof Set);
    const before = _activeSessions.size;
    markSessionActive('reg-a');
    assert.equal(_activeSessions.size, before + 1);
    markSessionInactive('reg-a');
    assert.equal(_activeSessions.size, before);
  });
});

// ─── Refcount registry ────────────────────────────────────────────────────────
// markSessionActive/markSessionInactive are refcounted: a session held by
// multiple consumers stays active until every consumer releases it.
describe('refcount registry', () => {
  after(() => {
    markSessionInactive('ref-a');
    markSessionInactive('ref-b');
    markSessionInactive('ref-c');
  });

  it('refcount increments/decrements, session active until count reaches zero', () => {
    assert.equal(_activeSessionCounts.get('ref-a'), undefined);
    assert.equal(isSessionActive('ref-a'), false);

    markSessionActive('ref-a');
    assert.equal(_activeSessionCounts.get('ref-a'), 1);
    assert.equal(isSessionActive('ref-a'), true);

    markSessionActive('ref-a');
    assert.equal(_activeSessionCounts.get('ref-a'), 2);
    assert.equal(isSessionActive('ref-a'), true);

    // First release does NOT deactivate — second consumer still holds it
    markSessionInactive('ref-a');
    assert.equal(_activeSessionCounts.get('ref-a'), 1);
    assert.equal(isSessionActive('ref-a'), true);

    // Second release deactivates
    markSessionInactive('ref-a');
    assert.equal(_activeSessionCounts.get('ref-a'), undefined);
    assert.equal(isSessionActive('ref-a'), false);
  });

  it('markSessionInactive is idempotent below zero', () => {
    markSessionActive('ref-b');
    assert.equal(_activeSessionCounts.get('ref-b'), 1);
    markSessionInactive('ref-b');
    assert.equal(_activeSessionCounts.get('ref-b'), undefined);
    // extra release must not throw or go negative
    markSessionInactive('ref-b');
    assert.equal(_activeSessionCounts.get('ref-b'), undefined);
    assert.equal(isSessionActive('ref-b'), false);
  });

  it('independent sessions tracked independently', () => {
    markSessionActive('ref-c');
    markSessionActive('ref-c');
    markSessionActive('ref-a'); // different session, count stays 1
    assert.equal(_activeSessionCounts.get('ref-c'), 2);
    assert.equal(_activeSessionCounts.get('ref-a'), 1);
    markSessionInactive('ref-c');
    assert.equal(_activeSessionCounts.get('ref-c'), 1);
    assert.equal(_activeSessionCounts.get('ref-a'), 1);
    markSessionInactive('ref-c');
    markSessionInactive('ref-a');
    assert.equal(_activeSessionCounts.get('ref-c'), undefined);
    assert.equal(_activeSessionCounts.get('ref-a'), undefined);
  });
});

// ─── Constants ──────────────────────────────────────────────────────────────
describe('constants', () => {
  it('SESSIONS_DIR is a valid path', () => {
    assert.ok(typeof SESSIONS_DIR === 'string');
    assert.ok(SESSIONS_DIR.includes('.pagehaul'));
  });

  it('SESSION_NAME_RE rejects invalid names', () => {
    assert.ok(!SESSION_NAME_RE.test(''));
    assert.ok(!SESSION_NAME_RE.test('../etc'));
    assert.ok(!SESSION_NAME_RE.test('a b'));
    assert.ok(!SESSION_NAME_RE.test('a.b'));
  });

  it('SESSION_NAME_RE accepts valid names', () => {
    assert.ok(SESSION_NAME_RE.test('my-session'));
    assert.ok(SESSION_NAME_RE.test('session_1'));
    assert.ok(SESSION_NAME_RE.test('abc123'));
  });

  it('SESSION_SWEEP_INTERVAL_MS is 10 minutes', () => {
    assert.equal(SESSION_SWEEP_INTERVAL_MS, 600_000);
  });

  it('_getTtlMs reads env var with 24h default', () => {
    // default is 24h
    const saved = process.env.PAGEHAUL_SESSION_TTL_HOURS;
    try {
      delete process.env.PAGEHAUL_SESSION_TTL_HOURS;
      assert.equal(_getTtlMs(), 24 * 3_600_000);
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '0';
      assert.equal(_getTtlMs(), 0);
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '48';
      assert.equal(_getTtlMs(), 48 * 3_600_000);
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_TTL_HOURS = saved;
      else delete process.env.PAGEHAUL_SESSION_TTL_HOURS;
    }
  });

  it('_getTtlMs: empty string → default 24h', () => {
    const saved = process.env.PAGEHAUL_SESSION_TTL_HOURS;
    try {
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '';
      assert.equal(_getTtlMs(), 24 * 3_600_000, 'empty string → default');
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '   ';
      assert.equal(_getTtlMs(), 24 * 3_600_000, 'whitespace → default');
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '1e305';
      assert.equal(_getTtlMs(), 24 * 3_600_000, 'overflow (ms not finite) → default');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_TTL_HOURS = saved;
      else delete process.env.PAGEHAUL_SESSION_TTL_HOURS;
    }
  });

  it('_getTtlMs: NaN and negative → default 24h (0 disables, negative does not)', () => {
    const saved = process.env.PAGEHAUL_SESSION_TTL_HOURS;
    try {
      process.env.PAGEHAUL_SESSION_TTL_HOURS = 'not-a-number';
      assert.equal(_getTtlMs(), 24 * 3_600_000, 'NaN → default');
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '-5';
      assert.equal(_getTtlMs(), 24 * 3_600_000, 'negative → default, not 0');
      // -0 parses to 0 (disabled), same as '0'
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '-0';
      assert.equal(_getTtlMs(), 0, '-0 → 0 (disabled), same as "0"');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_TTL_HOURS = saved;
      else delete process.env.PAGEHAUL_SESSION_TTL_HOURS;
    }
  });

  it('_getMaxSessions reads env var with default 10, min 1', () => {
    const saved = process.env.PAGEHAUL_SESSION_MAX;
    try {
      delete process.env.PAGEHAUL_SESSION_MAX;
      assert.equal(_getMaxSessions(), 10);
      process.env.PAGEHAUL_SESSION_MAX = '0';
      assert.equal(_getMaxSessions(), 1); // min 1
      process.env.PAGEHAUL_SESSION_MAX = '5';
      assert.equal(_getMaxSessions(), 5);
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
      else delete process.env.PAGEHAUL_SESSION_MAX;
    }
  });

  it('_getMaxSessions: empty string → default 10', () => {
    const saved = process.env.PAGEHAUL_SESSION_MAX;
    try {
      process.env.PAGEHAUL_SESSION_MAX = '';
      assert.equal(_getMaxSessions(), 10, 'empty string → default');
      process.env.PAGEHAUL_SESSION_MAX = '   ';
      assert.equal(_getMaxSessions(), 10, 'whitespace → default');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
      else delete process.env.PAGEHAUL_SESSION_MAX;
    }
  });

  it('_getMaxSessions: NaN and negative → default 10', () => {
    const saved = process.env.PAGEHAUL_SESSION_MAX;
    try {
      process.env.PAGEHAUL_SESSION_MAX = 'not-a-number';
      assert.equal(_getMaxSessions(), 10, 'NaN → default');
      process.env.PAGEHAUL_SESSION_MAX = '-5';
      assert.equal(_getMaxSessions(), 10, 'negative → default');
      process.env.PAGEHAUL_SESSION_MAX = '3.7';
      assert.equal(_getMaxSessions(), 3, 'Math.floor(3.7) = 3');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
      else delete process.env.PAGEHAUL_SESSION_MAX;
    }
  });

  it('_getSweepDisabled returns false by default', () => {
    const saved = process.env.PAGEHAUL_SESSION_SWEEP_DISABLE;
    try {
      delete process.env.PAGEHAUL_SESSION_SWEEP_DISABLE;
      assert.equal(_getSweepDisabled(), false);
      process.env.PAGEHAUL_SESSION_SWEEP_DISABLE = '1';
      assert.equal(_getSweepDisabled(), true);
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_SWEEP_DISABLE = saved;
      else delete process.env.PAGEHAUL_SESSION_SWEEP_DISABLE;
    }
  });

  it('_getSweepAllowRoot reads env var with strict equality only', () => {
    const saved = process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
    try {
      delete process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
      assert.equal(_getSweepAllowRoot(), false, 'unset -> false');
      process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = '0';
      assert.equal(_getSweepAllowRoot(), false, "'0' -> false (no truthy coercion)");
      process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = 'false';
      assert.equal(_getSweepAllowRoot(), false, "'false' -> false (no truthy coercion)");
      process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = '1';
      assert.equal(_getSweepAllowRoot(), true, "'1' -> true");
      // Only the exact string '1' means allowed — everything else is denied
      for (const bad of ['', 'true', 'TRUE', ' 1 ', '1\n', '01', '2', 'yes']) {
        process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = bad;
        assert.equal(
          _getSweepAllowRoot(),
          false,
          `JSON.stringify(bad) + ' -> false (strict equality only)'`,
        );
      }
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = saved;
      else delete process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
    }
  });
});

// ─── _dirSize ───────────────────────────────────────────────────────────────
describe('_dirSize', () => {
  it('returns 0 for empty directory', () => {
    const emptyDir = path.join(testDir, 'empty');
    fs.mkdirSync(emptyDir);
    assert.equal(_dirSize(emptyDir), 0);
  });

  it('measures file sizes', () => {
    const dir = path.join(testDir, 'sized');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'world!');
    assert.equal(_dirSize(dir), 11); // 5 + 6
  });

  it('skips symlinks', () => {
    const dir = path.join(testDir, 'symlink-dir');
    fs.mkdirSync(dir);
    const target = path.join(dir, 'real.txt');
    fs.writeFileSync(target, 'x'.repeat(1000));
    const link = path.join(dir, 'link.txt');
    fs.symlinkSync(target, link);
    // _dirSize should measure real.txt but skip link.txt
    const size = _dirSize(dir);
    assert.ok(size >= 1000 && size < 2000, `expected ~1000, got ${size}`);
  });

  it('handles nonexistent directory gracefully', () => {
    assert.equal(_dirSize(path.join(testDir, 'nonexistent-dir-' + Date.now())), 0);
  });
});

// ─── _listRemainingSessions ─────────────────────────────────────────────────
describe('_listRemainingSessions', () => {
  it('returns empty array for nonexistent dir', () => {
    const result = _listRemainingSessions(path.join(testDir, 'nonexistent-sessions-' + Date.now()));
    assert.deepEqual(result, []);
  });

  it('lists valid session directories', () => {
    const listDir = path.join(testDir, 'list-test');
    fs.mkdirSync(listDir);
    createTestSession(listDir, 'sess-a');
    createTestSession(listDir, 'sess-b');

    const result = _listRemainingSessions(listDir);
    const names = result.map((s) => s.name).sort();
    assert.deepEqual(names, ['sess-a', 'sess-b']);
    for (const s of result) {
      assert.ok(typeof s.mtimeMs === 'number');
      assert.equal(s.active, false);
    }
  });

  it('skips symlinks', () => {
    const listDir = path.join(testDir, 'list-symlink');
    fs.mkdirSync(listDir);
    const realDir = path.join(listDir, 'real-sess');
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, 'f.txt'), '{}');
    // symlink that looks like a session
    const linkDir = path.join(listDir, 'link-sess');
    fs.symlinkSync(realDir, linkDir);

    const result = _listRemainingSessions(listDir);
    const names = result.map((s) => s.name);
    assert.ok(names.includes('real-sess'));
    assert.ok(!names.includes('link-sess'));
  });

  it('excludes invalid session names', () => {
    const listDir = path.join(testDir, 'list-invalid');
    fs.mkdirSync(listDir);
    createTestSession(listDir, 'valid-session');
    fs.mkdirSync(path.join(listDir, '../escape'));

    const result = _listRemainingSessions(listDir);
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'valid-session');
  });
});

// ─── _validateSessionName ───────────────────────────────────────────────────
describe('_validateSessionName', () => {
  it('throws on empty', () => {
    assert.throws(() => _validateSessionName(''), /Invalid session name/);
  });

  it('throws on path traversal', () => {
    assert.throws(() => _validateSessionName('../etc/passwd'), /Invalid session name/);
  });

  it('throws on spaces', () => {
    assert.throws(() => _validateSessionName('my session'), /Invalid session name/);
  });

  it('accepts valid names', () => {
    // should not throw
    _validateSessionName('my-session_1');
  });
});

// ─── _ensureParentDirs ──────────────────────────────────────────────────────
describe('_ensureParentDirs', () => {
  it('does not throw (SESSIONS_DIR exists or is created)', () => {
    // _ensureParentDirs runs at module load — just verify it didn't crash
    assert.ok(fs.existsSync(SESSIONS_DIR));
  });
});

// ─── _tightenDirPerms ─────────────────────────────────────────────────────────
describe('_tightenDirPerms', () => {
  // why: mkdirSync(mode) does not tighten pre-existing dirs, so pre-existing
  // PageHaul-owned session dirs created under a loose umask must be tightened.
  // These tests run on POSIX only (uid 1000 here); win32 is covered by the
  // platform-skip branch below via defineProperty.
  // Fixtures chmod'd explicitly so a loose umask cannot make them flaky.

  function chmodDir(dir, mode) {
    fs.chmodSync(dir, mode);
    return fs.statSync(dir).mode & 0o777;
  }

  it('tightens a pre-existing 0o755 dir to 0o700', () => {
    if (process.platform === 'win32') return;
    const dir = path.join(testDir, 'tighten-' + Date.now());
    fs.mkdirSync(dir, { recursive: true });
    try {
      assert.equal(chmodDir(dir, 0o755), 0o755, 'fixture should start at 0o755');
      _tightenDirPerms(dir);
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'expected 0o700 after tighten');
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('leaves an already-0o700 dir untouched', () => {
    if (process.platform === 'win32') return;
    const dir = path.join(testDir, 'already-' + Date.now());
    fs.mkdirSync(dir, { recursive: true });
    try {
      assert.equal(chmodDir(dir, 0o700), 0o700);
      _tightenDirPerms(dir);
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('does not touch a symlink or its target', () => {
    if (process.platform === 'win32') return;
    const dir = path.join(testDir, 'symlink-tighten-' + Date.now());
    const target = path.join(dir, 'real-target');
    fs.mkdirSync(target, { recursive: true, mode: 0o755 });
    const link = path.join(dir, 'link-sess');
    fs.symlinkSync(target, link);
    try {
      _tightenDirPerms(link); // open with O_NOFOLLOW -> skip, target untouched
      assert.equal(fs.statSync(target).mode & 0o777, 0o755, 'symlink target must not be tightened');
      assert.ok(fs.existsSync(link));
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('tolerates ENOENT (nonexistent dir) without throwing', () => {
    assert.doesNotThrow(() =>
      _tightenDirPerms(path.join(testDir, 'nonexistent-tighten-' + Date.now())),
    );
  });

  it('skips a dir owned by another UID without throwing or warning (non-owner silent skip)', () => {
    if (process.platform === 'win32' || typeof process.geteuid !== 'function') return;
    const dir = path.join(testDir, 'nonowned-' + Date.now());
    fs.mkdirSync(dir, { recursive: true });
    try {
      assert.equal(chmodDir(dir, 0o755), 0o755);
      const realGeteuid = process.geteuid;
      try {
        Object.defineProperty(process, 'geteuid', { value: () => 999999, configurable: true });
        // we are not the owner and not root: nothing may be tightened
        assert.doesNotThrow(() => _tightenDirPerms(dir));
        assert.equal(fs.statSync(dir).mode & 0o777, 0o755, 'non-owned dir must be left untouched');
      } finally {
        Object.defineProperty(process, 'geteuid', { value: realGeteuid, configurable: true });
      }
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('does not call fchmodSync for a foreign-UID dir (mode unchanged = 0 calls)', async () => {
    if (process.platform === 'win32' || typeof process.geteuid !== 'function') return;

    // Runs in a child process so the geteuid stub cannot leak to other tests.
    // If fchmodSync were called on this 0o755 dir we own, mode would become
    // 0o0700 ((0o755 & 0o7700) | 0o0700). Mode staying at 0o755 proves 0 calls.
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import * as fs from 'node:fs';
import { _tightenDirPerms } from ${JSON.stringify('file://' + SRC_DIR + '/lib/session.mjs')};

const realGeteuid = process.geteuid;
Object.defineProperty(process, 'geteuid', { value: () => 999999, configurable: true });

try {
  const dir = ${JSON.stringify(path.join(testDir, 'placeholder'))};
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o755);
  const modeBefore = fs.statSync(dir).mode & 0o777;
  if (modeBefore !== 0o755) throw new Error('fixture should start at 0o755, got ' + modeBefore.toString(8));

  _tightenDirPerms(dir);

  const modeAfter = fs.statSync(dir).mode & 0o777;
  if (modeAfter !== 0o755) {
    throw new Error('non-owned dir was tightened: ' + modeBefore.toString(8) + ' -> ' + modeAfter.toString(8) + ' (fchmodSync was called)');
  }
  process.exit(0);
} finally {
  Object.defineProperty(process, 'geteuid', { value: realGeteuid, configurable: true });
}
`,
      ],
      { cwd: SRC_DIR, encoding: 'utf8' },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const code = await new Promise((resolve) => {
      child.on('exit', (c) => resolve(c));
    });
    assert.equal(
      code,
      0,
      'child process exited cleanly; stdout: ' + stdout + '; stderr: ' + stderr,
    );
  });

  it('leaves a sticky-bit dir untouched (shared dirs are never PageHaul-owned)', () => {
    if (process.platform === 'win32') return;
    const dir = path.join(testDir, 'sticky-' + Date.now());
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.chmodSync(dir, 0o1755);
      assert.equal(fs.statSync(dir).mode & 0o7777, 0o1755, 'fixture should start at 0o1755');
      _tightenDirPerms(dir);
      assert.equal(
        fs.statSync(dir).mode & 0o7777,
        0o1755,
        'sticky bit and group/other bits must be preserved',
      );
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  });

  it('skips tightening on win32 (no TypeError from getuid-style platform assumptions)', () => {
    const realPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      const dir = path.join(testDir, 'win32-' + Date.now());
      fs.mkdirSync(dir, { recursive: true });
      try {
        // On real Windows NTFS stat().mode & 0o777 returns 0o666, not 0o755,
        // so capture the actual pre-call mode and assert _tightenDirPerms
        // left it unchanged (win32 skip branch). Chmod itself is not asserted
        // because NTFS ignores Unix permission bits.
        const modeBefore = chmodDir(dir, 0o755);
        // should not throw and should not tighten on win32
        assert.doesNotThrow(() => _tightenDirPerms(dir));
        assert.equal(fs.statSync(dir).mode & 0o777, modeBefore, 'win32 must skip tightening');
      } finally {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true });
    }
  });
});

// ─── sweepSessions ──────────────────────────────────────────────────────────
describe('sweepSessions', () => {
  // why: use isolated temp dirs for every sweep test — never touch real sessions
  let sweepDir;
  const now = Date.now();

  before(() => {
    sweepDir = path.join(testDir, `sweep-${now}`);
    fs.mkdirSync(sweepDir, { recursive: true });
  });

  after(() => {
    try {
      fs.rmSync(sweepDir, { recursive: true, force: true });
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  });

  it('sweepSessions proceeds regardless of ALLOW_ROOT (non-root)', () => {
    // Non-root: _isRoot is false, so SESSION_SWEEP_ALLOW_ROOT is never a
    // precondition failure — sweep proceeds for every env value.
    const saved = process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
    try {
      for (const val of [undefined, '0', '1', 'true', 'TRUE', ' 1 ', 'yes']) {
        if (val === undefined) delete process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
        else process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = val;
        const r = sweepSessions({ dir: sweepDir, dryRun: true });
        assert.equal(r.errors, 0, `errors should be 0 for ALLOW_ROOT=${JSON.stringify(val)}`);
        assert.equal(r.swept, 0, 'dryRun sweeps nothing');
      }
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = saved;
      else delete process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
    }
  });

  it('returns empty result for nonexistent dir', () => {
    const r = sweepSessions({ dir: path.join(testDir, 'nonexistent-sweep-' + now) });
    assert.deepEqual(r, { swept: 0, kept: 0, errors: 0 });
  });

  it('sweeps expired session (mtime 25h ago)', () => {
    const dir = path.join(sweepDir, 'expired1');
    fs.mkdirSync(dir, { recursive: true });
    const expiredTime = now - 25 * 3600_000; // 25h ago
    fs.utimesSync(dir, new Date(expiredTime), new Date(expiredTime));

    const r = sweepSessions({ dir: sweepDir });
    assert.ok(r.swept >= 1, `expected swept >= 1, got ${r.swept}`);
    assert.ok(!fs.existsSync(dir), 'expired dir should be removed');
  });

  it('keeps fresh session', () => {
    const dir = path.join(sweepDir, 'fresh1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'f.txt'), '{}');

    sweepSessions({ dir: sweepDir });
    assert.ok(fs.existsSync(dir), 'fresh dir should remain');
  });

  it('active expired session is NOT removed by TTL (M1: aligns with markSessionActive contract)', () => {
    const dir = path.join(sweepDir, 'active-expired');
    fs.mkdirSync(dir, { recursive: true });
    const expiredTime = now - 25 * 3600_000;
    fs.utimesSync(dir, new Date(expiredTime), new Date(expiredTime));
    markSessionActive('active-expired');

    try {
      sweepSessions({ dir: sweepDir });
      // M1: active sessions are skipped by TTL — aligns with markSessionActive contract
      assert.ok(fs.existsSync(dir), 'active expired dir should NOT be removed by TTL');
    } finally {
      markSessionInactive('active-expired');
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('LRU eviction: skips active in evictable set', () => {
    const lruDir = path.join(sweepDir, 'lru-active');
    fs.mkdirSync(lruDir, { recursive: true });

    // Create 3 sessions with staggered mtime, MAX=2
    // Active session is oldest — should be skipped, next-oldest evicted
    createTestSession(lruDir, 'lru-old', { mtimeMs: now - 3000 });
    createTestSession(lruDir, 'lru-mid', { mtimeMs: now - 2000 });
    createTestSession(lruDir, 'lru-new', { mtimeMs: now - 1000 });
    markSessionActive('lru-old');

    try {
      const saved = process.env.PAGEHAUL_SESSION_MAX;
      try {
        process.env.PAGEHAUL_SESSION_MAX = '2';
        const r = sweepSessions({ dir: lruDir });
        // 3 sessions, MAX=2, oldest is active → evict mid
        assert.equal(r.swept, 1, `expected 1 swept, got ${r.swept}`);
        assert.ok(!fs.existsSync(path.join(lruDir, 'lru-mid')), 'mid should be removed');
        assert.ok(fs.existsSync(path.join(lruDir, 'lru-old')), 'active old should remain');
        assert.ok(fs.existsSync(path.join(lruDir, 'lru-new')), 'new should remain');
      } finally {
        if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
        else delete process.env.PAGEHAUL_SESSION_MAX;
      }
    } finally {
      markSessionInactive('lru-old');
      try {
        fs.rmSync(lruDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('LRU eviction: 12 sessions with MAX=10', () => {
    const lruDir = path.join(sweepDir, 'lru-overflow');
    fs.mkdirSync(lruDir, { recursive: true });

    for (let i = 0; i < 12; i++) {
      createTestSession(lruDir, `sess-${String(i).padStart(2, '0')}`, {
        mtimeMs: now - (12 - i) * 1000, // oldest first: sess-00 oldest
      });
    }

    const saved = process.env.PAGEHAUL_SESSION_MAX;
    try {
      process.env.PAGEHAUL_SESSION_MAX = '10';
      const r = sweepSessions({ dir: lruDir });
      assert.equal(r.swept, 2, `expected 2 swept, got ${r.swept}`);
      // oldest 2 (sess-00, sess-01) should be gone
      assert.ok(!fs.existsSync(path.join(lruDir, 'sess-00')), 'oldest should be removed');
      assert.ok(!fs.existsSync(path.join(lruDir, 'sess-01')), '2nd oldest should be removed');
      assert.ok(fs.existsSync(path.join(lruDir, 'sess-02')), '3rd should remain');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
      else delete process.env.PAGEHAUL_SESSION_MAX;
      try {
        fs.rmSync(lruDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('symlinks are skipped', () => {
    const symDir = path.join(sweepDir, 'symlink-test');
    fs.mkdirSync(symDir, { recursive: true });
    const realTarget = path.join(symDir, 'real-target');
    fs.mkdirSync(realTarget, { recursive: true });
    fs.writeFileSync(path.join(realTarget, 'f.txt'), '{}');
    const link = path.join(symDir, 'fake-session');
    fs.symlinkSync(realTarget, link);

    sweepSessions({ dir: symDir });
    assert.ok(fs.existsSync(link), 'symlink should be untouched');
    assert.ok(fs.existsSync(realTarget), 'real target should be untouched');
  });

  it('TTL=0 disables age sweep (LRU only)', () => {
    const ttlDir = path.join(sweepDir, 'ttl-zero');
    fs.mkdirSync(ttlDir, { recursive: true });

    createTestSession(ttlDir, 'old-sess', { mtimeMs: now - 25 * 3600_000 });
    createTestSession(ttlDir, 'mid-sess', { mtimeMs: now - 2000 });
    createTestSession(ttlDir, 'new-sess', { mtimeMs: now - 1000 });

    const saved = process.env.PAGEHAUL_SESSION_TTL_HOURS;
    const savedMax = process.env.PAGEHAUL_SESSION_MAX;
    try {
      process.env.PAGEHAUL_SESSION_TTL_HOURS = '0';
      process.env.PAGEHAUL_SESSION_MAX = '2';
      const r = sweepSessions({ dir: ttlDir });
      assert.equal(r.swept, 1, `expected 1 swept (LRU only), got ${r.swept}`);
      assert.ok(!fs.existsSync(path.join(ttlDir, 'old-sess')), 'oldest LRU should be removed');
      assert.ok(fs.existsSync(path.join(ttlDir, 'mid-sess')), 'mid should remain');
      assert.ok(fs.existsSync(path.join(ttlDir, 'new-sess')), 'new should remain');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_TTL_HOURS = saved;
      else delete process.env.PAGEHAUL_SESSION_TTL_HOURS;
      if (savedMax !== undefined) process.env.PAGEHAUL_SESSION_MAX = savedMax;
      else delete process.env.PAGEHAUL_SESSION_MAX;
      try {
        fs.rmSync(ttlDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('SESSION_MAX=1', () => {
    const maxDir = path.join(sweepDir, 'max-one');
    fs.mkdirSync(maxDir, { recursive: true });

    createTestSession(maxDir, 'm-old', { mtimeMs: now - 3000 });
    createTestSession(maxDir, 'm-mid', { mtimeMs: now - 2000 });
    createTestSession(maxDir, 'm-new', { mtimeMs: now - 1000 });

    const saved = process.env.PAGEHAUL_SESSION_MAX;
    try {
      process.env.PAGEHAUL_SESSION_MAX = '1';
      const r = sweepSessions({ dir: maxDir });
      assert.equal(r.swept, 2, `expected 2 swept, got ${r.swept}`);
      assert.ok(!fs.existsSync(path.join(maxDir, 'm-old')), 'old should be removed');
      assert.ok(!fs.existsSync(path.join(maxDir, 'm-mid')), 'mid should be removed');
      assert.ok(fs.existsSync(path.join(maxDir, 'm-new')), 'new should remain');
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
      else delete process.env.PAGEHAUL_SESSION_MAX;
      try {
        fs.rmSync(maxDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('dry-run: returns candidates without deleting', () => {
    const dryDir = path.join(sweepDir, 'dry-run');
    fs.mkdirSync(dryDir, { recursive: true });

    createTestSession(dryDir, 'dry-a', { mtimeMs: now - 25 * 3600_000 });
    createTestSession(dryDir, 'dry-b', { mtimeMs: now - 26 * 3600_000 });
    createTestSession(dryDir, 'dry-c', { mtimeMs: now - 27 * 3600_000 });

    const r = sweepSessions({ dir: dryDir, dryRun: true });
    assert.equal(r.swept, 0, 'dry-run should not delete');
    assert.ok(Array.isArray(r.candidates), 'should have candidates array');
    assert.equal(r.candidates.length, 3, 'all 3 expired should be candidates');
    assert.ok(fs.existsSync(path.join(dryDir, 'dry-a')), 'dirs should still exist');
    assert.ok(fs.existsSync(path.join(dryDir, 'dry-b')), 'dirs should still exist');
    assert.ok(fs.existsSync(path.join(dryDir, 'dry-c')), 'dirs should still exist');
  });

  it('combined TTL + LRU', () => {
    const comboDir = path.join(sweepDir, 'combined');
    fs.mkdirSync(comboDir, { recursive: true });

    // 12 sessions: 3 expired (25-27h ago), 9 fresh (staggered recent)
    createTestSession(comboDir, 'c-old-a', { mtimeMs: now - 27 * 3600_000 });
    createTestSession(comboDir, 'c-old-b', { mtimeMs: now - 26 * 3600_000 });
    createTestSession(comboDir, 'c-old-c', { mtimeMs: now - 25.5 * 3600_000 });
    for (let i = 0; i < 9; i++) {
      createTestSession(comboDir, `c-fresh-${i}`, {
        mtimeMs: now - (9 - i) * 1000,
      });
    }

    const saved = process.env.PAGEHAUL_SESSION_MAX;
    try {
      process.env.PAGEHAUL_SESSION_MAX = '10';
      const r = sweepSessions({ dir: comboDir });
      // 12 total, 3 TTL → 9 remaining ≤ MAX=10 → 0 LRU evictions → 3 swept total
      assert.equal(r.swept, 3, `expected 3 swept (3 TTL, 0 LRU), got ${r.swept}`);
      assert.ok(!fs.existsSync(path.join(comboDir, 'c-old-a')), 'expired should be removed');
      assert.ok(!fs.existsSync(path.join(comboDir, 'c-old-b')), 'expired should be removed');
      assert.ok(!fs.existsSync(path.join(comboDir, 'c-old-c')), 'expired should be removed');
      // all 9 fresh sessions survive — post-TTL count ≤ MAX so no LRU eviction
      for (let i = 0; i < 9; i++) {
        assert.ok(
          fs.existsSync(path.join(comboDir, `c-fresh-${i}`)),
          `c-fresh-${i} survives — post-TTL ≤ MAX`,
        );
      }
    } finally {
      if (saved !== undefined) process.env.PAGEHAUL_SESSION_MAX = saved;
      else delete process.env.PAGEHAUL_SESSION_MAX;
      try {
        fs.rmSync(comboDir, { recursive: true, force: true });
      } catch {}
    }
  });
});

// ─── listSessions ───────────────────────────────────────────────────────────
describe('listSessions', () => {
  it('returns empty array for nonexistent dir', () => {
    const result = listSessions({ dir: `/tmp/nonexistent-list-${Date.now()}` });
    assert.deepEqual(result, []);
  });

  it('lists sessions with age and size', () => {
    const listDir = path.join(testDir, 'list-sess');
    fs.mkdirSync(listDir, { recursive: true });
    createTestSession(listDir, 'ls-one', { mtimeMs: Date.now() - 5 * 60_000 }); // 5m ago

    const result = listSessions({ dir: listDir });
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'ls-one');
    assert.ok(result[0].age.includes('m'), `age should contain "m", got: ${result[0].age}`);
    assert.ok(result[0].sizeBytes > 0, `sizeBytes should be > 0, got: ${result[0].sizeBytes}`);
    assert.equal(result[0].active, false);
  });

  it('filters out active sessions by default', () => {
    const listDir = path.join(testDir, 'list-active');
    fs.mkdirSync(listDir, { recursive: true });
    createTestSession(listDir, 'ls-active');
    createTestSession(listDir, 'ls-inactive');
    markSessionActive('ls-active');

    try {
      const result = listSessions({ dir: listDir });
      const names = result.map((s) => s.name);
      assert.ok(!names.includes('ls-active'), 'active session hidden by default');
      assert.ok(names.includes('ls-inactive'), 'inactive session shown');
    } finally {
      markSessionInactive('ls-active');
    }
  });

  it('--all includes active sessions', () => {
    const listDir = path.join(testDir, 'list-all');
    fs.mkdirSync(listDir, { recursive: true });
    createTestSession(listDir, 'ls-a-all');
    createTestSession(listDir, 'ls-b-all');
    markSessionActive('ls-a-all');

    try {
      const result = listSessions({ dir: listDir, all: true });
      const names = result.map((s) => s.name);
      assert.ok(names.includes('ls-a-all'), 'active session shown with --all');
      assert.ok(names.includes('ls-b-all'), 'inactive session also shown');
      const activeEntry = result.find((s) => s.name === 'ls-a-all');
      assert.equal(activeEntry.active, true);
    } finally {
      markSessionInactive('ls-a-all');
    }
  });

  it('skips symlinks', () => {
    const listDir = path.join(testDir, 'list-link');
    fs.mkdirSync(listDir, { recursive: true });
    const realDir = path.join(listDir, 'real-ls');
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, 'f.json'), '{}');
    fs.symlinkSync(realDir, path.join(listDir, 'link-ls'));

    const result = listSessions({ dir: listDir });
    const names = result.map((s) => s.name);
    assert.ok(names.includes('real-ls'));
    assert.ok(!names.includes('link-ls'));
  });

  it('age formatting: 25h ago = "1d"', () => {
    const listDir = path.join(testDir, 'list-age');
    fs.mkdirSync(listDir, { recursive: true });
    createTestSession(listDir, 'age-old', { mtimeMs: Date.now() - 25 * 3600_000 });

    const result = listSessions({ dir: listDir });
    assert.equal(result[0].age, '1d');
  });

  it('opts.dir override works', () => {
    const customDir = path.join(testDir, 'list-custom');
    fs.mkdirSync(customDir, { recursive: true });
    createTestSession(customDir, 'custom-sess');

    const result = listSessions({ dir: customDir });
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'custom-sess');
  });
});
