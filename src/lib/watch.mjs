// SPDX-License-Identifier: MIT
// why: monitor/watch mode — hash-based content change detection with optional diff
// Consumed by: CLI watch subcommand, MCP watch tool, HTTP /watch endpoint

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import * as os from 'node:os';
import { scrapeUrl } from './scrape.mjs';
import { validatePath, redactUrl, redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, PATH_TRAVERSAL } from './errors.mjs';
import { normalizeTimeout } from './constants.mjs';
import { logError } from './cli-utils.mjs';

// M3: lazy accessor — honors PAGEHAUL_WATCH_HASH_DIR env var (was dead, v4 campaign)
const WATCH_HASH_DIR_DEFAULT = join(os.homedir(), '.pagehaul', 'watch');
const watchHashDir = () => {
  const dir = process.env.PAGEHAUL_WATCH_HASH_DIR || WATCH_HASH_DIR_DEFAULT;
  // Reject traversal patterns in the raw dir string — even if they resolve
  // within an allowed boundary, '..' segments are a traversal attempt.
  if (dir.split(sep).includes('..')) {
    throw new PagehaulError(PATH_TRAVERSAL, 'Path rejected — traversal segments');
  }
  try {
    return validatePath(dir);
  } catch (err) {
    // validatePath requires existing parents (realpathSync). On first run,
    // ~/.pagehaul doesn't exist yet — saveHash creates it lazily via mkdir.
    // Boundary-check the resolved path without requiring existence; the dir
    // doesn't exist yet so there's nothing to symlink-attack.
    if (
      err.code === 'PATH_TRAVERSAL' &&
      err.message === 'Path rejected — cannot resolve, broken symlink or permission denied'
    ) {
      // Reject traversal patterns in the raw dir string — the lenient boundary
      // check exists only for first-run (non-existent dir), not for ../ attacks.
      // '../../../etc/pagehaul' resolves under home but is still a traversal.
      if (dir.split(sep).includes('..')) {
        throw err;
      }
      const resolved = resolve(dir);
      const home = os.homedir();
      const cwd = process.cwd();
      const tmp = os.tmpdir();
      const inBoundary =
        resolved.startsWith(home + sep) ||
        resolved === home ||
        resolved.startsWith(cwd + sep) ||
        resolved === cwd ||
        (tmp !== '/' &&
          tmp !== cwd &&
          tmp !== home &&
          (resolved.startsWith(tmp + sep) || resolved === tmp));
      if (inBoundary) return resolved;
    }
    throw err;
  }
};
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
  const dir = watchHashDir(); // already validatePath'd by watchHashDir
  await mkdir(dir, { recursive: true });
  const target = _hashFilePath(url);
  validatePath(target);
  const tmp = target + '.tmp';
  await writeFile(tmp, JSON.stringify({ hash, content }), 'utf-8');
  await rename(tmp, target);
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
 * @param {AbortSignal} [opts.signal] - AbortSignal for cancellation
 * @returns {Promise<{changed: boolean, hash: string, previousHash: string|null, timestamp: string, diff?: Array}>}
 */
export async function watchUrl(url, opts = {}) {
  const { format = 'markdown', selector, timeout, tier = 'auto', proxy, tenantId, signal } = opts;
  const { content } = await scrapeUrl(url, tier, format, {
    selector,
    proxy,
    _jar: new Map(), // bounded: per-check cookie jar, GC'd after operation
    skipThrottle: true,
    timeout: normalizeTimeout(timeout),
    tenantId,
    signal,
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

export { WATCH_INTERVAL_DEFAULT, computeDiff, saveHash, watchHashDir };
