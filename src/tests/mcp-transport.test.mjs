// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MCP_PATH = resolve(__dirname, '../lib/mcp.mjs');

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Start a fresh MCP server process.
 * Returns helpers: send(obj), read(timeout), close()
 */
function startServer() {
  const child = spawn('node', [MCP_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: resolve(__dirname, '..'),
    env: { ...process.env },
  });
  child.unref();

  const responses = [];
  // Event-driven, not polled. The old loop `while (responses.length === 0) await
  // sleep(20)` charged the FULL Node boot (~119ms measured, far more under
  // parallel-suite load) against the read timeout, because read() is entered
  // immediately after spawn — before the child can possibly answer. It then
  // quantized to 20ms steps and could exit the loop one tick past the deadline.
  //
  // Measured flake 2026-10-03: ~1 run in 6, a DIFFERENT test each time (A3, C3,
  // A7). Instrumented capture proved the cause — `Error: Timeout waiting for
  // response` firing at **66ms**, not 3000ms, with `buffered=""`,
  // `childExit=null`, `stderr=[]`. The child was alive and silent; the deadline
  // was simply already spent on startup it could not control.
  let waiter = null;
  const signalResponse = () => {
    if (waiter && responses.length > 0) {
      const { resolve } = waiter;
      waiter = null;
      resolve();
    }
  };

  // why: buffer stdout lines as they arrive — readline on child.stdout works
  // but a simple line accumulator is more test-friendly
  child.stdout.setEncoding('utf8');
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop(); // keep incomplete line in buffer
    for (const line of lines) {
      if (line.trim()) responses.push(line.trim());
    }
    signalResponse();
  });

  return {
    send(obj) {
      child.stdin.write(JSON.stringify(obj) + '\n');
    },
    async read(timeout = 3000) {
      if (responses.length > 0) return responses.shift();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiter = null;
          reject(
            new Error(
              `Timeout waiting for response after ${timeout}ms ` +
                `(exit=${child.exitCode} signal=${child.signalCode})`,
            ),
          );
        }, timeout);
        waiter = {
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        };
        signalResponse(); // catch a response that landed before we armed
      });
      return responses.shift();
    },
    close() {
      child.stdin.end();
    },
    kill(sig = 'SIGTERM') {
      child.kill(sig);
    },
    child,
  };
}

// ─── Group A: Critical path ──────────────────────────────────────────────────

describe('MCP transport — critical path', () => {
  it('A1: full MCP handshake', async () => {
    const s = startServer();
    try {
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const res = JSON.parse(await s.read());
      assert.equal(res.jsonrpc, '2.0');
      assert.equal(res.id, 1);
      assert.ok(res.result.capabilities.tools);
      assert.equal(res.result.serverInfo.name, 'pagehaul');

      s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      // notification produces no response — wait briefly to confirm
      await new Promise((r) => setTimeout(r, 50));

      s.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const list = JSON.parse(await s.read());
      assert.equal(list.result.tools.length, 6);
    } finally {
      s.close();
    }
  });

  it('A2: unknown method returns error', async () => {
    const s = startServer();
    try {
      s.send({ jsonrpc: '2.0', id: 1, method: 'foo/bar' });
      const res = JSON.parse(await s.read());
      assert.ok(res.error);
      assert.equal(res.error.code, -32601);
    } finally {
      s.close();
    }
  });

  it('A3: empty lines are skipped', async () => {
    const s = startServer();
    try {
      s.child.stdin.write('\n\n\n');
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const res = JSON.parse(await s.read());
      assert.equal(res.id, 1);
      assert.ok(res.result.serverInfo);
    } finally {
      s.close();
    }
  });

  it('A4: malformed JSON returns -32700 parse error', async () => {
    const s = startServer();
    try {
      s.child.stdin.write('not json at all\n');
      // ponytail: malformed JSON now returns -32700 per JSON-RPC 2.0 spec
      const parseErr = JSON.parse(await s.read());
      assert.equal(parseErr.error.code, -32700);
      assert.equal(parseErr.id, null);
      // subsequent valid request still works
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const res = JSON.parse(await s.read());
      assert.equal(res.id, 1);
    } finally {
      s.close();
    }
  });

  it('A5: oversized line (>1MB) is skipped', async () => {
    const s = startServer();
    try {
      s.child.stdin.write('x'.repeat(2_000_000) + '\n');
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const res = JSON.parse(await s.read());
      assert.equal(res.id, 1);
    } finally {
      s.close();
    }
  });

  it('A6: stdin EOF triggers graceful shutdown', async () => {
    const s = startServer();
    const exitCode = await new Promise((resolve) => {
      s.child.on('close', (code) => resolve(code));
      s.close();
    });
    assert.equal(exitCode, 0);
  });

  it('A7: multiple sequential requests in order', async () => {
    const s = startServer();
    try {
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      s.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      s.send({ jsonrpc: '2.0', id: 3, method: 'foo/bar' });

      const r1 = JSON.parse(await s.read());
      const r2 = JSON.parse(await s.read());
      const r3 = JSON.parse(await s.read());

      assert.equal(r1.id, 1);
      assert.ok(r1.result.serverInfo);
      assert.equal(r2.id, 2);
      assert.ok(r2.result.tools);
      assert.equal(r3.id, 3);
      assert.ok(r3.error);
    } finally {
      s.close();
    }
  });
});

