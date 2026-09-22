// SPDX-License-Identifier: MIT
// Edge-case tests for redirect loop detection and missing Location header handling.
// Tests fetchUltraLight and fetchLight directly via mock HTTP server.
// ponytail: direct mock routes, no mocking of fetch internals.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs (same as integration-engine).
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchUltraLight, fetchLight } = await import('../../lib/fetch.mjs');

let mock;

before(async () => {
  mock = await createMockServer({
    routes: {
      // Self-referencing redirect — every request returns 302 back to itself
      '/redirect-loop': (req, res) => {
        res.writeHead(302, { Location: `http://${req.headers.host}/redirect-loop` });
        res.end();
      },
      // 301 with no Location header
      '/no-location': (req, res) => {
        res.writeHead(301);
        res.end();
      },
    },
  });
});

after(() => {
  mock?.close();
});

// ─── ERR-FET-001: Redirect loop — fetchUltraLight ─────────────────────────────

describe('ERR-FET-001: redirect loop via fetchUltraLight', () => {
  it('throws after max hops on self-referencing redirect loop', async () => {
    await assert.rejects(
      () => fetchUltraLight(mock.url + '/redirect-loop'),
      (err) => {
        assert.ok(
          /(redirect|too many|hops)/i.test(err.message),
          `expected redirect-related error, got: ${err.message}`,
        );
        return true;
      },
    );
  });
});

// ─── ERR-FET-002: Redirect loop — fetchLight ──────────────────────────────────

describe('ERR-FET-002: redirect loop via fetchLight', () => {
  it('throws after max hops on self-referencing redirect loop', async () => {
    await assert.rejects(
      () => fetchLight(mock.url + '/redirect-loop'),
      (err) => {
        assert.ok(
          /(redirect|too many|hops)/i.test(err.message),
          `expected redirect-related error, got: ${err.message}`,
        );
        return true;
      },
    );
  });
});

// ─── ERR-FET-003: Missing Location header — fetchUltraLight ───────────────────

describe('ERR-FET-003: missing Location header via fetchUltraLight', () => {
  it('throws on 301 without Location header', async () => {
    await assert.rejects(
      () => fetchUltraLight(mock.url + '/no-location'),
      (err) => {
        assert.ok(
          err.message.includes('Location'),
          `expected error mentioning Location, got: ${err.message}`,
        );
        return true;
      },
    );
  });
});

// ─── ERR-FET-004: Missing Location header — fetchLight ────────────────────────

describe('ERR-FET-004: missing Location header via fetchLight', () => {
  it('throws on 301 without Location header', async () => {
    await assert.rejects(
      () => fetchLight(mock.url + '/no-location'),
      (err) => {
        assert.ok(
          err.message.includes('Location'),
          `expected error mentioning Location, got: ${err.message}`,
        );
        return true;
      },
    );
  });
});
