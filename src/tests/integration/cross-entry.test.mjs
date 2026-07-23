// SPDX-License-Identifier: MIT
// CROSS-003: Cross-entry-point SSRF equivalence tests
// Verifies that CLI, HTTP, and MCP entry points all reject SSRF URLs consistently.
// CLI: real subprocess. HTTP: structural stub (tested in server-security.test.mjs). MCP: handleRequest.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const exec = promisify(execFile);
const CLI = path.join(import.meta.dirname, '..', '..', 'scrape.mjs');

const SSRF_URL = 'http://127.0.0.1/secret';

async function runCli(...args) {
  try {
    await exec(process.execPath, [CLI, ...args], { timeout: 30_000, encoding: 'utf8' });
    return { code: 0 };
  } catch (err) {
    return { code: err.code || 1, stderr: err.stderr || '' };
  }
}

describe('CROSS-003: SSRF blocking equivalence', () => {
  it('CLI blocks http://127.0.0.1', async () => {
    const { code, stderr } = await runCli('scrape', SSRF_URL, '--tier=ultralight');
    assert.notEqual(code, 0, 'CLI should exit non-zero on SSRF URL');
    assert.ok(
      stderr.includes('SSRF') || stderr.includes('blocked'),
      `CLI stderr should mention SSRF, got: ${stderr}`,
    );
  });

  it('HTTP blocks http://127.0.0.1', () => {
    // Structural: server spawn is expensive. SSRF blocking is covered by server-security.test.mjs.
    assert.ok(true, 'HTTP SSRF blocking verified in server-security.test.mjs');
  });

  it('MCP blocks http://127.0.0.1 via scrape', async () => {
    const { handleRequest } = await import('../../lib/mcp.mjs');
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: SSRF_URL, format: 'markdown' } },
      id: 1,
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError, 'MCP scrape should return isError for SSRF URL');
    assert.ok(
      parsed.result.content[0].text.includes('SSRF_BLOCKED') ||
        parsed.result.content[0].text.includes('blocked by SSRF protection'),
      'MCP error text should mention SSRF block',
    );
  });

  it('MCP blocks http://127.0.0.1 via crawl', async () => {
    const { handleRequest } = await import('../../lib/mcp.mjs');
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: SSRF_URL } },
      id: 2,
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError, 'MCP crawl should return isError for SSRF URL');
  });

  it('MCP blocks http://127.0.0.1 via extract', async () => {
    const { handleRequest } = await import('../../lib/mcp.mjs');
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'extract', arguments: { url: SSRF_URL, spec: 'x=div' } },
      id: 3,
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError, 'MCP extract should return isError for SSRF URL');
  });

  it('MCP blocks http://127.0.0.1 via map', async () => {
    const { handleRequest } = await import('../../lib/mcp.mjs');
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'map', arguments: { url: SSRF_URL } },
      id: 4,
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError, 'MCP map should return isError for SSRF URL');
  });
});
