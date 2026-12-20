// SPDX-License-Identifier: MIT
// ─── MCP protocol pins — INC-11 (Protocol & Reliability) ─────────────────────
// Pins JSON-RPC 2.0 behaviour on the protocol layer:
//   * arguments: [] (array) must be rejected as -32602 — arrays pass `typeof === 'object'`
//   * every notifications/* method returns null (no response) per §4.1
//   * ping is a request: responds rpcResult(id, {}) — never null, never -32601
// These are behaviour pins on the real handleRequest; no mocks needed because the
// assertions fire before any tool handler runs.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../lib/mcp.mjs';

function rpc(id, method, params) {
  return { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
}

describe('MCP protocol pins — INC-11', () => {
  // RED on current code: `arguments: []` passes the object check and reaches the handler.
  it('tools/call with arguments: [] returns -32602 (not forwarded to handler)', async () => {
    const res = await handleRequest(rpc(1, 'tools/call', { name: 'scrape', arguments: [] }));
    const parsed = JSON.parse(res);
    assert.equal(parsed.error.code, -32602);
    assert.equal(parsed.error.message, 'Invalid arguments for scrape');
  });

  // already works — regression pin
  it('tools/call with missing arguments returns -32602', async () => {
    const res = await handleRequest(rpc(1, 'tools/call', { name: 'scrape' }));
    const parsed = JSON.parse(res);
    assert.equal(parsed.error.code, -32602);
  });

  // already works — regression pin
  it('tools/call with primitive arguments returns -32602', async () => {
    const res = await handleRequest(
      rpc(1, 'tools/call', { name: 'scrape', arguments: 'not-an-object' }),
    );
    const parsed = JSON.parse(res);
    assert.equal(parsed.error.code, -32602);
  });

  // already works — regression pin
  it('notifications/initialized returns null (no response per §4.1)', async () => {
    const res = await handleRequest(rpc(undefined, 'notifications/initialized'));
    assert.equal(res, null);
  });

  // RED on current code: only notifications/initialized → null; other notifications
  // fall through to -32601 Method not found, violating §4.1 (notifications get no response).
  it('notifications/cancelled returns null (no response per §4.1)', async () => {
    const res = await handleRequest(rpc(undefined, 'notifications/cancelled'));
    assert.equal(res, null);
  });

  it('notifications/custom-progress returns null (no response per §4.1)', async () => {
    const res = await handleRequest(rpc(undefined, 'notifications/custom-progress'));
    assert.equal(res, null);
  });

  // RED on current code: ping has no handler → -32601 Method not found.
  // ping is a REQUEST: must answer rpcResult(id, {}) — never null, never an error.
  it('ping returns rpcResult(id, {}) — not null, not -32601', async () => {
    const res = await handleRequest(rpc(42, 'ping'));
    const parsed = JSON.parse(res);
    assert.equal(parsed.id, 42);
    assert.equal(parsed.error, undefined);
    assert.ok(parsed.result);
    assert.equal(parsed.result.resultType, 'complete');
  });

  // ping as a notification (no id) → null
  it('ping notification (no id) returns null', async () => {
    const res = await handleRequest(rpc(undefined, 'ping'));
    assert.equal(res, null);
  });
});
