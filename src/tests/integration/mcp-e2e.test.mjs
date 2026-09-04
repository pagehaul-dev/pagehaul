// SPDX-License-Identifier: MIT
// INT-009 to INT-012: MCP full pipeline tests
// Tests the full MCP flow: initialize → tools/list → tools/call for all 4 tools.
// Network-dependent tests gated behind PAGEHAUL_E2E=1.
// SSRF and protocol tests run without network.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../../lib/mcp.mjs';

const E2E = process.env.PAGEHAUL_E2E === '1';

// ─── Protocol handshake ──────────────────────────────────────────────────────

describe('INT-009: MCP full pipeline — initialize', () => {
  it('returns protocol version and capabilities', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', method: 'initialize', id: 1 });
    const parsed = JSON.parse(res);
    assert.equal(parsed.id, 1);
    assert.equal(parsed.result.protocolVersion, '2026-07-28');
    assert.ok(parsed.result.capabilities.tools, 'should advertise tools capability');
    assert.equal(parsed.result.serverInfo.name, 'pagehaul');
  });
});

// ─── tools/list ──────────────────────────────────────────────────────────────

describe('INT-009: MCP full pipeline — tools/list', () => {
  it('returns all 6 tools with correct names', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', method: 'tools/list', id: 2 });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result, 'should have result');
    assert.ok(Array.isArray(parsed.result.tools), 'should have tools array');
    assert.equal(parsed.result.tools.length, 6, 'should have 6 tools');

    const names = parsed.result.tools.map((t) => t.name);
    assert.deepEqual(names, ['scrape', 'crawl', 'extract', 'map', 'watch', 'bulk_scrape']);
  });

  it('each tool has required inputSchema', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', method: 'tools/list', id: 3 });
    const parsed = JSON.parse(res);
    for (const tool of parsed.result.tools) {
      assert.ok(tool.inputSchema, `${tool.name} missing inputSchema`);
      assert.ok(tool.inputSchema.required?.length > 0, `${tool.name} missing required fields`);
      assert.ok(tool.description, `${tool.name} missing description`);
    }
  });
});

// ─── Full pipeline: tools/call (SSRF + error paths, no network) ─────────────

describe('INT-010: MCP full pipeline — SSRF blocks via MCP', () => {
  const SSRF_URL = 'http://127.0.0.1/secret';

  for (const [toolName, extraArgs] of [
    ['scrape', { format: 'markdown' }],
    ['crawl', {}],
    ['extract', { spec: 'x=div' }],
    ['map', {}],
  ]) {
    it(`SSRF blocked for ${toolName}`, async () => {
      const res = await handleRequest({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: toolName, arguments: { url: SSRF_URL, ...extraArgs } },
        id: 100,
      });
      const parsed = JSON.parse(res);
      assert.ok(parsed.result.isError, `${toolName} should return isError for SSRF URL`);
      assert.ok(
        parsed.result.content[0].text.includes('SSRF_BLOCKED') ||
          parsed.result.content[0].text.includes('blocked by SSRF protection'),
        `${toolName} error should mention SSRF block`,
      );
    });
  }
});

// ─── Full pipeline: tools/call error paths ──────────────────────────────────

describe('INT-011: MCP full pipeline — tool error paths', () => {
  it('unknown tool returns error', async () => {
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'nonexistent', arguments: {} },
      id: 200,
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.error);
    assert.equal(parsed.error.code, -32602);
  });

  it('missing required params returns isError', async () => {
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'scrape', arguments: {} },
      id: 201,
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
  });

  it('unknown method returns method-not-found', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', method: 'foo/bar', id: 202 });
    const parsed = JSON.parse(res);
    assert.ok(parsed.error);
    assert.equal(parsed.error.code, -32601);
  });
});

// ─── Full pipeline: scrape_url via MCP (network, E2E only) ──────────────────

describe(
  'INT-012: MCP full pipeline — scrape returns content',
  { skip: !E2E && 'set PAGEHAUL_E2E=1' },
  () => {
    it('scrape returns markdown content', async () => {
      const res = await handleRequest({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          name: 'scrape',
          arguments: { url: 'http://httpbin.org/html', format: 'markdown' },
        },
        id: 300,
      });
      const parsed = JSON.parse(res);
      assert.ok(parsed.result, 'should have result');
      assert.ok(parsed.result.content, 'should have content');
      assert.ok(parsed.result.content[0]?.text?.length > 50, 'content should be substantial');
    });
  },
);
