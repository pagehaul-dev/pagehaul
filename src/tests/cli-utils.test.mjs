// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PagehaulError } from '../lib/errors.mjs';

// Import under test
import {
  log,
  logError,
  logVerbose,
  isQuiet,
  setVerbosity,
  formatCliError,
} from '../lib/cli-utils.mjs';

describe('log', () => {
  it('writes to stderr', () => {
    const spy = mock.method(console, 'error');
    try {
      log('hello');
      assert.equal(spy.mock.callCount(), 1);
      assert.equal(spy.mock.calls[0].arguments[0], 'hello');
    } finally {
      spy.mock.restore();
    }
  });

  it('is suppressed under quiet mode', () => {
    setVerbosity({ quiet: true });
    const spy = mock.method(console, 'error');
    try {
      log('should not appear');
      assert.equal(spy.mock.callCount(), 0);
    } finally {
      spy.mock.restore();
      setVerbosity(); // reset
    }
  });
});

describe('logError', () => {
  it('always writes to stderr', () => {
    setVerbosity({ quiet: true });
    const spy = mock.method(console, 'error');
    try {
      logError('always visible');
      assert.equal(spy.mock.callCount(), 1);
      assert.equal(spy.mock.calls[0].arguments[0], 'always visible');
    } finally {
      spy.mock.restore();
      setVerbosity();
    }
  });
});

describe('logVerbose', () => {
  it('is suppressed without verbose flag', () => {
    setVerbosity();
    const spy = mock.method(console, 'error');
    try {
      logVerbose('detail');
      assert.equal(spy.mock.callCount(), 0);
    } finally {
      spy.mock.restore();
    }
  });

  it('writes when verbose is enabled', () => {
    setVerbosity({ verbose: true });
    const spy = mock.method(console, 'error');
    try {
      logVerbose('detail');
      assert.equal(spy.mock.callCount(), 1);
    } finally {
      spy.mock.restore();
      setVerbosity();
    }
  });

  it('is suppressed under quiet even with verbose', () => {
    setVerbosity({ quiet: true, verbose: true });
    const spy = mock.method(console, 'error');
    try {
      logVerbose('detail');
      assert.equal(spy.mock.callCount(), 0);
    } finally {
      spy.mock.restore();
      setVerbosity();
    }
  });
});

describe('isQuiet', () => {
  it('returns false by default', () => {
    setVerbosity();
    assert.equal(isQuiet(), false);
  });

  it('returns true after setVerbosity quiet', () => {
    setVerbosity({ quiet: true });
    assert.equal(isQuiet(), true);
    setVerbosity();
  });
});

describe('formatCliError', () => {
  it('formats plain Error', () => {
    const err = new Error('something broke');
    assert.equal(formatCliError(err), 'Error: something broke');
  });

  it('formats PagehaulError with code', () => {
    const err = new PagehaulError('INVALID_URL', 'bad url');
    assert.equal(
      formatCliError(err),
      'Error [INVALID_URL]: bad url. Suggestion: Provide a valid http(s) URL',
    );
  });

  it('falls back to "unknown error" for missing message', () => {
    const err = new Error();
    err.message = '';
    assert.equal(formatCliError(err), 'Error: unknown error');
  });

  it('strips control characters from message', () => {
    const err = new Error('hello\x00\x1b[31m\x07world');
    const result = formatCliError(err);
    assert.ok(!result.includes('\x00'));
    assert.ok(!result.includes('\x1b'));
    assert.ok(result.includes('hello'));
    assert.ok(result.includes('world'));
  });
});
