// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { connectCdp } from '../lib/cdp.mjs';
import { CDP_ENDPOINT, SSRF_BLOCKED } from '../lib/errors.mjs';

describe('CDP connection', () => {
  it('rejects non-localhost WebSocket endpoints', async () => {
    await assert.rejects(
      () => connectCdp('ws://192.168.1.1:9222'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        assert.match(err.message, /localhost/);
        return true;
      },
    );
  });

  it('rejects remote CDP endpoints', async () => {
    await assert.rejects(
      () => connectCdp('ws://example.com:9222'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        return true;
      },
    );
  });

  it('rejects http endpoints (not ws)', async () => {
    await assert.rejects(
      () => connectCdp('http://localhost:9222'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        return true;
      },
    );
  });

  it('accepts ws://localhost endpoint format', async () => {
    // This will fail to connect (no browser running), but should NOT be SSRF_BLOCKED
    await assert.rejects(
      () => connectCdp('ws://localhost:9222'),
      (err) => {
        // Should be CDP_ENDPOINT (connection failed), not SSRF_BLOCKED
        assert.notEqual(err.code, SSRF_BLOCKED);
        assert.equal(err.code, CDP_ENDPOINT);
        return true;
      },
    );
  });

  it('accepts ws://127.0.0.1 endpoint format', async () => {
    await assert.rejects(
      () => connectCdp('ws://127.0.0.1:9222'),
      (err) => {
        assert.notEqual(err.code, SSRF_BLOCKED);
        assert.equal(err.code, CDP_ENDPOINT);
        return true;
      },
    );
  });
});
