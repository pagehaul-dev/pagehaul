// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getWatchState } from '../lib/crawl.mjs';
import { saveActiveCheckpoint, loadCheckpoint } from '../lib/crawl-checkpoint.mjs';

const TMP_DIR = path.join(process.cwd(), '.test-pause-resume-tmp');
const testFiles = [];

function trackFile(filePath) {
  testFiles.push(filePath);
}

before(() => {
  fs.mkdirSync(TMP_DIR, { recursive: true });
});

after(() => {
  for (const f of testFiles) {
    try {
      fs.unlinkSync(f);
    } catch {
      /* cleanup non-fatal */
    }
  }
  try {
    fs.rmdirSync(TMP_DIR);
  } catch {
    /* cleanup non-fatal */
  }
});

describe('getWatchState', () => {
  it('returns shared state object with expected shape', () => {
    const state = getWatchState();
    assert.ok(typeof state === 'object');
    assert.ok('_active' in state);
    assert.ok('frontier' in state);
    assert.ok('visited' in state);
    assert.ok('results' in state);
    assert.ok('seedUrl' in state);
    assert.ok('cpPath' in state);
    assert.ok('checkpoint' in state);
    assert.ok('pagesFetched' in state);
  });
});

describe('saveActiveCheckpoint', () => {
  it('returns false when no crawl is active', async () => {
    // Ensure _active is false (default state)
    const state = getWatchState();
    state._active = false;
    assert.equal(await saveActiveCheckpoint(), false);
  });

  it('returns false when checkpoint is disabled', async () => {
    const state = getWatchState();
    state._active = true;
    state.checkpoint = false;
    state.cpPath = path.join(TMP_DIR, 'test-cp.json');
    assert.equal(await saveActiveCheckpoint(), false);
    // Cleanup
    state._active = false;
    state.checkpoint = false;
    state.cpPath = null;
  });

  it('returns false when cpPath is null', async () => {
    const state = getWatchState();
    state._active = true;
    state.checkpoint = true;
    state.cpPath = null;
    assert.equal(await saveActiveCheckpoint(), false);
    // Cleanup
    state._active = false;
    state.checkpoint = false;
  });

  it('saves checkpoint and returns true when crawl is active with checkpoint enabled', async () => {
    const cpPath = path.join(TMP_DIR, 'active-crawl.json');
    trackFile(cpPath);

    const state = getWatchState();
    state._active = true;
    state.checkpoint = true;
    state.cpPath = cpPath;
    state.seedUrl = 'https://example.com';
    state.maxDepth = 2;
    state.maxPages = 50;
    state.checkpointInterval = 10;
    state.pagesFetched = 5;
    state.frontier = [
      { url: 'https://example.com/page1', depth: 1, retries: 0, score: 0.5 },
      { url: 'https://example.com/page2', depth: 1, retries: 0, score: 0.3 },
    ];
    state.visited = new Set(['https://example.com', 'https://example.com/page1']);
    state.results = [{ url: 'https://example.com', html: '<p>home</p>', depth: 0, links: [] }];

    const result = await saveActiveCheckpoint();
    assert.equal(result, true);

    // Verify checkpoint file was written and can be loaded
    const loaded = loadCheckpoint(cpPath);
    assert.ok(loaded !== null);
    assert.ok(Array.isArray(loaded.queue));
    assert.ok(loaded.visited instanceof Set);
    assert.ok(Array.isArray(loaded.results));
    // pagesFetched flows through _saveCheckpointState which puts it inside meta
    assert.equal(loaded.meta?.pagesFetched, 5);

    // Cleanup
    state._active = false;
    state.checkpoint = false;
    state.cpPath = null;
    state.frontier = null;
    state.visited = null;
    state.results = null;
  });
});
