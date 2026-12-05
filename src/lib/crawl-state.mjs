// SPDX-License-Identifier: MIT
// ─── SHARED CRAWL STATE ───────────────────────────────────────────────────────
// The mutable _watchState lifted out of crawl.mjs so both crawl.mjs and
// crawl-checkpoint.mjs can reach it without a circular import. The SIGINT
// handler in scrape.mjs saves a checkpoint mid-crawl through this object.

/** @type {{ frontier: object[]|null, visited: Set|null, results: object[]|null, seedUrl: string|null, cpPath: string|null, checkpoint: boolean, checkpointInterval: number, maxDepth: number, maxPages: number, pagesFetched: number, _active: boolean }} */
const _watchState = {
  frontier: null,
  visited: null,
  results: null,
  seedUrl: null,
  cpPath: null,
  checkpoint: false,
  checkpointInterval: 10,
  maxDepth: 2,
  maxPages: 50,
  pagesFetched: 0,
  _active: false,
};

/**
 * Get current crawl state for SIGINT checkpoint save.
 * Returns the shared mutable _watchState — caller must check _active before saving.
 */
export function getWatchState() {
  return _watchState;
}
