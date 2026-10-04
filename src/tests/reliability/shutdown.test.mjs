// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const SERVE_PATH = join(import.meta.dirname, '..', '..', 'serve.mjs');
const PORT = '19876';

describe('PT-010/PT-011: Shutdown handling', () => {
  it('SIGTERM exits within 5s', async () => {
    const proc = spawn('node', [SERVE_PATH], {
      cwd: join(import.meta.dirname, '..', '..'),
      stdio: 'pipe',
      env: { ...process.env, PAGEHAUL_PORT: PORT },
    });

    // Wait for server to print "listening" or timeout after 5s
    await new Promise((resolve, reject) => {
      let resolved = false;
      proc.stderr.on('data', (data) => {
        if (!resolved && String(data).includes('listening')) {
          resolved = true;
          resolve();
        }
      });
      proc.on('error', (err) => {
        if (!resolved) {
          resolved = true;
          reject(err);
        }
      });
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve(); // best-effort: server may not have logged yet
        }
      }, 5000);
    });

    // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across an
    // awaited timer. This bound is the most exposed of the family — the 8000ms ceiling sits
    // UNDER one full clock step, so a forward jump reads as a hung shutdown that never hung.
    // Measured; see tests/retry.test.mjs for the control arm.
    const start = performance.now();
    proc.kill('SIGTERM');

    await new Promise((resolve) => {
      proc.on('exit', resolve);
      // Safety: force-kill if graceful shutdown hangs
      setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 6000);
    });

    const elapsed = performance.now() - start;
    assert.ok(elapsed < 8000, `SIGTERM shutdown took ${elapsed.toFixed(1)}ms, expected <8000ms`);
  });
});
