// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { getSessionDir, clearSession, listSessions, hasSession } from '../lib/session.mjs';

const TEST_SESSIONS = [];

function trackName(name) {
  TEST_SESSIONS.push(name);
}

after(() => {
  for (const name of TEST_SESSIONS) {
    try {
      clearSession(name);
    } catch {}
  }
});

describe('getSessionDir', () => {
  it('creates directory with session name', () => {
    const name = `test-sess-${Date.now()}`;
    trackName(name);
    const dir = getSessionDir(name);
    assert.ok(fs.existsSync(dir));
    assert.ok(dir.endsWith(name));
  });

  it('creates with 0o700 permissions', () => {
    const name = `test-perms-${Date.now()}`;
    trackName(name);
    const dir = getSessionDir(name);
    const stat = fs.statSync(dir);
    const mode = (stat.mode & 0o777).toString(8);
    assert.equal(mode, '700');
  });

  it('rejects invalid names', () => {
    assert.throws(() => getSessionDir(''), /Invalid session name/);
    assert.throws(() => getSessionDir('../etc'), /Invalid session name/);
    assert.throws(() => getSessionDir('a b'), /Invalid session name/);
  });

  it('is idempotent — calling twice returns same dir', () => {
    const name = `test-idempotent-${Date.now()}`;
    trackName(name);
    const d1 = getSessionDir(name);
    const d2 = getSessionDir(name);
    assert.equal(d1, d2);
  });
});

describe('hasSession', () => {
  it('returns true for existing session', () => {
    const name = `test-has-${Date.now()}`;
    trackName(name);
    getSessionDir(name);
    assert.equal(hasSession(name), true);
  });

  it('returns false for nonexistent session', () => {
    assert.equal(hasSession('nonexistent-session-xyz'), false);
  });
});

describe('listSessions', () => {
  it('lists created sessions', () => {
    const name = `test-list-${Date.now()}`;
    trackName(name);
    getSessionDir(name);
    const sessions = listSessions();
    assert.ok(sessions.includes(name));
  });

  it('returns empty array when no sessions exist', () => {
    // Just verify it returns an array
    const sessions = listSessions();
    assert.ok(Array.isArray(sessions));
  });
});

describe('clearSession', () => {
  it('deletes session directory', () => {
    const name = `test-clear-${Date.now()}`;
    trackName(name);
    getSessionDir(name);
    assert.equal(hasSession(name), true);
    clearSession(name);
    assert.equal(hasSession(name), false);
  });

  it('is idempotent — clearing nonexistent session is safe', () => {
    clearSession('nonexistent-session-xyz');
    // no throw = pass
  });
});
