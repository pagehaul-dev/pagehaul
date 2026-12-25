// SPDX-License-Identifier: MIT
/**
 * pagehaul MCP stdio transport.
 *
 * Newline-delimited JSON-RPC over stdin/stdout — readline processes lines
 * sequentially, which eliminates the interleaved-handleRequest race. Exports
 * startStdioTransport(); the mcp.mjs barrel runs it only under the _selfPath
 * guard, so importing mcp.mjs from tests never starts the loop and never hangs
 * the event loop.
 */

import { handleRequest, rpcError } from './mcp-protocol.mjs';
import { redactUrlsInText } from './ssrf.mjs';
import { createInterface } from 'node:readline';

export function startStdioTransport() {
  // why: graceful shutdown — close browser pool before exit to prevent orphaned Chromium processes
  // why: defined first because readline and signal handlers reference it
  let _shuttingDown = false;
  const gracefulShutdown = async () => {
    if (_shuttingDown) return;
    _shuttingDown = true;
    try {
      // Drain both browser pools — settled, so one failure does not skip the other.
      // closeWarmPool() prevents orphaned Chromium processes keeping the stdio
      // transport alive after the client disconnects.
      const { closeBrowserPool } = await import('./browser-pool.mjs');
      const { closeWarmPool } = await import('./browser.mjs');
      await Promise.allSettled([closeBrowserPool(), closeWarmPool()]);
    } catch {
      /* ponytail: pool may not be initialized */
    }
    process.exit(0);
  };
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);

  // why: readline processes lines sequentially — eliminates the _buffer race condition
  // where concurrent data events could interleave handleRequest() calls
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('error', gracefulShutdown);

  (async () => {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.length > 1_000_000) {
        console.error('[mcp] line too large, discarding');
        continue;
      }

      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        // SEC: JSON-RPC 2.0 requires -32700 (Parse error) with id: null
        process.stdout.write(rpcError(null, -32700, 'Parse error') + '\n');
        continue;
      }

      // SEC-AUDIT (FUZZ-3/MCP-1): reject non-object messages — null, arrays, primitives
      // kill the server via unhandled TypeError in handleRequest's blind destructure
      if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
        process.stdout.write(rpcError(null, -32600, 'Invalid Request') + '\n');
        continue;
      }

      // SEC-AUDIT (FUZZ-3/MCP-1): wrap handler dispatch in try/catch —
      // any bug in a handler must never take the readline loop down
      try {
        const response = await handleRequest(msg);
        if (response !== null) {
          process.stdout.write(response + '\n');
        }
      } catch (err) {
        console.error('[mcp] request handler error:', redactUrlsInText(err?.message || err));
        process.stdout.write(rpcError(msg?.id ?? null, -32603, 'Internal error') + '\n');
      }
    }
    // readline closes when stdin ends — trigger graceful shutdown
    gracefulShutdown();
  })();

  // SEC-AUDIT: prevent EPIPE crash when MCP client disconnects (e.g. killed process)
  // Without this, stdout.write() throws uncaught EPIPE on the next tool response
  process.stdout.on('error', (err) => {
    if (err.code !== 'EPIPE') console.error('[mcp] stdout error:', redactUrlsInText(err.message));
  });

  process.on('unhandledRejection', (err) => {
    console.error('[mcp] unhandled rejection:', redactUrlsInText(err));
  });
  process.on('uncaughtException', (err) => {
    console.error('[mcp] uncaught exception:', redactUrlsInText(err));
    process.exit(1);
  });
}
