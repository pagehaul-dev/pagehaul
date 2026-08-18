// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, sanitizeForLog } from '../lib/logger.mjs';

describe('createLogger', () => {
  it('outputs text format by default', () => {
    const logs = [];
    const orig = console.error;
    console.error = (...args) => logs.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log('hello world');
      assert.equal(logs.length, 1);
      assert.equal(logs[0][0], '[test] hello world');
    } finally {
      console.error = orig;
    }
  });

  it('warn outputs WARN prefix in text mode', () => {
    const warns = [];
    const orig = console.warn;
    console.warn = (...args) => warns.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log.warn('warning message');
      assert.equal(warns.length, 1);
      assert.equal(warns[0][0], '[test] WARN: warning message');
    } finally {
      console.warn = orig;
    }
  });

  it('error outputs ERROR prefix in text mode', () => {
    const errors = [];
    const orig = console.error;
    console.error = (...args) => errors.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log.error('error message');
      assert.equal(errors.length, 1);
      assert.equal(errors[0][0], '[test] ERROR: error message');
    } finally {
      console.error = orig;
    }
  });
});

describe('sanitizeForLog', () => {
  it('C5-002: strips newlines', () => {
    const input = 'line1\n[FAKE] forged log entry';
    const result = sanitizeForLog(input);
    assert.ok(!result.includes('\n'), 'Newlines should be stripped');
    assert.ok(result.includes('line1'), 'Content preserved');
  });

  it('C5-003: strips control characters', () => {
    const input = 'Error: HTTP 404: Not\x00\x1b[31mFound';
    const result = sanitizeForLog(input);
    assert.ok(!result.includes('\x00'), 'NULL byte should be stripped');
    assert.ok(!result.includes('\x1b'), 'ANSI ESC should be stripped');
    assert.ok(result.includes('Not'), 'Visible content preserved');
  });
});
