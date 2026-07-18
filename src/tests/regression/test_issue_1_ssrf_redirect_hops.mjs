// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateRedirectUrl, clearDnsCache } from '../../lib/ssrf.mjs';

describe('Issue #1 — SSRF redirect hops to private IPs', () => {
  it('blocks redirect chain targeting 127.0.0.1', async () => {
    clearDnsCache();
    const safe = await validateRedirectUrl('http://127.0.0.1/admin');
    assert.equal(safe, false);
  });

  it('blocks redirect to localhost', async () => {
    clearDnsCache();
    const safe = await validateRedirectUrl('http://localhost:8080/internal');
    assert.equal(safe, false);
  });
});
