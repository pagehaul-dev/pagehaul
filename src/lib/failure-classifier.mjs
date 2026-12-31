// SPDX-License-Identifier: MIT
// ─── UNIFIED FAILURE CLASSIFICATION ──────────────────────────────────────────
// Single taxonomy replacing scattered classification across fetch.mjs, retry.mjs,
// tier-decision.mjs, and quality.mjs. Layer 1 (classifyError) touches error envelope only.
// Layer 2 (classifyContent) is regex-only on HTML, 100KB cap.

import { _SOFT_BLOCK_PATTERNS } from './quality.mjs';

/**
 * @typedef {'transport' | 'rate-limit' | 'waf-block' | 'not-found'
 *         | 'auth-required' | 'server-error' | 'content-block' | 'content-low'
 *         | 'oom' | 'ssrf-blocked' | 'timeout' | 'browser-crash'
 *         | 'browser-unavailable' | 'memory-pressure-skip' | 'unknown'} FailureType
 */

export const _CODE_MAP = new Map([
  ['DNS_LOOKUP_FAILED', { type: 'transport', retryable: true }],
  ['SSRF_BLOCKED', { type: 'ssrf-blocked', retryable: false }],
  ['INVALID_URL', { type: 'ssrf-blocked', retryable: false }],
  ['TIMEOUT_ERROR', { type: 'timeout', retryable: true }],
  ['FETCH_FAILED', { type: 'transport', retryable: true }],
  ['RATE_LIMITED', { type: 'rate-limit', retryable: true }],
  ['NOT_FOUND', { type: 'not-found', retryable: false }],
  ['UPSTREAM_ERROR', { type: 'server-error', retryable: true }],
  ['WAF_BLOCKED', { type: 'waf-block', retryable: false }],
  ['CONTENT_BLOCKED', { type: 'content-block', retryable: false }],
  ['CONTENT_TOO_SHORT', { type: 'content-low', retryable: true }],
  ['INVALID_TIER', { type: 'unknown', retryable: false }],
  ['BROWSER_CRASH', { type: 'browser-crash', retryable: true }],
  ['BROWSER_TIMEOUT', { type: 'browser-crash', retryable: true }],
  ['BROWSER_UNAVAILABLE', { type: 'browser-unavailable', retryable: false }],
  ['MEMORY_LIMIT', { type: 'oom', retryable: false }],
  ['EXTRACTION_FAILED', { type: 'server-error', retryable: true }],
  ['PROXY_UNKNOWN_STRATEGY', { type: 'transport', retryable: false }],
  ['BROWSER_NOT_FOUND', { type: 'browser-unavailable', retryable: false }],
  ['SESSION_INVALID_NAME', { type: 'unknown', retryable: false }],
  ['CRAWL_ABORTED', { type: 'unknown', retryable: false }],
]);

function _classifyHttpStatus(status) {
  if (status === 401) return { type: 'auth-required', retryable: false };
  if (status === 403) return { type: 'waf-block', retryable: false };
  if (status === 404) return { type: 'not-found', retryable: false };
  if (status === 429) return { type: 'rate-limit', retryable: true };
  if (status >= 500) return { type: 'server-error', retryable: true };
  return null;
}

const _MSG_PATTERNS = [
  // why: impit's Rust body-decode timeout surfaces as a plain Error embedding
  // `reqwest::Error { kind: Body, source: TimedOut }` — match bare `TimedOut`
  // so both the full envelope and cause-chain shapes classify as timeout.
  [/TimedOut/, { type: 'timeout', retryable: true }],
  // why: word-bound OOM/SIGKILL — substring /OOM/i ate 'boom', 'vroom' (FL-18)
  // /TimedOut/ above stays substring — impit envelope matches both full and cause-chain
  [/\bOOM\b|\bSIGKILL\b/i, { type: 'oom', retryable: false }],
];

export function classifyError(err, context) {
  // Null / primitive inputs carry no .code / .name / .message — classify as
  // unknown instead of throwing TypeError on member access.
  if (err == null || typeof err !== 'object') {
    return { type: 'unknown', retryable: false, raw: String(err) };
  }
  // 1. PagehaulError.code
  if (err.code && _CODE_MAP.has(err.code)) {
    const { type, retryable } = _CODE_MAP.get(err.code);
    return { type, retryable, raw: err.message, status: context?.httpStatus };
  }
  // 2. HTTP status from context
  if (context?.httpStatus) {
    const result = _classifyHttpStatus(context.httpStatus);
    if (result) return { ...result, raw: err.message, status: context.httpStatus };
  }
  // 3. impit Rust errors (code in .cause.code)
  const causeCode = err?.cause?.code;
  if (causeCode) {
    if (causeCode === 'ENOTFOUND' || causeCode === 'ECONNREFUSED' || causeCode === 'ECONNRESET') {
      return { type: 'transport', retryable: true, raw: err.message };
    }
  }
  // 4. Name-based
  if (err.name === 'AbortError') return { type: 'timeout', retryable: true, raw: err.message };
  // 5. Message patterns (own message + cause-chain message)
  // why: impit wraps the Rust error — `TimedOut` may live only in err.cause.message.
  const causeMsg = typeof err.cause?.message === 'string' ? err.cause.message : '';
  for (const [pat, result] of _MSG_PATTERNS) {
    if (pat.test(err.message) || (causeMsg && pat.test(causeMsg))) {
      return { ...result, raw: err.message };
    }
  }
  // 6. TypeError fallback
  if (err instanceof TypeError) return { type: 'transport', retryable: true, raw: err.message };
  return { type: 'unknown', retryable: false, raw: err.message };
}

const CLASSIFY_CONTENT_MAX_BYTES = 100_000;

export function classifyContent(html) {
  if (!html || html.length === 0) return null;
  const sample =
    html.length > CLASSIFY_CONTENT_MAX_BYTES ? html.slice(0, CLASSIFY_CONTENT_MAX_BYTES) : html;
  const lower = sample.toLowerCase();
  for (const pat of _SOFT_BLOCK_PATTERNS) {
    if (pat.test(lower)) {
      return {
        type:
          lower.includes('captcha') || lower.includes('challenge') ? 'content-block' : 'waf-block',
        retryable: false,
        raw: `challenge marker: ${pat.source.slice(0, 40)}`,
      };
    }
  }
  return null;
}

const _SUGGESTIONS = {
  transport: 'Check network connectivity and URL',
  'rate-limit': 'Wait and retry, or use a proxy',
  'waf-block': 'Use a different tier or proxy',
  'not-found': 'Verify the URL exists',
  'auth-required': 'Provide authentication credentials',
  'server-error': 'The server returned an error — retry later',
  'content-block':
    'A challenge blocked this request — pagehaul does not solve CAPTCHAs; try a different source',
  'content-low': 'Use browser tier for SPA/dynamic content',
  oom: 'Reduce page complexity or crawl size',
  'ssrf-blocked': 'Check the URL or use a proxy',
  timeout: 'Increase --timeout or try a simpler page',
  'browser-crash': 'Retry or use an HTTP tier (ultralight/light)',
  'browser-unavailable': 'Install patchright-core or set CHROMIUM_PATH',
  'memory-pressure-skip': 'Free memory or reduce concurrent scrapes',
  unknown: 'Check network connectivity and URL',
};

export function suggestForFailure(signal) {
  return _SUGGESTIONS[signal.type] ?? 'Check network connectivity and URL';
}
