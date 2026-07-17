// SPDX-License-Identifier: MIT
// ─── CHECKPOINT/RESUME FOR LONG-RUNNING CRAWLS ──────────────────────────────
// Serializes BFS crawl state (queue, visited, results, head pointer) to disk.
// On restart, crawl resumes from checkpoint instead of starting over.
// Checkpoint path is deterministic (SHA256 of seed URL) — same URL → same file.

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

const CHECKPOINT_VERSION = 1;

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
  const data = {
    version: CHECKPOINT_VERSION,
    queue: state.queue,
    visited: state.visited,
    results: state.results,
    head: state.head,
    meta: state.meta || {},
  };
  const json = JSON.stringify(data);
  const tmpPath = checkpointPath + '.tmp';
  fs.writeFileSync(tmpPath, json, { mode: 0o600, encoding: 'utf8' });
  fs.renameSync(tmpPath, checkpointPath);
}

// ─── LOAD ────────────────────────────────────────────────────────────────────

/**
 * Load crawl state from checkpoint file.
 * @param {string} checkpointPath - Path to checkpoint file
 * @returns {object|null} Parsed state with visited as Set, or null if no valid checkpoint
 */
export function loadCheckpoint(checkpointPath) {
  let raw;
  try {
    raw = fs.readFileSync(checkpointPath, 'utf8');
  } catch {
    return null;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.version !== CHECKPOINT_VERSION) return null;
  if (!Array.isArray(data.queue) || typeof data.head !== 'number') return null;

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
  let raw;
  try {
    raw = fs.readFileSync(checkpointPath, 'utf8');
  } catch {
    return false;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return false;
  }
  return (
    data &&
    data.version === CHECKPOINT_VERSION &&
    Array.isArray(data.queue) &&
    typeof data.head === 'number'
  );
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
  // Path traversal guard — match scrape.mjs lines 198-207 pattern
  const resolvedDir = path.resolve(dir);
  let realDir;
  try {
    realDir = fs.realpathSync(resolvedDir);
  } catch {
    realDir = resolvedDir;
  }
  const cwd = process.cwd() + path.sep;
  const home = os.homedir() + path.sep;
  if (
    !realDir.startsWith(cwd) &&
    realDir !== cwd.slice(0, -1) &&
    !realDir.startsWith(home) &&
    realDir !== home.slice(0, -1)
  ) {
    throw new Error(`Checkpoint directory outside safe boundary: ${dir}`);
  }
  const hash = createHash('sha256').update(seedUrl).digest('hex').slice(0, 12);
  return path.join(realDir, `.checkpoint-${hash}.json`);
}
