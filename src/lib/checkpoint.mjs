// SPDX-License-Identifier: MIT
// ─── CHECKPOINT/RESUME FOR LONG-RUNNING CRAWLS ──────────────────────────────
// Serializes BFS crawl state (queue, visited, results, head pointer) to disk.
// On restart, crawl resumes from checkpoint instead of starting over.
// Checkpoint path is deterministic (SHA256 of seed URL) — same URL → same file.

import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createLogger } from './logger.mjs';
import { validatePath } from './ssrf.mjs';

const _log = createLogger({ module: 'checkpoint' });

// SEC-066: v2 stores depth alongside URL in queue (v1 lost depth on resume)
export const CHECKPOINT_VERSION = 2;
// why: cap at 200 results — prevents unbounded checkpoint file growth during long crawls.
// .slice(-200) keeps the N most recent results (crawl order), discarding the oldest.
export const MAX_CHECKPOINT_RESULTS = 200;
// why: cap visited to last 10K entries — 60K+ visited URLs serializes to 20MB+ JSON.
// .slice(-10_000) keeps the most recent entries for resume dedup.
const MAX_CHECKPOINT_VISITED = 10_000;
// why: reject checkpoint files >10MB on load — prevents OOM on `readFileSync` + `JSON.parse`.
// A 10MB checkpoint is already 3x normal size (corrupted or from pre-cap saves).
const MAX_CHECKPOINT_FILE_SIZE = 10 * 1024 * 1024;
// why: cap serialized queue — prevents 30MB+ checkpoint JSON from 60K+ frontier URLs.
const MAX_CHECKPOINT_QUEUE = 20_000;

// Synchronous sleep used by the safe-rename retry backoff. Atomics.wait on a
// SharedArrayBuffer blocks the current thread without starting a timer, so it
// cannot keep the Node event loop alive (unlike setTimeout-based backoff).
function _syncSleep(ms) {
  const i32 = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(i32, 0, 0, ms);
}

// Atomically rename tmp -> dest with bounded retries for transient locks
// (EPERM/EBUSY/EACCES, common on Windows when antivirus or indexers hold a
// handle). Retries up to `max` times with linear backoff (20ms * attempt).
// On final failure removes the orphaned temp file (ENOENT-safe) and rethrows
// the original error. Injectable (f, wait) for deterministic unit tests.
export function _safeRenameSync(src, dest, max = 5, f = fs, wait = _syncSleep) {
  let lastErr;
  for (let attempt = 0; attempt < max; attempt++) {
    try {
      f.renameSync(src, dest);
      return; // success — temp file moved into place
    } catch (err) {
      lastErr = err;
      const code = err && err.code;
      const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      if (!retryable || attempt === max - 1) {
        // Non-retryable or retries exhausted: clean up the orphaned temp file
        // (ENOENT-safe — it may already be gone) and rethrow the original error.
        try {
          f.unlinkSync(src);
        } catch {
          /* temp already removed or inaccessible — ignore */
        }
        throw lastErr;
      }
      wait(20 * (attempt + 1));
    }
  }
}

// ─── SAVE ────────────────────────────────────────────────────────────────────

/**
 * Atomically write crawl state to checkpoint file.
 * Writes to .tmp first, then renames — prevents corruption on crash.
 * @param {string} checkpointPath - Absolute path to checkpoint file
 * @param {object} state - Crawl state to persist
 * @param {string[]} state.queue - BFS queue (normalized URLs)
 * @param {string[]} state.visited - Visited URLs (serialized from Set)
 * @param {object[]} state.results - Crawled page results
 * @param {number} state.head - Current BFS head pointer
 * @param {object} [state.meta] - Optional metadata (seedUrl, maxDepth, etc.)
 */
export function saveCheckpoint(checkpointPath, state) {
  // M2: validate checkpoint path against traversal (defense-in-depth)
  try {
    checkpointPath = validatePath(checkpointPath);
  } catch {
    // Invalid path (traversal, outside safe boundary) — throw to caller
    const err = new Error('Invalid checkpoint path');
    err.code = 'PATH_TRAVERSAL';
    throw err;
  }
  // why: cap queue to unprocessed entries only (slice from head) — saves ~60% on large crawls.
  // why: cap visited to last 10K — prevents 20MB+ JSON from 50K+ visited URLs.
  const data = {
    version: CHECKPOINT_VERSION,
    queue: state.queue.slice(state.head, state.head + MAX_CHECKPOINT_QUEUE),
    visited: (state.visited || []).slice(-MAX_CHECKPOINT_VISITED),
    results: (state.results || []).slice(-MAX_CHECKPOINT_RESULTS),
    head: 0,
    meta: { ...state.meta, pagesFetched: state.pagesFetched },
  };
  let json = JSON.stringify(data);
  // why: if serialized JSON exceeds file cap, truncate queue further and retry
  // NOTE: Buffer.byteLength is NOT re-verified after truncation — best effort;
  // a second overshoot is accepted rather than silently dropping data.
  if (Buffer.byteLength(json, 'utf8') > MAX_CHECKPOINT_FILE_SIZE) {
    data.queue = data.queue.slice(0, 5000);
    json = JSON.stringify(data);
  }
  // SEC: randomUUID temp name defeats symlink TOCTOU — unpredictable, no EEXIST race.
  // openSync('wx') fails if path is a symlink; no 'w' fallback (symlink attack surface).
  const tmpPath = checkpointPath + '.' + randomUUID() + '.tmp';
  // 0o600 POSIX bits are meaningless on Windows NTFS — skip the mode there.
  const fd = fs.openSync(tmpPath, 'wx', process.platform === 'win32' ? 0o666 : 0o600);
  try {
    fs.writeSync(fd, json, undefined, undefined, 0);
  } finally {
    fs.closeSync(fd);
  }
  _safeRenameSync(tmpPath, checkpointPath);
}

