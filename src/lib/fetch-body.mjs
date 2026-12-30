// SPDX-License-Identifier: MIT
// ─── BODY READING UTILITIES ──────────────────────────────────────────────────────
// Shared streaming body read with size limits and binary content detection.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { PagehaulError, MAX_BODY_EXCEEDED, UNSUPPORTED_CONTENT_TYPE } from './errors.mjs';
import { MAX_BODY_SIZE, MAX_HTTP_BODY_SIZE } from './constants.mjs';

// ponytail: shared content-type allowlist — prevents raw binary dump to stdout/terminal.
// text/* plus the JSON/XML application family; everything else (images, audio,
// video, fonts, archives, PDF, octet-stream, future types) is rejected outright.
// Stricter than a blocklist — no binary type can slip through a missing entry.
export const ALLOWED_CT_RE = /^(text\/|application\/(json|xml|[a-z0-9.+-]+[-+](json|xml)))/i;

function _charsetFrom(contentType) {
  if (!contentType) return undefined;
  const match = /charset\s*=\s*("([^"]*)"|([^;]+))/i.exec(contentType);
  return match ? (match[2] ?? match[3]).trim() : undefined;
}

/** @throws if response Content-Type indicates binary (non-text) content.
 *  Missing content-type is left allowed (unchanged behavior); any present type
 *  must be on the allowlist. */
export function assertNotBinary(response) {
  const ct = response.headers.get('content-type') || '';
  if (ct && !ALLOWED_CT_RE.test(ct)) {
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
    const chunks = [];
    const contentType = response.headers.get('content-type') || '';
    const charset = _charsetFrom(contentType);
    let decoder;
    try {
      try {
        decoder = new TextDecoder(charset); // invalid charset → coded PagehaulError, never a raw RangeError
      } catch {
        throw new PagehaulError(
          UNSUPPORTED_CONTENT_TYPE,
          `Unsupported content encoding: ${charset ?? '(none)'}`,
        );
      }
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
    } catch (err) {
      // On any throw (size cap, decoder error) cancel the stream so the
      // connection is released instead of leaked by an abandoned reader.
      try {
        await reader.cancel();
      } catch {
        /* cancel best-effort — stream may already be errored/closed */
      }
      throw err;
    } finally {
      reader.releaseLock();
    }
  }
  const text = await response.text();
  // Buffer.byteLength counts actual UTF-8 bytes (text.length is UTF-16 units and
  // undercounts multi-byte content, silently bypassing the cap).
  if (Buffer.byteLength(text) > limit)
    throw new PagehaulError(MAX_BODY_EXCEEDED, `Response body exceeds ${limit} limit`);
  return text;
}

/**
 * Helper: maxBytes option with MAX_HTTP_BODY_SIZE default — used by HTTP tiers
 */
export function _maxBytes(opts) {
  const mb = Number(opts.maxBytes);
  return Number.isFinite(mb) && mb > 0 ? mb : MAX_HTTP_BODY_SIZE;
}

export { MAX_HTTP_BODY_SIZE };
