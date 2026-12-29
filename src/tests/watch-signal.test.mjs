// SPDX-License-Identifier: MIT
// Behavioral test for watch.mjs watchLoop signal handling.
// watchLoop must clear its poll interval and exit cleanly on SIGINT/SIGTERM/SIGHUP.
// Uses a child process because watchLoop installs process-level signal handlers and
// blocks on a Promise until a signal fires. The target URL fails fast (loopback SSRF
// block or connection refusal) so check() throws and is caught — the loop then idles
// until the signal, which is exactly the path under test.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watchLoop } from '../lib/watch.mjs';

const SRC_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

function runWatchLoopChild(signal) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import(${JSON.stringify('file://' + SRC_DIR + '/lib/watch.mjs')}).then(async ({ watchLoop }) => {
          await watchLoop('http://127.0.0.1:1/', { interval: 100000 });
          console.log('CLEAN_EXIT');
        });`,
      ],
      { cwd: SRC_DIR, encoding: 'utf8' },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const killer = setTimeout(() => child.kill(signal), 600);
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve({ code, stdout, stderr });
    });
  });
}

describe('watchLoop signal handling', () => {
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    it(
      `exits cleanly on ${signal} (interval cleared, no orphaned timer)`,
      {
        skip: process.platform === 'win32' ? 'POSIX signals unsupported on Windows' : false,
      },
      async () => {
        const { code, stdout, stderr } = await runWatchLoopChild(signal);
        assert.equal(code, 0, `expected exit 0, got ${code}; stderr: ${stderr}`);
        assert.match(stdout, /CLEAN_EXIT/, `watchLoop did not resolve after ${signal}`);
      },
    );
  }
});

// ─── watchLoop cleanup (try/finally + idempotent cleanup) ─────────────────────
describe('watchLoop cleanup', () => {
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];

  it('restores listenerCount baseline for every signal and logs [watch] stopped once (in-process, process.emit)', async () => {
    const baseline = {};
    for (const sig of signals) baseline[sig] = process.listenerCount(sig);

    let stoppedCount = 0;
    const realError = console.error;
    console.error = (msg) => {
      if (String(msg).includes('[watch] stopped')) stoppedCount++;
      realError(msg);
    };
    try {
      const promise = watchLoop('http://127.0.0.1:1/', { interval: 50 });
      setTimeout(() => process.emit('SIGINT'), 120);
      await promise;
    } finally {
      console.error = realError;
    }

    for (const sig of signals) {
      assert.equal(
        process.listenerCount(sig),
        baseline[sig],
        `${sig} listener count not restored to baseline`,
      );
    }
    assert.equal(stoppedCount, 1, '[watch] stopped must be logged exactly once');
  });

  it('runs a second watchLoop cleanly (_watchSignalInstalled reset between calls)', async () => {
    const baseline = {};
    for (const sig of signals) baseline[sig] = process.listenerCount(sig);

    for (const sig of signals) {
      const promise = watchLoop('http://127.0.0.1:1/', { interval: 50 });
      setTimeout(() => process.emit(sig), 120);
      await promise; // would hang if handlers were not reinstalled (flag not reset)
    }

    for (const sig of signals) {
      assert.equal(
        process.listenerCount(sig),
        baseline[sig],
        `${sig} listener leaked across repeated watchLoop calls`,
      );
    }
  });

  it('cleanup is idempotent — running it twice does not double-log or break', async () => {
    let stoppedCount = 0;
    const realError = console.error;
    console.error = (msg) => {
      if (String(msg).includes('[watch] stopped')) stoppedCount++;
      realError(msg);
    };
    try {
      const promise = watchLoop('http://127.0.0.1:1/', { interval: 50 });
      setTimeout(() => process.emit('SIGINT'), 120);
      setTimeout(() => process.emit('SIGINT'), 180); // second emit: cleanup already ran, no-op
      await promise;
    } finally {
      console.error = realError;
    }
    assert.equal(stoppedCount, 1, '[watch] stopped must not log twice on duplicate cleanup');
  });
});
