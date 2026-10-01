// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const SERVE = fileURLToPath(new URL('../serve.mjs', import.meta.url));

// why a child process and not an in-process import: the regression is how the
// PROCESS dies. An in-process `startServer` rejection is catchable by the test
// harness itself and would mask the exit code and the stderr line an operator
// actually sees. This drives `node src/serve.mjs --port=N` — the real first-run
// path — and asserts on the real exit status.

/** Run the server entry point to completion, capturing everything. */
function runServe(port, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVE, `--port=${port}`, '--host=127.0.0.1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`serve did not exit within ${timeout}ms — output:\n${out}\n${err}`));
    }, timeout);
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

describe('serve listen failures are actionable, not uncaught', () => {
  let blocker;
  let port;

  before(async () => {
    // Occupy an ephemeral port for real — SO_REUSEADDR is not set on listen in
    // Node, so a second bind to the same port raises a genuine EADDRINUSE.
    blocker = createServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    port = blocker.address().port;
  });

  after(async () => {
    await new Promise((resolve) => blocker.close(resolve));
  });

  it('exits 1 with a PAGEHAUL_PORT hint when the port is taken', async () => {
    const { code, err } = await runServe(port);
    assert.equal(code, 1, `expected exit 1, got ${code}\n${err}`);
    // the actionable part: the operator must learn which knob to turn
    assert.match(err, /PAGEHAUL_PORT/, `no PAGEHAUL_PORT hint in:\n${err}`);
    assert.match(err, /PORT_UNAVAILABLE/, `no error code in:\n${err}`);
    assert.match(err, new RegExp(String(port)), `output does not name the port:\n${err}`);
    // and NOT an uncaught exception — that was the whole defect
    assert.doesNotMatch(err, /uncaughtException|Unhandled 'error' event/, `crashed:\n${err}`);
    assert.doesNotMatch(err, /at Object\.<anonymous>/, `dumped a stack trace:\n${err}`);
  });

  // why this arm exists: a handler that rejects on EVERY call satisfies the test
  // above while the server never starts at all. Only a free port proves the
  // success path is untouched.
  it('CONTROL: a free port still reaches the listening callback', async () => {
    const free = createServer();
    await new Promise((resolve) => free.listen(0, '127.0.0.1', resolve));
    const freePort = free.address().port;
    await new Promise((resolve) => free.close(resolve));

    const child = spawn(process.execPath, [SERVE, `--port=${freePort}`, '--host=127.0.0.1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => {
      err += d;
    });
    try {
      const line = await Promise.race([
        new Promise((resolve) => child.stderr.on('data', (d) => resolve(String(d)))),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`no listening line:\n${err}`)), 15_000),
        ),
      ]);
      assert.match(line, /listening on http:\/\/127\.0\.0\.1:/, `unexpected first line: ${line}`);
      assert.doesNotMatch(line, /PORT_UNAVAILABLE/, 'a free port must not raise PORT_UNAVAILABLE');
    } finally {
      child.kill('SIGKILL');
    }
  });
});
