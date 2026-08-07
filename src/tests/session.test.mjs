// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  getSessionDir,
  clearSession,
  _validateSessionName,
  SESSION_NAME_RE,
  SESSIONS_DIR,
  _getTtlMs,
  _getMaxSessions,
  _getSweepDisabled,
  _isRoot,
  SESSION_SWEEP_ALLOW_ROOT,
  SESSION_SWEEP_INTERVAL_MS,
  _activeSessions,
  markSessionActive,
  markSessionInactive,
  isSessionActive,
  _listRemainingSessions,
  _dirSize,
  _ensureParentDirs,
} from '../lib/session.mjs';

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
      } catch {}
    }
  });

  it('creates with 0o700 permissions', () => {
    const name = `test-perms-${Date.now()}`;
    try {
      const dir = getSessionDir(name);
      const stat = fs.statSync(dir);
      const mode = (stat.mode & 0o777).toString(8);
      assert.equal(mode, '700');
    } finally {
      try {
        clearSession(name);
      } catch {}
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
      } catch {}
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
    assert.equal(_dirSize('/tmp/nonexistent-dir-xyz-' + Date.now()), 0);
  });
});

// ─── _listRemainingSessions ─────────────────────────────────────────────────
describe('_listRemainingSessions', () => {
  it('returns empty array for nonexistent dir', () => {
    const result = _listRemainingSessions('/tmp/nonexistent-sessions-' + Date.now());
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
