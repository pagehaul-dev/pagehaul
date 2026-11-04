// SPDX-License-Identifier: MIT
// ─── CRAWL CHECKPOINT MANAGEMENT ────────────────────────────────────────────────
// Thin wrapper around checkpoint.mjs + crawl-specific active checkpoint logic.
// Used by crawl.mjs and cli-handlers.mjs.

import * as checkpoint from './checkpoint.mjs';
import { getWatchState } from './crawl.mjs';
import { createLogger } from './logger.mjs';
const log = createLogger({ module: 'crawl-checkpoint' });

// Re-export low-level checkpoint functions
export const { saveCheckpoint, loadCheckpoint, hasCheckpoint, createCheckpointPath } = checkpoint;

/**
 * Save active checkpoint for pause/resume (SIGINT handler).
 * Reads from global _watchState in crawl.mjs and saves via saveCheckpoint.
 * @returns {Promise<boolean>} true if saved, false if no active crawl
 */
export async function saveActiveCheckpoint() {
  const watchState = getWatchState();
  if (!watchState._active || !watchState.checkpoint || !watchState.cpPath) return false;
  if (!watchState.frontier || !watchState.visited) return false;

  await saveCheckpoint(watchState.cpPath, {
    queue: watchState.frontier.map((q) => ({
      url: q.url,
      depth: q.depth,
      retries: q.retries || 0,
      score: q.score ?? 0,
    })),
    visited: [...watchState.visited],
    results: watchState.results || [],
    head: 0,
    meta: {
      seedUrl: watchState.seedUrl,
      maxDepth: watchState.maxDepth,
      maxPages: watchState.maxPages,
      pagesFetched: watchState.pagesFetched,
    },
    pagesFetched: watchState.pagesFetched,
  });
  log(`[crawl] Checkpoint saved: ${watchState.cpPath}`);
  return true;
}
