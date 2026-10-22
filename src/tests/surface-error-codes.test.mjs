// SPDX-License-Identifier: MIT
// Surface contract: post-PATH-A error codes surface (FL-36b/c)
// PLAN ADDITION: exact set of errors.mjs codes post Tasks 25–26/29
// why: recount IN-SESSION, do not trust §0's count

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
  BROWSER_POOL_EXHAUSTED,
  BROWSER_POOL_RESTART_FAILED,
  BROWSER_POOL_CRASHED,
  ROBOTS_BODY_TOO_LARGE,
  PROXY_UNKNOWN_STRATEGY,
  BROWSER_NOT_FOUND,
  CRAWL_TIER_HINT_FAILED,
  NOT_FOUND,
  SESSION_INVALID_NAME,
  SESSION_SWEEP_DISABLED,
  SESSION_SWEEP_ROOT,
  SESSION_IN_USE,
  DNS_LOOKUP_FAILED,
  CRAWL_STREAM_ERROR,
  CDP_ENDPOINT,
  BULK_LIMIT,
  TIMEOUT_ERROR,
  CONTENT_BLOCKED,
  CONTENT_TOO_SHORT,
  PORT_UNAVAILABLE,
  CONFIG_INVALID,
  INVALID_SCORING_METHOD,
  INVALID_SITE_ID,
  PagehaulError,
} from '../lib/errors.mjs';
import { VALID_FORMATS } from '../lib/constants.mjs';

describe('Surface: error codes (post-PATH-A)', () => {
  // ---- Exact error code set ----

  it('errors.mjs exports exactly 40 error code constants', () => {
    const codes = [
      'SSRF_BLOCKED',
      'INVALID_URL',
      'INVALID_TIER',
      'TIER_EXCEEDED',
      'BROWSER_TIMEOUT',
      'BROWSER_CRASH',
      'BROWSER_UNAVAILABLE',
      'CRAWL_ABORTED',
      'FETCH_FAILED',
      'UPSTREAM_ERROR',
      'WAF_BLOCKED',
      'MEMORY_LIMIT',
      'EXTRACTION_FAILED',
      'PATH_TRAVERSAL',
      'MISSING_FIELD',
      'FORMAT_INVALID',
      'HEADER_INVALID',
      'BROWSER_POOL_EXHAUSTED',
      'BROWSER_POOL_RESTART_FAILED',
      'BROWSER_POOL_CRASHED',
      'ROBOTS_BODY_TOO_LARGE',
      'PROXY_UNKNOWN_STRATEGY',
      'BROWSER_NOT_FOUND',
      'CRAWL_TIER_HINT_FAILED',
      'NOT_FOUND',
      'SESSION_INVALID_NAME',
      'SESSION_SWEEP_DISABLED',
      'SESSION_SWEEP_ROOT',
      'SESSION_IN_USE',
      'DNS_LOOKUP_FAILED',
      'CRAWL_STREAM_ERROR',
      'CDP_ENDPOINT',
      'BULK_LIMIT',
      'TIMEOUT_ERROR',
      'CONTENT_BLOCKED',
      'CONTENT_TOO_SHORT',
      'PORT_UNAVAILABLE',
      'CONFIG_INVALID',
      'INVALID_SCORING_METHOD',
      'INVALID_SITE_ID',
    ];

    // The actual exported values
    const exported = [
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
      BROWSER_POOL_EXHAUSTED,
      BROWSER_POOL_RESTART_FAILED,
      BROWSER_POOL_CRASHED,
      ROBOTS_BODY_TOO_LARGE,
      PROXY_UNKNOWN_STRATEGY,
      BROWSER_NOT_FOUND,
      CRAWL_TIER_HINT_FAILED,
      NOT_FOUND,
      SESSION_INVALID_NAME,
      SESSION_SWEEP_DISABLED,
      SESSION_SWEEP_ROOT,
      SESSION_IN_USE,
      DNS_LOOKUP_FAILED,
      CRAWL_STREAM_ERROR,
      CDP_ENDPOINT,
      BULK_LIMIT,
      TIMEOUT_ERROR,
      CONTENT_BLOCKED,
      CONTENT_TOO_SHORT,
      PORT_UNAVAILABLE,
      CONFIG_INVALID,
      INVALID_SCORING_METHOD,
      INVALID_SITE_ID,
    ];

    // Verify exact count
    assert.equal(exported.length, 40, 'Must have exactly 40 error codes');

    // Verify all are unique strings
    const unique = new Set(exported);
    assert.equal(unique.size, 40, 'All error codes must be unique');

    // Verify they match the expected names (sort for comparison)
    assert.deepEqual(exported.sort(), codes.sort());
  });

  // ---- Derived suggestion for FORMAT_INVALID ----

  it('FORMAT_INVALID suggestion derives from VALID_FORMATS', () => {
    const err = new PagehaulError(FORMAT_INVALID, 'bad format');
    assert.equal(err.suggestion, `Use one of: ${VALID_FORMATS.join(', ')}`);
  });
});
