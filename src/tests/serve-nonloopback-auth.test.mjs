// SPDX-License-Identifier: MIT
// SEC-042 — the non-loopback bind warning, and the fail-closed 401 it describes.
//
// why: binding to a non-loopback address with no PAGEHAUL_API_KEY starts a server
// whose every functional route 401s. That is the designed behaviour (the request
// layer fails closed), but before this warning existed an operator had no way to
// tell "correctly locked down" from "broken install" — the server announced itself
// as listening on http://0.0.0.0:PORT and then rejected everything. The startup
// stderr line is the only place that distinction is visible.
//
// why a child process and not an in-process startServer: `_authRequired` is
// process-global module state in serve-helpers.mjs. Arm (b) below sets it true; an
// in-process test would leave that flag set for every later test in this file — and
// for the rest of the suite if the runner shares a process. A fresh child also
// reproduces the real first-run path (`node src/serve.mjs --host=… --port=…`).
//
// why the arms are in this order and both present: a warning that fires on EVERY
// bind, including 127.0.0.1, satisfies the positive assertion while telling the
// operator nothing. Arm (a) is the falsifier. Arm (b) is the falsifier for the
// other direction — a warning is not a fix, and the 401 must still be real.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const SERVE = fileURLToPath(new URL('../serve.mjs', import.meta.url));

const WARNING_RE = /WARNING: Binding to .* with no PAGEHAUL_API_KEY/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Reserve and release an ephemeral port so the child can take it. */
async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

/**
 * Launch `serve.mjs` on an ephemeral port and wait until it reports listening.
 * @param {Object} opts
 * @param {string} opts.host - bind address to pass to --host
 * @param {string} [opts.apiKey] - PAGEHAUL_API_KEY; omit to run with it unset
 * @returns {Promise<{port: number, stderr: () => string, stop: () => void}>}
 */
async function startServe({ host, apiKey }) {
  const port = await freePort();
  // never print this object — it inherits the parent environment. Only the key's
  // presence is relevant here, and it is deleted rather than read.
  const env = { ...process.env };
  delete env.PAGEHAUL_API_KEY;
  if (apiKey !== undefined) env.PAGEHAUL_API_KEY = apiKey;

  const child = spawn(process.execPath, [SERVE, `--port=${port}`, `--host=${host}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  let err = '';
  child.stderr.on('data', (d) => {
    err += d;
  });
  child.stdout.resume(); // drained so a full pipe can never stall the child
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
  });

  // Poll rather than key on one 'data' chunk: a chunk boundary can split the
  // listening line, and the warning must already be in `err` by the time we look.
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (/listening on http:/.test(err)) break;
    await sleep(25);
  }
  assert.match(err, /listening on http:/, `server never reported listening:\n${err}`);
  await sleep(250); // let any pending stderr write land before asserting on absence

  return { port, stderr: () => err, stdout: () => out, stop: () => child.kill('SIGKILL') };
}

describe('SEC-042 — non-loopback bind with no API key', () => {
  it('warns on stderr that every endpoint except / and /health will 401', async () => {
    const s = await startServe({ host: '0.0.0.0' });
    try {
      assert.match(
        s.stderr(),
        WARNING_RE,
        `no non-loopback API-key warning on stderr:\n${s.stderr()}`,
      );
      // the actionable half: an operator must learn which knob turns, and the
      // safe alternative if they only wanted loopback access.
      assert.match(s.stderr(), /Set PAGEHAUL_API_KEY, or bind 127\.0\.0\.1/);
      assert.match(s.stderr(), /except \/ and \/health will return 401/);
      // never stdout — MCP JSON-RPC shares it. The pin is on ABSENCE, so a
      // regression that wrote the warning to the wrong stream fails here.
      assert.doesNotMatch(s.stdout(), WARNING_RE, `warning leaked to stdout:\n${s.stdout()}`);
    } finally {
      s.stop();
    }
  });

  it('CONTROL: 127.0.0.1 with no key binds silently and /health stays 200', async () => {
    const s = await startServe({ host: '127.0.0.1' });
    try {
      assert.doesNotMatch(s.stderr(), WARNING_RE, `loopback bind must not warn:\n${s.stderr()}`);
      const res = await fetch(`http://127.0.0.1:${s.port}/health`);
      assert.equal(res.status, 200, 'loopback + no key must serve unauthenticated');
      await res.arrayBuffer();
    } finally {
      s.stop();
    }
  });

  it('CONTROL: the described 401 is real — /scrape on a non-loopback bind', async () => {
    const s = await startServe({ host: '0.0.0.0' });
    try {
      // .invalid never resolves, so a regressed auth guard costs no network.
      const res = await fetch(`http://127.0.0.1:${s.port}/scrape?url=http://nope.invalid/`);
      assert.equal(res.status, 401, `expected 401, got ${res.status}\n${s.stderr()}`);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.match(body.error, /Authorization/);
      // / and /health are documented as exempt from the guard — prove it, so the
      // warning's wording cannot drift away from the actual behaviour.
      const health = await fetch(`http://127.0.0.1:${s.port}/health`);
      assert.equal(health.status, 200);
      await health.arrayBuffer();
    } finally {
      s.stop();
    }
  });
});