// ─── LOAD ────────────────────────────────────────────────────────────────────

/**
 * Load crawl state from checkpoint file.
 * @param {string} checkpointPath - Path to checkpoint file
 * @returns {object|null} Parsed state with visited as Set, or null if no valid checkpoint
 */
export function loadCheckpoint(checkpointPath) {
  // Fail closed on symlinks BEFORE validatePath canonicalizes the path:
  // canonicalize uses realpathSync.native, which resolves symlinks, so reject
  // the caller-supplied path itself. lstatSync covers Windows (no O_NOFOLLOW)
  // as well as POSIX; ENOENT = no checkpoint yet → null.
  try {
    if (fs.lstatSync(checkpointPath).isSymbolicLink()) return null;
  } catch {
    return null;
  }
  // M2: validate checkpoint path against traversal
  try {
    checkpointPath = validatePath(checkpointPath);
  } catch {
    // Invalid path (traversal, outside safe boundary) → treat as no checkpoint
    return null;
  }
  // why: open with O_NOFOLLOW (POSIX) so a symlink planted at the path fails
  // atomically in the kernel (ELOOP) instead of being followed — closes the
  // check-then-act (validatePath → readFileSync) TOCTOU window. fstatSync(fd)
  // verifies what was opened is a regular file; ENOENT stays "no checkpoint".
  let fd;
  let raw;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    fd = fs.openSync(checkpointPath, flags);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_CHECKPOINT_FILE_SIZE) {
      _log.warn(
        `file too large: ${stat.size} bytes (max ${MAX_CHECKPOINT_FILE_SIZE}) — ${checkpointPath}`,
      );
      return null;
    }
    raw = fs.readFileSync(fd, 'utf8');
  } catch (err) {
    // ENOENT = no checkpoint yet (normal). ELOOP = symlink on POSIX (fail closed).
    if (err.code === 'ENOENT' || err.code === 'ELOOP') return null;
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.version !== CHECKPOINT_VERSION) return null;
  if (!Array.isArray(data.queue) || typeof data.head !== 'number' || !Number.isFinite(data.head))
    return null;
  // why: guard against corrupted checkpoints — results could be null/string, visited
  // could be a string (new Set("abc") → {"a","b","c"}) which silently corrupts BFS state
  if (!Array.isArray(data.results)) data.results = [];
  if (!Array.isArray(data.visited)) data.visited = [];

  // Reconstruct visited from string[] back to Set<string>
  return {
    ...data,
    visited: new Set(data.visited),
  };
}

// ─── HAS ─────────────────────────────────────────────────────────────────────

/**
 * Quick check: does a valid checkpoint exist at this path?
 * @param {string} checkpointPath - Path to checkpoint file
 * @returns {boolean}
 */
export function hasCheckpoint(checkpointPath) {
  // M2: validate checkpoint path against traversal
  try {
    checkpointPath = validatePath(checkpointPath);
  } catch {
    // Invalid path (traversal, outside safe boundary) → treat as no checkpoint
    return false;
  }
  return loadCheckpoint(checkpointPath) !== null;
}

// ─── CREATE PATH ─────────────────────────────────────────────────────────────

/**
 * Generate deterministic checkpoint path from seed URL.
 * Same seed URL always produces the same path — enables resume.
 * @param {string} seedUrl - The crawl seed URL
 * @param {string} outputDir - Directory for checkpoint files (default: cwd)
 * @returns {string} Absolute path to checkpoint file
 */
export function createCheckpointPath(seedUrl, outputDir) {
  const dir = outputDir || process.cwd();
  const realDir = validatePath(dir);
  const hash = createHash('sha256').update(seedUrl).digest('hex').slice(0, 12);
  return path.join(realDir, `.checkpoint-${hash}.json`);
}
