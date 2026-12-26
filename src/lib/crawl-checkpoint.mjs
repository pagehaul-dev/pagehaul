// SPDX-License-Identifier: MIT
// ─── CRAWL CHECKPOINT MANAGEMENT ─────────────────────────────────────────────
// Pure IO wrapper: builds the checkpoint payload and hands it to checkpoint.mjs.
// State lives in crawl-state.mjs — no import from crawl.mjs (cycle broken).
// Used by crawl.mjs, cli-crawl.mjs, and the SIGINT handler in scrape.mjs.

import * as fs from 'node:fs';
import * as checkpoint from './checkpoint.mjs';
import { ERROR_CODES } from './errors.mjs';
import { getWatchState } from './crawl-state.mjs';
import { createLogger } from './logger.mjs';
const log = createLogger({ module: 'crawl-checkpoint' });

// Re-export low-level checkpoint functions
export const { saveCheckpoint, loadCheckpoint, hasCheckpoint, createCheckpointPath } = checkpoint;

// Serializes concurrent async flushes so a read-merge-write cycle can't lose a
// delta to an interleaved writer (Design C, race-safe).
let _flushLock = Promise.resolve();
async function _flushSerial(fn) {
  const next = _flushLock.then(() => fn());
  _flushLock = next.catch(() => {});
  return next;
}

// Read the on-disk checkpoint purely as a merge source.
//   ENOENT      -> null   (fresh start, nothing to merge)
//   corrupt JSON-> throws (fail-closed: original bytes preserved, never overwritten)
//   other IO    -> throws (EACCES, EISDIR, ... propagate)
//   valid       -> { results, seedUrl }
async function _loadExistingForMerge(cpPath) {
  let raw;
  try {
    raw = await fs.promises.readFile(cpPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    const err = new Error('Corrupt checkpoint JSON — refusing to merge; original bytes preserved');
    err.code = ERROR_CODES.CRAWL_CHECKPOINT_CORRUPT;
    throw err;
  }
  if (!data || data.version !== checkpoint.CHECKPOINT_VERSION || !Array.isArray(data.results))
    return null;
  return { results: data.results, seedUrl: data.meta?.seedUrl };
}

// Merge the unflushed delta into the on-disk results, dedup by url (delta wins),
// leaving existing records untouched when the delta is empty.
// Map preserves insertion order: delete+set on refresh moves entries to the tail,
// and eviction drops from the head (oldest first) so fresh delta entries survive.
export function _mergeResults(existingResults, deltaResults) {
  const byUrl = new Map();
  for (const r of existingResults || []) if (r && r.url) byUrl.set(r.url, r);
  for (const r of deltaResults || []) {
    if (r && r.url) {
      byUrl.delete(r.url); // move refreshed entries to tail (insertion order)
      byUrl.set(r.url, r); // delta (newer) wins
    }
  }
  // Evict oldest entries first so fresh delta entries survive the cap.
  while (byUrl.size > checkpoint.MAX_CHECKPOINT_RESULTS) {
    byUrl.delete(byUrl.keys().next().value);
  }
  return [...byUrl.values()];
}

/**
 * Persist one crawl checkpoint payload. Single payload shape shared by the
 * memory-pressure flush, interval save, final save, throw path, and SIGINT save.
 * @param {string} cpPath - checkpoint file path
 * @param {object[]} frontier - heap array of {url, depth, retries, score}
 * @param {Set<string>} visited - normalized visited URLs
 * @param {object[]} results - accumulated page results
 * @param {string} seedUrl - crawl seed
 * @param {number} maxDepth - depth cap
 * @param {number} maxPages - page cap
 * @param {number} pagesFetched - pages fetched so far
 * @returns {Promise<void>}
 */
export async function writeCrawlCheckpoint(
  cpPath,
  frontier,
  visited,
  results,
  seedUrl,
  maxDepth,
  maxPages,
  pagesFetched,
) {
  await _flushSerial(async () => {
    // Design C: read-existing + merge-only-delta, so a flush that cleared the
    // live `results` array (results.length = 0) never wipes earlier flushed
    // results on disk, and an empty post-clear flush preserves them.
    const existing = await _loadExistingForMerge(cpPath);
    let mergedResults = results;
    if (existing) {
      if (existing.seedUrl !== seedUrl) {
        // Crawl-identity mismatch: isolate/reset cleanly — do not merge foreign
        // records; write only the current crawl's results.
        mergedResults = results;
      } else if (results.length === 0) {
        // Empty-flush safety: preserve existing on-disk results (never wipe to []).
        mergedResults = existing.results;
      } else {
        mergedResults = _mergeResults(existing.results, results);
      }
    }
    // Cap happens inside saveCheckpoint (before JSON.stringify) to protect the
    // 2.7 GB heap; mergedResults is passed through and re-capped idempotently.
    await saveCheckpoint(cpPath, {
      queue: frontier.map((q) => ({
        url: q.url,
        depth: q.depth,
        retries: q.retries || 0,
        score: q.score ?? 0,
      })),
      visited: [...visited],
      results: mergedResults,
      head: 0,
      meta: { seedUrl, maxDepth, maxPages, pagesFetched },
      pagesFetched,
    });
  });
}

/**
 * Save active checkpoint for pause/resume (SIGINT handler).
 * Reads the shared _watchState from crawl-state.mjs and saves via saveCheckpoint.
 * @returns {Promise<boolean>} true if saved, false if no active crawl
 */
export async function saveActiveCheckpoint() {
  const watchState = getWatchState();
  if (!watchState._active || !watchState.checkpoint || !watchState.cpPath) return false;
  if (!watchState.frontier || !watchState.visited) return false;

  await writeCrawlCheckpoint(
    watchState.cpPath,
    watchState.frontier,
    watchState.visited,
    watchState.results || [],
    watchState.seedUrl,
    watchState.maxDepth,
    watchState.maxPages,
    watchState.pagesFetched,
  );
  log(`[crawl] Checkpoint saved: ${watchState.cpPath}`);
  return true;
}
