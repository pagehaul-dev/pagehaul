// SPDX-License-Identifier: MIT
// ─── BODY READING UTILITIES ──────────────────────────────────────────────────────
// Shared streaming body read with size limits and binary content detection.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { PagehaulError, MAX_BODY_EXCEEDED, UNSUPPORTED_CONTENT_TYPE } from './errors.mjs';
import { MAX_BODY_SIZE, MAX_HTTP_BODY_SIZE } from './constants.mjs';

// ponytail: shared binary MIME detection — prevents raw binary dump to stdout/terminal
export const BINARY_CT_RE = /^(image|audio|video|font)\//i;
export const BINARY_APP_CT_RE =
  /^(application\/pdf|application\/octet-stream|application\/zip|application\/gzip)/i;

/** @throws if response Content-Type indicates binary (non-text) content */
export function assertNotBinary(response) {
  const ct = response.headers.get('content-type') || '';
  if (BINARY_CT_RE.test(ct) || BINARY_APP_CT_RE.test(ct)) {
    throw new PagehaulError(
      UNSUPPORTED_CONTENT_TYPE,
      `Unsupported content-type: ${ct.split(';')[0].trim()}`,
    );
  }
}

/**
 * Shared streaming body read — enforces size limit on actual bytes, not Content-Length.
 * Used by both fetchUltraLight (impit) and fetchLight (native fetch).
 * Stream into a chunk array, then decode once after a single Buffer.concat.
 * limit defaults to MAX_BODY_SIZE (50MB) for browser tiers; HTTP tiers pass MAX_HTTP_BODY_SIZE (10MB).
 */
export async function _readBodyWithLimit(response, limit = MAX_BODY_SIZE) {
  const cl = parseInt(response.headers.get('content-length') || '0', 10);
  if (cl > limit)
    throw new PagehaulError(MAX_BODY_EXCEEDED, `Response body exceeds ${limit} limit`);
  assertNotBinary(response);
  const reader = response.body?.getReader?.();
  if (reader) {
    let totalBytes = 0;
    const decoder = new TextDecoder();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.length;
      if (totalBytes > limit)
        throw new PagehaulError(MAX_BODY_EXCEEDED, `Response body exceeds ${limit} limit`);
      chunks.push(value);
    }
    // Single concat + decode — avoids incremental decoder overhead and chunk array join
    return decoder.decode(Buffer.concat(chunks));
  }
  const text = await response.text();
  if (text.length > limit)
    throw new PagehaulError(MAX_BODY_EXCEEDED, `Response body exceeds ${limit} limit`);
  return text;
}

/**
 * Helper: maxBytes option with MAX_HTTP_BODY_SIZE default — used by HTTP tiers
 */
export function _maxBytes(opts) {
  return Number(opts.maxBytes) || MAX_HTTP_BODY_SIZE;
}

export { MAX_HTTP_BODY_SIZE };
