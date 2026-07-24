// SPDX-License-Identifier: MIT
export const SSRF_BLOCKED = 'SSRF_BLOCKED';

export class PagehaulError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, { cause }); // cause chain preserved — used by mcp-happy.test.mjs
    this.name = 'PagehaulError';
    this.code = code;
  }
}
