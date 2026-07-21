// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PagehaulError,
  createError,
  SSRF_BLOCKED,
  SSRF_INVALID_SCHEME,
  FETCH_FAILED,
  TIER_FAILED,
  CRAWL_ABORTED,
  BROWSER_FAILED,
  QUALITY_LOW,
  TIMEOUT,
  INVALID_URL,
  MCP_INVALID_REQUEST,
  MCP_METHOD_NOT_FOUND,
  EXTRACT_INVALID_SPEC,
} from '../lib/errors.mjs';

// ─── PagehaulError class ─────────────────────────────────────────────────────

describe('PagehaulError', () => {
  it('is an instance of Error', () => {
    const err = new PagehaulError('FETCH_FAILED', 'fetch failed');
    assert.ok(err instanceof Error);
    assert.equal(err.name, 'PagehaulError');
  });

  it('stores code and message', () => {
    const err = new PagehaulError('SSRF_BLOCKED', 'blocked by SSRF');
    assert.equal(err.code, 'SSRF_BLOCKED');
    assert.equal(err.message, 'blocked by SSRF');
  });

  it('maps code to statusCode via CODE_TO_STATUS', () => {
    const err = new PagehaulError('FETCH_FAILED', 'fetch failed');
    assert.equal(err.statusCode, 502);
  });

  it('defaults statusCode to 500 for unknown codes', () => {
    const err = new PagehaulError('UNKNOWN_CODE', 'unknown');
    assert.equal(err.statusCode, 500);
  });

  it('defaults isOperational to true', () => {
    const err = new PagehaulError('TIMEOUT', 'timed out');
    assert.equal(err.isOperational, true);
  });

  it('accepts isOperational: false', () => {
    const err = new PagehaulError('FETCH_FAILED', 'crash', { isOperational: false });
    assert.equal(err.isOperational, false);
  });

  it('preserves cause chain', () => {
    const cause = new Error('root cause');
    const err = new PagehaulError('FETCH_FAILED', 'fetch failed', { cause });
    assert.equal(err.cause, cause);
  });

  it('toJSON() returns serializable object', () => {
    const err = new PagehaulError('TIMEOUT', 'timed out');
    const json = err.toJSON();
    assert.equal(json.name, 'PagehaulError');
    assert.equal(json.code, 'TIMEOUT');
    assert.equal(json.message, 'timed out');
    assert.equal(json.statusCode, 504);
    assert.equal(typeof json, 'object');
  });
});

// ─── createError factory ──────────────────────────────────────────────────────

describe('createError', () => {
  it('throws a PagehaulError', () => {
    assert.throws(
      () => createError('FETCH_FAILED', 'fetch failed'),
      (err) => {
        assert.ok(err instanceof PagehaulError);
        assert.equal(err.code, 'FETCH_FAILED');
        return true;
      },
    );
  });

  it('passes opts to constructor', () => {
    assert.throws(
      () => createError('TIMEOUT', 'timed out', { isOperational: false }),
      (err) => {
        assert.equal(err.isOperational, false);
        return true;
      },
    );
  });
});

// ─── Error code constants ─────────────────────────────────────────────────────

describe('Error code constants', () => {
  it('all 12 codes are string values', () => {
    const codes = [
      SSRF_BLOCKED,
      SSRF_INVALID_SCHEME,
      FETCH_FAILED,
      TIER_FAILED,
      CRAWL_ABORTED,
      BROWSER_FAILED,
      QUALITY_LOW,
      TIMEOUT,
      INVALID_URL,
      MCP_INVALID_REQUEST,
      MCP_METHOD_NOT_FOUND,
      EXTRACT_INVALID_SPEC,
    ];
    for (const code of codes) {
      assert.equal(typeof code, 'string');
      assert.ok(code.length > 0);
    }
  });
});

// ─── CODE_TO_STATUS mapping ───────────────────────────────────────────────────

describe('CODE_TO_STATUS mapping', () => {
  it('SSRF errors map to 400', () => {
    assert.equal(new PagehaulError(SSRF_BLOCKED, 'x').statusCode, 400);
    assert.equal(new PagehaulError(SSRF_INVALID_SCHEME, 'x').statusCode, 400);
    assert.equal(new PagehaulError(INVALID_URL, 'x').statusCode, 400);
    assert.equal(new PagehaulError(EXTRACT_INVALID_SPEC, 'x').statusCode, 400);
  });

  it('MCP protocol errors map to JSON-RPC codes', () => {
    assert.equal(new PagehaulError(MCP_INVALID_REQUEST, 'x').statusCode, -32602);
    assert.equal(new PagehaulError(MCP_METHOD_NOT_FOUND, 'x').statusCode, -32601);
  });

  it('server errors map to 502/504', () => {
    assert.equal(new PagehaulError(FETCH_FAILED, 'x').statusCode, 502);
    assert.equal(new PagehaulError(TIER_FAILED, 'x').statusCode, 502);
    assert.equal(new PagehaulError(BROWSER_FAILED, 'x').statusCode, 502);
    assert.equal(new PagehaulError(TIMEOUT, 'x').statusCode, 504);
  });

  it('crawl abort maps to 499', () => {
    assert.equal(new PagehaulError(CRAWL_ABORTED, 'x').statusCode, 499);
  });

  it('quality low maps to 200 (informational)', () => {
    assert.equal(new PagehaulError(QUALITY_LOW, 'x').statusCode, 200);
  });
});
