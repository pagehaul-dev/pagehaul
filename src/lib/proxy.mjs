// SPDX-License-Identifier: MIT
// ─── PROXY ROTATION ──────────────────────────────────────────────────────────
// Round-robin proxy selection from a file or env var.
// Builds on existing --proxy single-URL support to enable per-request rotation.
// ponytail: no deps needed — just an array + counter.

import * as fs from 'fs';

/**
 * Load proxy URLs from a file (one per line) or a comma-separated string.
 * Format: http://host:port or http://user:pass@host:port
 * Lines starting with # are treated as comments.
 * @param {string} source - File path or comma-separated proxy list
 * @returns {string[]} Array of proxy URLs
 */
export function loadProxyList(source) {
  if (!source || typeof source !== 'string') return [];

  // If source looks like a file path, try reading it
  if (fs.existsSync(source)) {
    return fs
      .readFileSync(source, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  }

  // Otherwise treat as comma-separated list
  return source
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Create a round-robin proxy rotator.
 * @param {string[]} proxies - Array of proxy URLs
 * @returns {{ next: function(): string|null, count: number }} Rotator object
 */
export function createRotator(proxies) {
  if (!proxies || proxies.length === 0) return { next: () => null, count: 0 };
  let idx = 0;
  return {
    next: () => proxies[idx++ % proxies.length],
    count: proxies.length,
  };
}

/**
 * Redact credentials from a proxy URL for safe logging.
 * "http://user:pass@host:port" → "http://***:***@host:port"
 * @param {string} proxyUrl - Proxy URL that may contain credentials
 * @returns {string} Redacted URL safe for log output
 */
export function redactProxy(proxyUrl) {
  if (!proxyUrl) return 'none';
  try {
    const u = new URL(proxyUrl);
    if (u.username || u.password) {
      u.username = '***';
      u.password = '***';
      return u.href;
    }
  } catch {}
  return proxyUrl;
}