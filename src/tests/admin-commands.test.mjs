// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { handleCompletion } from '../lib/admin-commands.mjs';

describe('handleCompletion', () => {
  it('prints script and install hint for valid shell', async () => {
    const logs = [];
    const errors = [];
    const logSpy = mock.method(console, 'log', (...a) => logs.push(a));
    const errSpy = mock.method(console, 'error', (...a) => errors.push(a));
    try {
      await handleCompletion({ url: undefined }, ['bash']);
      assert.equal(logs.length, 1);
      assert.ok(typeof logs[0][0] === 'string');
      assert.ok(errors.length >= 1);
      assert.ok(errors[0][0].includes('Install'));
    } finally {
      logSpy.mock.restore();
      errSpy.mock.restore();
    }
  });

  it('accepts shell via cli.url', async () => {
    const logs = [];
    const errSpy = mock.method(console, 'error', () => {});
    const logSpy = mock.method(console, 'log', (...a) => logs.push(a));
    try {
      await handleCompletion({ url: 'zsh' }, []);
      assert.equal(logs.length, 1);
    } finally {
      logSpy.mock.restore();
      errSpy.mock.restore();
    }
  });

  it('rejects unsupported shell and exits', async () => {
    const errSpy = mock.method(console, 'error', () => {});
    const exitSpy = mock.method(process, 'exit', () => {});
    try {
      await handleCompletion({ url: undefined }, ['powershell']);
      assert.equal(exitSpy.mock.callCount(), 1);
      assert.equal(exitSpy.mock.calls[0].arguments[0], 1);
    } finally {
      errSpy.mock.restore();
      exitSpy.mock.restore();
    }
  });

  it('exits when no shell argument provided', async () => {
    const errSpy = mock.method(console, 'error', () => {});
    const exitSpy = mock.method(process, 'exit', () => {});
    try {
      await handleCompletion({ url: undefined }, []);
      assert.equal(exitSpy.mock.callCount(), 1);
      assert.equal(exitSpy.mock.calls[0].arguments[0], 1);
    } finally {
      errSpy.mock.restore();
      exitSpy.mock.restore();
    }
  });

  it('supports fish shell', async () => {
    const logs = [];
    const errSpy = mock.method(console, 'error', () => {});
    const logSpy = mock.method(console, 'log', (...a) => logs.push(a));
    try {
      await handleCompletion({ url: undefined }, ['fish']);
      assert.equal(logs.length, 1);
    } finally {
      logSpy.mock.restore();
      errSpy.mock.restore();
    }
  });
});
