// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, TOOLS, _truncateJsonFields, _frameContent } from '../../lib/mcp.mjs';

function rpc(method, params, id = 1) {
  return handleRequest({ method, params, id });
}

describe('MCP Protocol Compat', () => {
  // --- Protocol handshake ---

  it('initialize returns protocolVersion 2026-07-28', async () => {
    const raw = await rpc('initialize');
    const res = JSON.parse(raw).result;
    assert.equal(res.protocolVersion, '2026-07-28');
  });

  it('initialize returns server name "pagehaul"', async () => {
    const raw = await rpc('initialize');
    const res = JSON.parse(raw).result;
    assert.equal(res.serverInfo.name, 'pagehaul');
  });

  it('initialize returns capabilities with tools', async () => {
    const raw = await rpc('initialize');
    const res = JSON.parse(raw).result;
    assert.deepEqual(res.capabilities, { tools: {} });
  });

  // --- Tool discovery ---

  it('exactly 6 tools registered', () => {
    assert.equal(TOOLS.length, 6);
  });

  it('tool names are scrape, crawl, extract, map, watch, bulk_scrape', () => {
    const names = TOOLS.map((t) => t.name);
    assert.deepEqual(names, ['scrape', 'crawl', 'extract', 'map', 'watch', 'bulk_scrape']);
  });

  it('all tools have readOnlyHint + openWorldHint', () => {
    for (const tool of TOOLS) {
      assert.equal(tool.annotations.readOnlyHint, true, `${tool.name} missing readOnlyHint`);
      assert.equal(tool.annotations.openWorldHint, true, `${tool.name} missing openWorldHint`);
    }
  });

  it('scrape requires url param', () => {
    const scrape = TOOLS.find((t) => t.name === 'scrape');
    assert.deepEqual(scrape.inputSchema.required, ['url']);
  });

  it('crawl requires url param', () => {
    const crawl = TOOLS.find((t) => t.name === 'crawl');
    assert.deepEqual(crawl.inputSchema.required, ['url']);
  });

  it('extract requires url param (spec or preset validated at runtime)', () => {
    const extract = TOOLS.find((t) => t.name === 'extract');
    assert.deepEqual(extract.inputSchema.required, ['url']);
    assert.ok(extract.inputSchema.properties.spec);
    assert.ok(extract.inputSchema.properties.preset);
  });

  it('map requires url param', () => {
    const map = TOOLS.find((t) => t.name === 'map');
    assert.deepEqual(map.inputSchema.required, ['url']);
  });

  // --- Error handling ---

  it('unknown tool returns -32602', async () => {
    const raw = await rpc('tools/call', { name: 'nonexistent', arguments: {} });
    const res = JSON.parse(raw);
    assert.equal(res.error.code, -32602);
  });

  it('unknown method returns -32601', async () => {
    const raw = await rpc('someOtherMethod', {}, 2);
    const res = JSON.parse(raw);
    assert.equal(res.error.code, -32601);
  });

  it('missing arguments returns -32602', async () => {
    const raw = await rpc('tools/call', { name: 'scrape' });
    const res = JSON.parse(raw);
    assert.equal(res.error.code, -32602);
  });

  // --- Response envelope ---

  it('tools/list returns valid JSON-RPC 2.0 envelope', async () => {
    const raw = await rpc('tools/list');
    const res = JSON.parse(raw);
    assert.equal(res.jsonrpc, '2.0');
    assert.equal(res.id, 1);
    assert.ok(Array.isArray(res.result.tools));
    assert.equal(res.result.tools.length, 6);
  });

  // --- Notifications ---

  it('notifications/initialized returns null', async () => {
    const result = await handleRequest({ method: 'notifications/initialized' });
    assert.equal(result, null);
  });

  // --- Content framing ---

  it('content framing includes BEGIN/END delimiters', () => {
    const framed = _frameContent('hello world');
    assert.ok(framed.startsWith('[BEGIN-'), 'must start with randomized BEGIN');
    assert.ok(framed.includes('UNTRUSTED EXTERNAL DATA'));
    assert.ok(framed.includes('END-'));
    assert.ok(framed.endsWith('--'));
  });

  // --- Field truncation ---

  it('title truncated to 500 chars + marker', () => {
    const longTitle = 'x'.repeat(600);
    const json = JSON.stringify({ title: longTitle, description: 'ok' });
    const result = JSON.parse(_truncateJsonFields(json));
    // Title content (500) + truncation marker '…[TRUNCATED]' (12) = 512
    assert.equal(result.title.length, 512);
    assert.ok(result.title.endsWith('…[TRUNCATED]'));
  });

  it('description truncated to 1000 chars + marker', () => {
    const longDesc = 'y'.repeat(1200);
    const json = JSON.stringify({ title: 'ok', description: longDesc });
    const result = JSON.parse(_truncateJsonFields(json));
    // Description content (1000) + truncation marker '…[TRUNCATED]' (12) = 1012
    assert.equal(result.description.length, 1012);
    assert.ok(result.description.endsWith('…[TRUNCATED]'));
  });
});
