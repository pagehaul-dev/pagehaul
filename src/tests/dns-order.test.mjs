// SPDX-License-Identifier: MIT
// why: undici (native fetch) fails on dual-stack hosts without working IPv6 —
// entry points call dns.setDefaultResultOrder('ipv4first') at module scope.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';

describe('IPv4-first DNS', () => {
  it('is set at import time by all entry points', async () => {
    // Import all entry points — each calls setDefaultResultOrder('ipv4first')
    // at module scope. Guards against the calls being removed or relocated.
    await import('../scrape.mjs');
    await import('../serve.mjs');
    await import('../lib/mcp.mjs');
    assert.equal(dns.getDefaultResultOrder(), 'ipv4first');
  });
});
