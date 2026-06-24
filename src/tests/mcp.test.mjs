import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, TOOLS } from '../lib/mcp.mjs';
import { validateUrl } from '../lib/ssrf.mjs';

// ─── tools/list ───────────────────────────────────────────────────────────────

describe('MCP tools/list', () => {
  it('returns scrape tool with correct schema', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const parsed = JSON.parse(res);
    assert.equal(parsed.id, 1);
    assert.equal(parsed.result.tools.length, 1);
    assert.equal(parsed.result.tools[0].name, 'scrape');
    assert.ok(parsed.result.tools[0].inputSchema.properties.url);
    assert.ok(parsed.result.tools[0].inputSchema.required.includes('url'));
  });

  it('TOOLS export is an array', () => {
    assert.ok(Array.isArray(TOOLS));
    assert.equal(TOOLS.length, 1);
    assert.equal(TOOLS[0].name, 'scrape');
  });
});

// ─── initialize ───────────────────────────────────────────────────────────────

describe('MCP initialize', () => {
  it('returns protocol version and capabilities', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.protocolVersion, '2024-11-05');
    assert.ok(parsed.result.capabilities.tools);
    assert.equal(parsed.result.serverInfo.name, 'pagehaul');
  });
});

// ─── tools/call ───────────────────────────────────────────────────────────────

describe('MCP tools/call', () => {
  it('returns error for unknown tool', async () => {
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'unknown', arguments: {} },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.error);
    assert.equal(parsed.error.code, -32602);
  });

  it('returns error for missing url', async () => {
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'scrape', arguments: {} },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('url parameter is required'));
  });

  it('returns isError for SSRF-blocked url', async () => {
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'http://127.0.0.1/admin' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('Error'));
  });

  it('returns isError for invalid url', async () => {
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'not-a-url' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
  });
});

// ─── notifications ────────────────────────────────────────────────────────────

describe('MCP notifications', () => {
  it('returns null for notifications (no id)', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(res, null);
  });
});

// ─── unknown methods ──────────────────────────────────────────────────────────

describe('MCP unknown methods', () => {
  it('returns method-not-found error', async () => {
    const res = await handleRequest({ jsonrpc: '2.0', id: 99, method: 'foo/bar' });
    const parsed = JSON.parse(res);
    assert.ok(parsed.error);
    assert.equal(parsed.error.code, -32601);
  });
});
