// SPDX-License-Identifier: MIT
// why: monitor/watch mode — hash-based content change detection with optional diff
// Consumed by: CLI watch subcommand, MCP watch tool, HTTP /watch endpoint

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { scrapeUrl } from './scrape.mjs';
import { redactUrl, redactUrlsInText } from './ssrf.mjs';
import { normalizeTimeout } from './constants.mjs';
import { logError } from './cli-utils.mjs';

// M3: lazy accessor — honors PAGEHAUL_WATCH_HASH_DIR env var (was dead, v4 campaign)
const WATCH_HASH_DIR_DEFAULT = join(homedir(), '.pagehaul', 'watch');
const watchHashDir = () => process.env.PAGEHAUL_WATCH_HASH_DIR || WATCH_HASH_DIR_DEFAULT;
const WATCH_INTERVAL_DEFAULT = 300_000; // 5 minutes

/**
 * Compute a simple line diff between two strings.
 * Returns an array of { type: 'added'|'removed'|'context', line } objects.
 * Ponytail: naive O(n*m) diff — sufficient for content monitoring, not a merge tool.
 */
function computeDiff(oldContent, newContent) {
  // why: strip trailing newline — split('\n') adds phantom empty string
  const oldLines = oldContent.replace(/\n$/, '').split('\n');
  const newLines = newContent.replace(/\n$/, '').split('\n');
  const diffs = [];
  const maxLen = Math.max(oldLines.length, newLines.length);

  // Simple line-by-line comparison (not Myers — good enough for change detection)
  for (let i = 0; i < maxLen; i++) {
    if (i >= oldLines.length) {
      diffs.push({ type: 'added', line: newLines[i] });
    } else if (i >= newLines.length) {
      diffs.push({ type: 'removed', line: oldLines[i] });
    } else if (oldLines[i] !== newLines[i]) {
      diffs.push({ type: 'removed', line: oldLines[i] });
      diffs.push({ type: 'added', line: newLines[i] });
    }
  }
  return diffs;
}

/**
 * Path to the hash file for a given URL.
 * @param {string} url
 * @returns {string}
 */
function _hashFilePath(url) {
  const key = createHash('sha256').update(url).digest('hex');
  return join(watchHashDir(), `${key}.json`);
}

/**
 * Load previous hash and content for a URL.
 * @param {string} url
 * @returns {Promise<{hash: string, content: string} | null>}
 */
async function loadPreviousHash(url) {
  try {
    const raw = await readFile(_hashFilePath(url), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null; // first check or corrupted file
  }
}

/**
 * Save hash and content for a URL.
 * @param {string} url
 * @param {string} hash
 * @param {string} content
 */
async function saveHash(url, hash, content) {
  await mkdir(watchHashDir(), { recursive: true });
  const tmp = _hashFilePath(url) + '.tmp';
  await writeFile(tmp, JSON.stringify({ hash, content }), 'utf-8');
  await rename(tmp, _hashFilePath(url));
}

/**
 * Single-shot check: scrape a URL, compare hash, return result.
 * MCP tool calls this once per invocation — no loop.
 * @param {string} url
 * @param {object} [opts]
 * @param {string} [opts.format] - Output format (default: markdown)
 * @param {string} [opts.selector] - CSS selector to scope content
 * @param {number} [opts.timeout] - Request timeout in ms
 * @param {string} [opts.tenantId] - Tenant ID for multi-tenant domain intelligence
 * @returns {Promise<{changed: boolean, hash: string, previousHash: string|null, timestamp: string, diff?: Array}>}
 */
export async function watchUrl(url, opts = {}) {
  const { format = 'markdown', selector, timeout, tier = 'auto', proxy, tenantId } = opts;
  const { content } = await scrapeUrl(url, tier, format, {
    selector,
    proxy,
    _jar: new Map(),
    skipThrottle: true,
    timeout: normalizeTimeout(timeout),
    tenantId,
  });
  const hash = createHash('sha256').update(content).digest('hex');
  const previous = await loadPreviousHash(url);
  const result = {
    changed: previous !== null && previous.hash !== hash,
    hash,
    previousHash: previous?.hash ?? null,
    timestamp: new Date().toISOString(),
  };
  if (result.changed && previous?.content) {
    result.diff = computeDiff(previous.content, content);
  }
  await saveHash(url, hash, content);
  return result;
}

/**
 * CLI watch loop — polls at interval until SIGINT.
 * @param {string} url
 * @param {object} opts - { interval, format, selector, timeout }
 */
export async function watchLoop(url, opts = {}) {
  const { interval = WATCH_INTERVAL_DEFAULT, format, selector, timeout, tier, proxy } = opts;
  logError(`[watch] monitoring ${redactUrl(url)} every ${interval / 1000}s (Ctrl+C to stop)`);
  const check = async () => {
    try {
      const result = await watchUrl(url, { format, selector, timeout, tier, proxy });
      const status = result.changed ? 'CHANGED' : 'unchanged';
      logError(`[watch] ${result.timestamp} — ${status} (${result.hash.slice(0, 8)})`);
      if (result.changed) {
        console.log(JSON.stringify(result, null, 2));
      }
    } catch (err) {
      logError(`[watch] error: ${redactUrlsInText(err.message)}`);
    }
  };
  await check();
  const timer = setInterval(check, interval);
  // ponytail: keep alive — timer cleaned up on any termination signal
  await new Promise((resolve) => {
    const cleanup = () => {
      clearInterval(timer);
      logError('[watch] stopped');
      resolve();
    };
    process.on('SIGINT', cleanup, { once: true });
    process.on('SIGTERM', cleanup, { once: true });
    process.on('SIGHUP', cleanup, { once: true });
  });
}

// why M2: export both the lazy function and a string snapshot for backward compat.
// External consumers that joined paths onto WATCH_HASH_DIR need a string, not a function.
// The function is the source of truth; the string is resolved at import time.
const WATCH_HASH_DIR_VALUE = watchHashDir();
export {
  WATCH_HASH_DIR_VALUE as WATCH_HASH_DIR,
  watchHashDir,
  WATCH_INTERVAL_DEFAULT,
  computeDiff,
  saveHash,
};
