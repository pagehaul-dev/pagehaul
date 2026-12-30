// SPDX-License-Identifier: MIT
// Behavioral test for watch.mjs watchLoop signal handling.
// watchLoop must clear its poll interval and exit cleanly on SIGINT/SIGTERM/SIGHUP.
// Uses a child process because watchLoop installs process-level signal handlers and
// blocks on a Promise until a signal fires. The target URL fails fast (loopback SSRF
// block or connection refusal) so check() throws and is caught — the loop then idles
// until the signal, which is exactly the path under test.
//
// All waits are bounded: a missed condition hits a deadline that throws a clear error
// instead of hanging the test process.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watchLoop } from '../lib/watch.mjs';

const SRC_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const WATCH_URL = 'http://127.0.0.1:1/'; // refused fast; check() always rejects here

// ─── Child process: run watchLoop until a signal, then assert clean exit ─────────

function spawnWatchChild() {
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import(${JSON.stringify('file://' + SRC_DIR + '/lib/watch.mjs')}).then(async ({ watchLoop }) => {
        await watchLoop(${JSON.stringify(WATCH_URL)}, { interval: 100000 });
        console.log('CLEAN_EXIT');
      });`,
    ],
    { cwd: SRC_DIR, encoding: 'utf8' },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const exit = new Promise((resolve) => {
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
  const killIfRunning = () => {
    if (!child.killed && child.exitCode === null) child.kill('SIGKILL');
  };
  return { child, exit, killIfRunning, output: () => stdout + stderr };
}

// Wait bounded for watchLoop to start (the '[watch] monitoring' log lands on stderr),
// then send the signal and wait bounded for the child to exit.
async function runWatchLoopChild(signal, timeoutMs = 5000) {
  const { child, exit, killIfRunning, output } = spawnWatchChild();
  try {
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => {
        killIfRunning();
        reject(
          new Error(
            `watchLoop did not start within ${timeoutMs}ms; output: ${JSON.stringify(output())}`,
          ),
        );
      }, timeoutMs);
      const poll = () => {
        if (/monitoring/.test(output())) {
          clearTimeout(deadline);
          resolve();
        } else {
          setTimeout(poll, 25);
        }
      };
      poll();
    });
    child.kill(signal);
    return await Promise.race([
      exit,
      new Promise((_, reject) => {
        setTimeout(() => {
          killIfRunning();
          reject(new Error(`child did not exit within ${timeoutMs}ms after ${signal}`));
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    killIfRunning();
    throw err;
  }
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
      const promise = watchLoop(WATCH_URL, { interval: 50 });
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
      const promise = watchLoop(WATCH_URL, { interval: 50 });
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

  it('cleanup is idempotent — SIGINT while check() is pending, then a second emit is a no-op', async () => {
    const baseline = {};
    for (const sig of signals) baseline[sig] = process.listenerCount(sig);

    let stoppedCount = 0;
    const realError = console.error;
    console.error = (msg) => {
      if (String(msg).includes('[watch] stopped')) stoppedCount++;
      realError(msg);
    };
    try {
      const promise = watchLoop(WATCH_URL, { interval: 50 });
      // Emit while check() is mid-flight (synchronously, before the first await resumes):
      // cleanup runs, resolves signalPromise, check() fails fast, watchLoop resolves.
      process.emit('SIGINT');
      await promise;
      // Second emit while already cleaned — must be a no-op, no double-log, no hang.
      process.emit('SIGINT');
      await promise;
    } finally {
      console.error = realError;
    }
    assert.equal(stoppedCount, 1, '[watch] stopped must not log twice on duplicate cleanup');
    for (const sig of signals) {
      assert.equal(
        process.listenerCount(sig),
        baseline[sig],
        `${sig} listener count not restored after idempotent cleanup`,
      );
    }
  });

  it('keeps running when check() rejects (errors swallowed, no unhandled rejection), resolves on signal, re-install works', async () => {
    const baseline = {};
    for (const sig of signals) baseline[sig] = process.listenerCount(sig);

    let stoppedCount = 0;
    let errorLogs = 0;
    let unhandledRejection = null;
    const onUnhandled = (reason) => {
      unhandledRejection = reason;
    };
    process.on('unhandledRejection', onUnhandled);
    const realError = console.error;
    console.error = (msg) => {
      const m = String(msg);
      if (m.includes('[watch] stopped')) stoppedCount++;
      if (m.includes('[watch] error:')) errorLogs++;
      realError(msg);
    };
    try {
      // interval 20 ms → several check() rejections before the signal; each is swallowed
      const promise = watchLoop(WATCH_URL, { interval: 20 });
      setTimeout(() => process.emit('SIGINT'), 150);
      await promise;
      assert.ok(errorLogs > 0, 'check() errors should be logged, not propagated');
      assert.equal(stoppedCount, 1, '[watch] stopped must be logged exactly once');
      assert.equal(
        unhandledRejection,
        null,
        'no unhandled rejection from swallowed check() errors',
      );
    } finally {
      process.off('unhandledRejection', onUnhandled);
      console.error = realError;
    }
    // Re-install works: a second watchLoop after the first completed
    const promise2 = watchLoop(WATCH_URL, { interval: 50 });
    setTimeout(() => process.emit('SIGINT'), 120);
    await promise2;
    for (const sig of signals) {
      assert.equal(
        process.listenerCount(sig),
        baseline[sig],
        `${sig} listener leaked across repeated watchLoop calls`,
      );
    }
  });

  it('pre-registered signal listener survives watchLoop (only the cleanup handler is removed)', async () => {
    const pre = () => {};
    process.on('SIGINT', pre);
    try {
      const promise = watchLoop(WATCH_URL, { interval: 50 });
      setTimeout(() => process.emit('SIGINT'), 120);
      await promise;
      assert.ok(
        process.listeners('SIGINT').includes(pre),
        'pre-registered SIGINT listener must survive watchLoop',
      );
    } finally {
      process.off('SIGINT', pre);
    }
  });
});
