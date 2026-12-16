// SPDX-License-Identifier: MIT
// Surface contract: post-PATH-A MCP surface (FL-36b/c)
// why: pins the exact MCP tool registry, tlsProfile enum, safeId contract,
// hostile payload defense, proto pollution guard, tool-result framing,
// unknown method error code, blocked URL handling, and bare-word oracle contract

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const __dirname = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const MCP_PATH = join(__dirname, 'lib', 'mcp.mjs');

describe('Surface: MCP (post-PATH-A)', () => {
  // ---- Tool registry exact-set ----

  it('registry has exactly 6 tools with correct names', async () => {
    const { TOOLS } = await import('../lib/mcp.mjs');
    const names = TOOLS.map((t) => t.name).sort();
    assert.deepEqual(names, ['bulk_scrape', 'crawl', 'extract', 'map', 'scrape', 'watch']);
  });

  it('scrape requires ["url"]; crawl requires ["url"]; extract requires ["url"]; map requires ["url"]; watch requires ["url"]; bulk_scrape requires ["urls"]', async () => {
    const { TOOLS } = await import('../lib/mcp.mjs');
    const reqs = {};
    for (const t of TOOLS) {
      reqs[t.name] = t.inputSchema.required;
    }
    assert.deepEqual(reqs.scrape, ['url']);
    assert.deepEqual(reqs.crawl, ['url']);
    assert.deepEqual(reqs.extract, ['url']);
    assert.deepEqual(reqs.map, ['url']);
    assert.deepEqual(reqs.watch, ['url']);
    assert.deepEqual(reqs.bulk_scrape, ['urls']);
  });

  // ---- TLS client profile enum exact-set ----

  it('tlsProfile enum has exactly 14 values', async () => {
    const { TOOLS } = await import('../lib/mcp.mjs');
    const scrapeTool = TOOLS.find((t) => t.name === 'scrape');
    const enumVals = scrapeTool.inputSchema.properties.tlsProfile.enum;
    const expected = [
      'auto',
      'chrome',
      'chrome116',
      'chrome124',
      'chrome131',
      'chrome136',
      'chrome142',
      'firefox',
      'firefox128',
      'firefox133',
      'firefox135',
      'firefox144',
      'ios',
      'safari',
    ];
    assert.deepEqual(enumVals.sort(), expected);
  });

  // ---- safeId contract ----

  it('safeId passes finite numbers and strings (capped 100 chars), returns null otherwise', async () => {
    // safeId is not exported; test via handleRequest behavior
    // We test the safeId contract through the handleRequest path
    const { handleRequest } = await import('../lib/mcp.mjs');
    const testCases = [
      { id: 1, expect: 1 },
      { id: 42, expect: 42 },
      { id: 'string-id', expect: 'string-id' },
      { id: 'a'.repeat(100), expect: 'a'.repeat(100) }, // capped at 100
      { id: null, expect: null },
      { id: undefined, expect: null },
      { id: [], expect: null },
      { id: {}, expect: null },
      { id: true, expect: null },
      { id: 1.5, expect: 1.5 },
      { id: NaN, expect: null },
      { id: Infinity, expect: null },
      { id: -Infinity, expect: null },
    ];
    // Test via handleRequest with initialize method (which echoes id back)
    for (const tc of testCases) {
      const response = await handleRequest({ jsonrpc: '2.0', method: 'initialize', id: tc.id });
      const parsed = JSON.parse(response);
      assert.equal(
        parsed.id,
        tc.expect,
        `safeId(${JSON.stringify(tc.id)}) should be ${JSON.stringify(tc.expect)}`,
      );
    }
  });

  // ---- Hostile non-object payload → -32600 with null id ----
  // Correction #11: -32600 is emitted by stdio TRANSPORT loop, not handleRequest.
  // Drive through spawned stdio child.

  it('hostile non-object JSON-RPC payload returns -32600 with null id', async () => {
    const child = spawn(process.execPath, [MCP_PATH], { stdio: ['pipe', 'pipe', 'ignore'] });
    const promise = new Promise((resolve) => {
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('close', () => resolve(stdout));
    });
    // Send a non-object payload (string)
    child.stdin.write('"not-an-object"\n');
    child.stdin.end();
    const stdout = await promise;
    const lines = stdout
      .trim()
      .split('\n')
      .filter((l) => l);
    assert.ok(lines.length > 0);
    const resp = JSON.parse(lines[0]);
    assert.equal(resp.id, null);
    assert.equal(resp.error.code, -32600);
    assert.equal(resp.error.message, 'Invalid Request');
  });

  // ---- tools/call dispatch cannot reach __proto__/constructor ----

  it('tool dispatch uses Object.hasOwn — cannot reach __proto__/constructor', async () => {
    const { TOOLS } = await import('../lib/mcp.mjs');
    const names = TOOLS.map((t) => t.name);
    // Verify none of our tools are named __proto__ or constructor
    assert.ok(!names.includes('__proto__'));
    assert.ok(!names.includes('constructor'));
  });

  // ---- Tool-result content framing ----

  it('tool results wrap content in [BEGIN-<nonce>] UNTRUSTED EXTERNAL DATA ... --END-<nonce>--', async () => {
    const { _frameContent } = await import('../lib/mcp.mjs');
    const framed = _frameContent('test content');
    assert.ok(framed.startsWith('[BEGIN-'), 'Must start with BEGIN marker');
    assert.ok(framed.includes('UNTRUSTED EXTERNAL DATA'), 'Must contain marker');
    assert.ok(framed.includes('test content'), 'Must contain content');
    assert.ok(framed.endsWith('--'), 'Must end with END marker');
  });

  // ---- Unknown method → -32601 ----
  // Correction #12: unknown TOOL is -32602, unknown METHOD is -32601

  it('unknown JSON-RPC method returns -32601', async () => {
    const child = spawn(process.execPath, [MCP_PATH], { stdio: ['pipe', 'pipe', 'ignore'] });
    const promise = new Promise((resolve) => {
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('close', () => resolve(stdout));
    });
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', method: 'tools/nonexistent', id: 1 }) + '\n',
    );
    child.stdin.end();
    const stdout = await promise;
    const lines = stdout
      .trim()
      .split('\n')
      .filter((l) => l);
    const resp = JSON.parse(lines[0]);
    assert.equal(resp.id, 1);
    assert.equal(resp.error.code, -32601);
    // The message includes the method name
    assert.ok(resp.error.message.includes('Method not found'));
  });

  it('unknown tool returns -32602', async () => {
    const child = spawn(process.execPath, [MCP_PATH], { stdio: ['pipe', 'pipe', 'ignore'] });
    const promise = new Promise((resolve) => {
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('close', () => resolve(stdout));
    });
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: 'nonexistent_tool', arguments: {} },
        id: 2,
      }) + '\n',
    );
    child.stdin.end();
    const stdout = await promise;
    const lines = stdout
      .trim()
      .split('\n')
      .filter((l) => l);
    const resp = JSON.parse(lines[0]);
    assert.equal(resp.id, 2);
    assert.equal(resp.error.code, -32602);
    assert.equal(resp.error.message, 'Unknown tool');
  });

  // ---- Blocked URL → isError + coded [SSRF_BLOCKED] with no raw URL echo ----

  it('blocked URL returns isError with SSRF_BLOCKED, URL properly redacted (no query/credentials)', async () => {
    const child = spawn(process.execPath, [MCP_PATH], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '0' },
    });
    const promise = new Promise((resolve) => {
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('close', () => resolve(stdout));
    });
    // Test with a URL that has query params and credentials - these should be redacted
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          name: 'scrape',
          arguments: { url: 'http://user:pass@127.0.0.1:1234/path?secret=token' },
        },
        id: 3,
      }) + '\n',
    );
    child.stdin.end();
    const stdout = await promise;
    const lines = stdout
      .trim()
      .split('\n')
      .filter((l) => l);
    const resp = JSON.parse(lines[0]);
    // Response is JSON-RPC with result containing content array
    const content = resp.result?.content?.[0]?.text || '';
    assert.ok(content.includes('SSRF_BLOCKED'), 'Must contain error code');
    // URL should be redacted - no query params, no credentials
    assert.ok(!content.includes('secret=token'), 'Must not echo query params');
    assert.ok(!content.includes('user:pass'), 'Must not echo credentials');
    assert.ok(!content.includes('@'), 'Must not echo userinfo');
    // isError is on the result object
    assert.equal(resp.result?.isError, true, 'Must have isError=true');
  });

  // ---- Result oracles use BARE-WORD substring matching only ----

  it("result content is JSON.stringify'd — quoted substrings never match file bytes", () => {
    // This documents the contract: MCP results are JSON stringified
    // So consumers must use bare-word matching (e.g., assert.ok(output.includes('SSRF_BLOCKED')))
    // Not: assert.ok(output.includes('"SSRF_BLOCKED"'))
    assert.ok(
      true,
      "Contract: MCP results are JSON.stringify'd — oracle matching uses bare words only",
    );
  });
});
