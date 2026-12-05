// SPDX-License-Identifier: MIT
// ─── CRAWL CHECKPOINT MANAGEMENT ─────────────────────────────────────────────
// Pure IO wrapper: builds the checkpoint payload and hands it to checkpoint.mjs.
// State lives in crawl-state.mjs — no import from crawl.mjs (cycle broken).
// Used by crawl.mjs, cli-crawl.mjs, and the SIGINT handler in scrape.mjs.

import * as checkpoint from './checkpoint.mjs';
import { getWatchState } from './crawl-state.mjs';
import { createLogger } from './logger.mjs';
const log = createLogger({ module: 'crawl-checkpoint' });

// Re-export low-level checkpoint functions
export const { saveCheckpoint, loadCheckpoint, hasCheckpoint, createCheckpointPath } = checkpoint;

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
  await saveCheckpoint(cpPath, {
    queue: frontier.map((q) => ({
      url: q.url,
      depth: q.depth,
      retries: q.retries || 0,
      score: q.score ?? 0,
    })),
    visited: [...visited],
    results,
    head: 0,
    meta: { seedUrl, maxDepth, maxPages, pagesFetched },
    pagesFetched,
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
