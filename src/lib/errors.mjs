// SPDX-License-Identifier: MIT
// ─── STRUCTURED ERRORS ──────────────────────────────────────────────────────
// Typed error class with machine-readable codes for all pagehaul failure modes.
// Used by HTTP/MCP entry points to map errors to status codes and JSON-RPC errors
// without fragile regex matching on error messages.

// Error codes — one constant per failure domain
export const SSRF_BLOCKED = 'SSRF_BLOCKED';
export const SSRF_INVALID_SCHEME = 'SSRF_INVALID_SCHEME';
export const FETCH_FAILED = 'FETCH_FAILED';
export const TIER_FAILED = 'TIER_FAILED';
export const CRAWL_ABORTED = 'CRAWL_ABORTED';
export const BROWSER_FAILED = 'BROWSER_FAILED';
export const QUALITY_LOW = 'QUALITY_LOW';
export const TIMEOUT = 'TIMEOUT';
export const INVALID_URL = 'INVALID_URL';
export const MCP_INVALID_REQUEST = 'MCP_INVALID_REQUEST';
export const MCP_METHOD_NOT_FOUND = 'MCP_METHOD_NOT_FOUND';
export const EXTRACT_INVALID_SPEC = 'EXTRACT_INVALID_SPEC';

// HTTP status mapping — used by serve.mjs to convert error codes to response status
const CODE_TO_STATUS = {
  [SSRF_BLOCKED]: 400,
  [SSRF_INVALID_SCHEME]: 400,
  [INVALID_URL]: 400,
  [EXTRACT_INVALID_SPEC]: 400,
  [MCP_INVALID_REQUEST]: -32602,
  [MCP_METHOD_NOT_FOUND]: -32601,
  [FETCH_FAILED]: 502,
  [TIER_FAILED]: 502,
  [BROWSER_FAILED]: 502,
  [TIMEOUT]: 504,
  [CRAWL_ABORTED]: 499,
  [QUALITY_LOW]: 200,
};

export class PagehaulError extends Error {
  /**
   * @param {string} code - Machine-readable code from the constants above
   * @param {string} message - Human-readable description
   * @param {object} [opts]
   * @param {boolean} [opts.isOperational=true] - true = expected failure (SSRF, timeout), false = bug
   * @param {Error} [opts.cause] - Original error for stack trace preservation
   */
  constructor(code, message, { isOperational = true, cause } = {}) {
    super(message, { cause });
    this.name = 'PagehaulError';
    this.code = code;
    this.statusCode = CODE_TO_STATUS[code] ?? 500;
    this.isOperational = isOperational;
  }

  toJSON() {
    return { name: this.name, message: this.message, code: this.code, statusCode: this.statusCode };
  }
}

/**
 * Factory — shorthand for throwing structured errors inline.
 * @param {string} code - Error code constant
 * @param {string} message - Human-readable description
 * @param {object} [opts] - Passed to PagehaulError constructor
 * @returns {PagehaulError} Always throws (return type for type inference)
 */
export function createError(code, message, opts) {
  throw new PagehaulError(code, message, opts);
}