// ─── Group B: Error handling ─────────────────────────────────────────────────

describe('MCP transport — error handling', () => {
  it('B1: unknown tool returns error', async () => {
    const s = startServer();
    try {
      s.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'nope', arguments: {} },
      });
      const res = JSON.parse(await s.read());
      assert.ok(res.error);
      assert.equal(res.error.code, -32602);
    } finally {
      s.close();
    }
  });

  it('B2: missing arguments returns error', async () => {
    const s = startServer();
    try {
      s.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'scrape' },
      });
      const res = JSON.parse(await s.read());
      assert.ok(res.error);
      assert.equal(res.error.code, -32602);
    } finally {
      s.close();
    }
  });

  it('B3: SSRF-blocked URL returns isError', async () => {
    const s = startServer();
    try {
      s.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'scrape',
          arguments: { url: 'http://127.0.0.1/admin' },
        },
      });
      const res = JSON.parse(await s.read());
      assert.ok(res.result.isError);
      assert.ok(res.result.content[0].text.includes('SSRF_BLOCKED'));
    } finally {
      s.close();
    }
  });

  it('B5: null message returns -32600 and process survives', async () => {
    // SEC-AUDIT (FUZZ-3/MCP-1): JSON.parse("null") → null. The blind
    // destructure in handleRequest would TypeError on it — a crafted '\nnull\n'
    // was a working DoS. The loop guard must answer -32600 and keep serving.
    const s = startServer();
    try {
      s.child.stdin.write('null\n');
      const res = JSON.parse(await s.read());
      assert.equal(res.error.code, -32600);
      assert.equal(res.id, null);
      // process survives — a follow-up request still gets a response
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const next = JSON.parse(await s.read());
      assert.equal(next.id, 1);
      assert.ok(next.result.serverInfo);
    } finally {
      s.close();
    }
  });

  it('B6: string message returns -32600 (non-object)', async () => {
    const s = startServer();
    try {
      s.child.stdin.write('"hello"\n');
      const res = JSON.parse(await s.read());
      assert.equal(res.error.code, -32600);
      assert.equal(res.id, null);
    } finally {
      s.close();
    }
  });

  it('B4: notification produces no stdout output', async () => {
    const s = startServer();
    try {
      // Send notification then a request — only the request should produce output
      s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const res = JSON.parse(await s.read());
      assert.equal(res.id, 1);
      // If notification produced output, we'd get 2 responses and read() would
      // return the first (notification response). Since we only get the init
      // response, notification was correctly suppressed.
    } finally {
      s.close();
    }
  });
});

// ─── Group C: Edge cases ─────────────────────────────────────────────────────

describe('MCP transport — edge cases', () => {
  it('C2: request with extra fields is handled', async () => {
    const s = startServer();
    try {
      s.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        garbage: true,
        extra: { nested: 'data' },
      });
      const res = JSON.parse(await s.read());
      assert.equal(res.id, 1);
      assert.ok(res.result.serverInfo);
    } finally {
      s.close();
    }
  });

  it('C3: 10 rapid-fire requests all get responses', async () => {
    const s = startServer();
    try {
      for (let i = 0; i < 10; i++) {
        s.send({ jsonrpc: '2.0', id: i, method: 'initialize', params: {} });
      }
      const ids = [];
      for (let i = 0; i < 10; i++) {
        const res = JSON.parse(await s.read(5000));
        ids.push(res.id);
      }
      // All 10 responses received
      assert.equal(ids.length, 10);
      // All IDs present (may be out of order due to async processing)
      for (let i = 0; i < 10; i++) {
        assert.ok(ids.includes(i), `missing response for id ${i}`);
      }
    } finally {
      s.close();
    }
  });

  it('C6: response has jsonrpc 2.0 field', async () => {
    const s = startServer();
    try {
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      const raw = await s.read();
      const res = JSON.parse(raw);
      assert.equal(res.jsonrpc, '2.0');
    } finally {
      s.close();
    }
  });

  it('C7: response lines are newline-terminated', async () => {
    const s = startServer();
    try {
      s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      // Read raw bytes to verify newline termination
      const raw = await new Promise((resolve) => {
        let buf = '';
        const onData = (chunk) => {
          buf += chunk;
          if (buf.includes('\n')) {
            s.child.stdout.removeListener('data', onData);
            resolve(buf);
          }
        };
        s.child.stdout.on('data', onData);
      });
      assert.ok(raw.endsWith('\n'), 'response must end with newline');
    } finally {
      s.close();
    }
  });
});
