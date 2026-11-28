// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SSRF_BLOCKED,
  INVALID_URL,
  INVALID_TIER,
  TIER_EXCEEDED,
  BROWSER_TIMEOUT,
  BROWSER_CRASH,
  BROWSER_UNAVAILABLE,
  CRAWL_ABORTED,
  FETCH_FAILED,
  UPSTREAM_ERROR,
  WAF_BLOCKED,
  MEMORY_LIMIT,
  EXTRACTION_FAILED,
  PATH_TRAVERSAL,
  MISSING_FIELD,
  FORMAT_INVALID,
  HEADER_INVALID,
} from '../../lib/errors.mjs';
import { addCors } from '../../lib/serve-helpers.mjs';
import { handleScrape, handleHealth } from '../../lib/serve-handlers.mjs';

// Mock req/res helpers
function mockReq(overrides = {}) {
  return {
    headers: {},
    method: 'GET',
    url: '/',
    socket: { remoteAddress: '127.0.0.1' },
    ...overrides,
  };
}
function mockRes() {
  const res = {
    statusCode: null,
    _headers: {},
    _body: null,
    setHeader(k, v) {
      res._headers[k] = v;
    },
    end(data) {
      res._body = data;
    },
    writeHead(status, headers) {
      res.statusCode = status;
      Object.assign(res._headers, headers || {});
    },
    get headersSent() {
      return false;
    },
  };
  return res;
}

// ─── 17 error codes locked ─────────────────────────────────────────────────
const ALL_ERROR_CODES = [
  SSRF_BLOCKED,
  INVALID_URL,
  INVALID_TIER,
  TIER_EXCEEDED,
  BROWSER_TIMEOUT,
  BROWSER_CRASH,
  BROWSER_UNAVAILABLE,
  CRAWL_ABORTED,
  FETCH_FAILED,
  UPSTREAM_ERROR,
  WAF_BLOCKED,
  MEMORY_LIMIT,
  EXTRACTION_FAILED,
  PATH_TRAVERSAL,
  MISSING_FIELD,
  FORMAT_INVALID,
  HEADER_INVALID,
];

describe('HTTP API Compat', () => {
  // --- Security headers (addCors) ---

  it('addCors sets X-Content-Type-Options: nosniff', () => {
    const res = mockRes();
    addCors(mockReq(), res);
    assert.equal(res._headers['X-Content-Type-Options'], 'nosniff');
  });

  it('addCors sets X-Frame-Options: DENY', () => {
    const res = mockRes();
    addCors(mockReq(), res);
    assert.equal(res._headers['X-Frame-Options'], 'DENY');
  });

  it('addCors sets Referrer-Policy: no-referrer', () => {
    const res = mockRes();
    addCors(mockReq(), res);
    assert.equal(res._headers['Referrer-Policy'], 'no-referrer');
  });

  it('addCors sets Permissions-Policy', () => {
    const res = mockRes();
    addCors(mockReq(), res);
    assert.ok(res._headers['Permissions-Policy'].includes('camera=()'));
    assert.ok(res._headers['Permissions-Policy'].includes('microphone=()'));
    assert.ok(res._headers['Permissions-Policy'].includes('geolocation=()'));
  });

  it('addCors sets Content-Security-Policy', () => {
    const res = mockRes();
    addCors(mockReq(), res);
    const csp = res._headers['Content-Security-Policy'];
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes("base-uri 'none'"));
  });

  // --- Error code stability ---

  it('all 17 error codes are string constants', () => {
    assert.equal(ALL_ERROR_CODES.length, 17);
    for (const code of ALL_ERROR_CODES) {
      assert.equal(typeof code, 'string');
      assert.ok(code.length > 0, `Error code "${code}" is empty`);
      assert.equal(code, code.toUpperCase(), `Error code "${code}" is not uppercase`);
    }
  });

  it('error code values are stable', () => {
    assert.equal(SSRF_BLOCKED, 'SSRF_BLOCKED');
    assert.equal(MISSING_FIELD, 'MISSING_FIELD');
    assert.equal(FORMAT_INVALID, 'FORMAT_INVALID');
    assert.equal(EXTRACTION_FAILED, 'EXTRACTION_FAILED');
    assert.equal(INVALID_TIER, 'INVALID_TIER');
    assert.equal(CRAWL_ABORTED, 'CRAWL_ABORTED');
    assert.equal(WAF_BLOCKED, 'WAF_BLOCKED');
    assert.equal(HEADER_INVALID, 'HEADER_INVALID');
  });

  // --- addCors origin behavior ---

  it('addCors sets CORS headers for localhost origin', () => {
    const res = mockRes();
    addCors(mockReq({ headers: { origin: 'http://localhost:3000' } }), res);
    assert.equal(res._headers['Access-Control-Allow-Origin'], 'http://localhost:3000');
    assert.equal(res._headers['Access-Control-Allow-Methods'], 'GET, OPTIONS');
  });

  it('addCors sets CORS headers for 127.0.0.1 origin', () => {
    const res = mockRes();
    addCors(mockReq({ headers: { origin: 'http://127.0.0.1:8080' } }), res);
    assert.equal(res._headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:8080');
  });

  it('addCors does NOT set CORS headers for external origin', () => {
    const res = mockRes();
    addCors(mockReq({ headers: { origin: 'https://evil.com' } }), res);
    assert.equal(res._headers['Access-Control-Allow-Origin'], undefined);
  });

  it('addCors does NOT set CORS headers when no origin', () => {
    const res = mockRes();
    addCors(mockReq(), res);
    assert.equal(res._headers['Access-Control-Allow-Origin'], undefined);
  });

  // --- Non-localhost origin still gets security headers ---

  it('security headers set even without CORS (external origin)', () => {
    const res = mockRes();
    addCors(mockReq({ headers: { origin: 'https://evil.com' } }), res);
    assert.equal(res._headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(res._headers['X-Frame-Options'], 'DENY');
  });

  it('GET /scrape without url returns 400 with MISSING_FIELD code', async () => {
    const res = mockRes();
    await handleScrape(mockReq({ url: '/scrape' }), res);
    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res._body);
    assert.equal(body.ok, false);
    assert.equal(body.code, 'MISSING_FIELD');
  });

  it('GET /health shallow returns 200 { ok: true }', async () => {
    const res = mockRes();
    await handleHealth(mockReq({ url: '/health' }), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res._body), { ok: true });
  });
});
