// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../lib/logger.mjs';

describe('createLogger', () => {
  let origJsonLog;

  before(() => {
    origJsonLog = process.env.JSON_LOG;
  });

  after(() => {
    // why: prevent env leak into other tests — council finding from performance reviewer
    if (origJsonLog === undefined) delete process.env.JSON_LOG;
    else process.env.JSON_LOG = origJsonLog;
  });

  it('outputs text format by default', () => {
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log('hello world');
      assert.equal(logs.length, 1);
      assert.equal(logs[0][0], '[test] hello world');
    } finally {
      console.log = orig;
    }
  });

  it('outputs JSON format when JSON_LOG=true', () => {
    process.env.JSON_LOG = 'true';
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log('hello world');
      assert.equal(logs.length, 1);
      const parsed = JSON.parse(logs[0][0]);
      assert.equal(parsed.level, 'info');
      assert.equal(parsed.msg, 'hello world');
      assert.equal(parsed.module, 'test');
      assert.ok(parsed.ts); // ISO timestamp present
    } finally {
      console.log = orig;
      delete process.env.JSON_LOG;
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

  it('warn outputs JSON with level:warn when JSON_LOG=true', () => {
    process.env.JSON_LOG = 'true';
    const warns = [];
    const orig = console.warn;
    console.warn = (...args) => warns.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log.warn('warning');
      assert.equal(warns.length, 1);
      const parsed = JSON.parse(warns[0][0]);
      assert.equal(parsed.level, 'warn');
      assert.equal(parsed.msg, 'warning');
    } finally {
      console.warn = orig;
      delete process.env.JSON_LOG;
    }
  });

  it('includes extra fields in JSON output', () => {
    process.env.JSON_LOG = 'true';
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args);
    try {
      const log = createLogger({ module: 'test' });
      log('hello', { requestId: 42 });
      assert.equal(logs.length, 1);
      const parsed = JSON.parse(logs[0][0]);
      assert.equal(parsed.requestId, 42);
      assert.equal(parsed.msg, 'hello');
    } finally {
      console.log = orig;
      delete process.env.JSON_LOG;
    }
  });
});
