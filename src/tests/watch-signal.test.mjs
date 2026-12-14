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
      async () => {
        const { code, stdout, stderr } = await runWatchLoopChild(signal);
        assert.equal(code, 0, `expected exit 0, got ${code}; stderr: ${stderr}`);
        assert.match(stdout, /CLEAN_EXIT/, `watchLoop did not resolve after ${signal}`);
      },
      {
        skip:
          process.platform === 'win32' &&
          'Windows does not support POSIX signal delivery via child.kill()',
      },
    );
  }
});
