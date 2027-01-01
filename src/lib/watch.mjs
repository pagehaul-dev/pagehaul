// SPDX-License-Identifier: MIT
// why: monitor/watch mode — hash-based content change detection with optional diff
// Consumed by: CLI watch subcommand, MCP watch tool, HTTP /watch endpoint

import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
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
// One-time signal handlers for watchLoop. process.on() ignores the `once`
// option, so use process.once() and guard against re-installing on repeated
// watchLoop calls (INC-04 / INC-21: listener accumulation).
let _watchSignalInstalled = false;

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
 * The hash key incorporates format, selector and tenantId so that the same URL
 * watched with different scoping gets its own hash file (no cross-tenant or
 * cross-selector collision). Single-argument callers keep the url-only key.
 * @param {string} url
 * @param {object} [opts]
 * @param {string} [opts.format]
 * @param {string} [opts.selector]
 * @param {string} [opts.tenantId]
 * @returns {string}
 */
function _hashFilePath(url, { format, selector, tenantId } = {}) {
  // url-only callers keep the legacy hash key — existing hash files stay valid.
  if (format === undefined && selector === undefined && tenantId === undefined) {
    return join(watchHashDir(), `${createHash('sha256').update(url).digest('hex')}.json`);
  }
  // Fixed labeled slots: JSON.stringify([url, format, selector, tenantId]) with
  // null for absent fields prevents cross-field collisions (format:'foo' vs
  // selector:'foo' both used to hash to url\0foo) and embedded-\0 escapes.
  // JSON.stringify serializes non-string values properly — no [object Object]
  // coercion from String(value).
  return join(
    watchHashDir(),
    `${createHash('sha256')
      .update(JSON.stringify([url, format ?? null, selector ?? null, tenantId ?? null]))
      .digest('hex')}.json`,
  );
}

/**
 * Load previous hash and content for a URL.
 * @param {string} url
 * @returns {Promise<{hash: string, content: string} | null>}
 */
async function loadPreviousHash(url, opts = {}) {
  try {
    const raw = await readFile(_hashFilePath(url, opts), 'utf-8');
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
async function saveHash(url, hash, content, opts = {}) {
  const dir = watchHashDir(); // already validatePath'd by watchHashDir
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = _hashFilePath(url, opts);
  validatePath(target);
  // Unique temp file per write so concurrent saveHash calls never share a
  // `.tmp` path (rename race / interleaved writes corrupt the target).
  const tmp = target + `.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify({ hash, content }), { mode: 0o600 });
    await renameWithRetry(tmp, target);
  } catch (err) {
    // Clean up the orphaned temp file before rethrowing so a failed write
    // (disk full, permission error, etc.) never leaves a stray .tmp behind.
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

/**
 * Rename with bounded retries for transient Windows NTFS errors.
 * On Windows, concurrent rename(tmp, target) onto the same destination can
 * throw EPERM / EBUSY / EACCES (NTFS file locking). Retry up to 5 times with
 * short backoff before giving up.
 * @param {string} src
 * @param {string} dest
 * @param {number} [maxAttempts]
 * @param {number} [baseDelayMs]
 */
async function renameWithRetry(src, dest, maxAttempts = 5, baseDelayMs = 20) {
  let lastErr;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      if (err.code !== 'EPERM' && err.code !== 'EBUSY' && err.code !== 'EACCES') {
        throw err;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, baseDelayMs * (attempt + 1)));
      }
    }
  }
  throw lastErr;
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
  const previous = await loadPreviousHash(url, { format, selector, tenantId });
  const result = {
    changed: previous !== null && previous.hash !== hash,
    hash,
    previousHash: previous?.hash ?? null,
    timestamp: new Date().toISOString(),
  };
  if (result.changed && previous?.content) {
    result.diff = computeDiff(previous.content, content);
  }
  await saveHash(url, hash, content, { format, selector, tenantId });
  return result;
}

/**
 * CLI watch loop — polls at interval until SIGINT.
 * @param {string} url
 * @param {object} opts - { interval, format, selector, timeout }
 */
export async function watchLoop(url, opts = {}) {
  const {
    interval = WATCH_INTERVAL_DEFAULT,
    format,
    selector,
    timeout,
    tier,
    proxy,
    signal,
  } = opts;

  // An already-aborted signal means stop before any work.
  if (signal?.aborted) return;

  let resolveSignal;
  const signalPromise = new Promise((resolve) => {
    resolveSignal = resolve;
  });
  let cleaned = false;
  let installedHere = false;
  const cleanup = () => {
    if (cleaned) return; // idempotent — safe to run twice (try/finally + signal)
    cleaned = true;
    clearInterval(timer);
    process.off('SIGINT', cleanup);
    process.off('SIGTERM', cleanup);
    process.off('SIGHUP', cleanup);
    if (signal) signal.removeEventListener('abort', cleanup);
    if (installedHere) _watchSignalInstalled = false; // don't clear another call's flag
    try {
      logError('[watch] stopped');
    } catch {
      /* logger must never block cleanup */
    }
    resolveSignal(); // always runs, even if the logger throws
  };

  let inFlight = false;
  const check = async () => {
    if (inFlight) return; // guard against concurrent checks from a short interval
    inFlight = true;
    try {
      if (signal?.aborted) return;
      const result = await watchUrl(url, { format, selector, timeout, tier, proxy, signal });
      const status = result.changed ? 'CHANGED' : 'unchanged';
      try {
        logError(`[watch] ${result.timestamp} — ${status} (${result.hash.slice(0, 8)})`);
      } catch {
        /* logger failure must not break the loop */
      }
      if (result.changed) {
        console.log(JSON.stringify(result, null, 2));
      }
    } catch (err) {
      try {
        logError(`[watch] error: ${redactUrlsInText(err.message)}`);
      } catch {
        /* logger failure must not break the loop */
      }
    } finally {
      inFlight = false;
    }
  };
  const timer = setInterval(check, interval);

  // Register signal handlers before we log "monitoring" and become observable,
  // so a signal arriving during startup is caught and cleaned up instead of
  // killing the process with the default action (exit code null, no CLEAN_EXIT).
  if (!_watchSignalInstalled) {
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);
    process.once('SIGHUP', cleanup);
    installedHere = true;
    _watchSignalInstalled = true;
  }
  if (signal) signal.addEventListener('abort', cleanup, { once: true });

  // The logger must never prevent the loop from starting.
  try {
    logError(`[watch] monitoring ${redactUrl(url)} every ${interval / 1000}s (Ctrl+C to stop)`);
  } catch {
    /* logger failure must not block startup */
  }

  try {
    await check();
    await signalPromise;
  } finally {
    cleanup();
  }
}

export { WATCH_INTERVAL_DEFAULT, computeDiff, saveHash, watchHashDir };
