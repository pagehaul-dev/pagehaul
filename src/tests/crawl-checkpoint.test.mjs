// SPDX-License-Identifier: MIT
// Design C regression pins for writeCrawlCheckpoint (read-existing + merge-only-delta).
// These prove the memory-pressure flush (results.length = 0 after flush) can never
// wipe earlier flushed results on disk.
import { describe, it, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { writeCrawlCheckpoint, loadCheckpoint, _mergeResults } from '../lib/crawl-checkpoint.mjs';
import { ERROR_CODES } from '../lib/errors.mjs';
import { _safeRenameSync, MAX_CHECKPOINT_RESULTS } from '../lib/checkpoint.mjs';

const TMP_DIR = path.join(process.cwd(), '.test-crawl-checkpoint-tmp');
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
      /* already gone, or never created */
    }
  }
  try {
    fs.rmdirSync(TMP_DIR);
  } catch {
    /* non-empty or already removed */
  }
});

const seedUrl = 'https://example.com/crawl';
const r1 = { url: 'https://example.com/1', html: '<p>one</p>', depth: 0, links: [] };
const r2 = { url: 'https://example.com/2', html: '<p>two</p>', depth: 0, links: [] };
const r3 = { url: 'https://example.com/3', html: '<p>three</p>', depth: 0, links: [] };

function resultsOf(p) {
  const loaded = loadCheckpoint(p);
  assert.ok(loaded, 'checkpoint should be loadable');
  return loaded.results;
}

describe('writeCrawlCheckpoint — Design C merge', () => {
  it('flush N then empty delta preserves earlier results (no wipe to [])', async () => {
    const p = path.join(TMP_DIR, 'wipe-protection.json');
    trackFile(p);

    await writeCrawlCheckpoint(p, [], new Set(), [r1, r2], seedUrl, 2, 50, 2);
    assert.deepEqual(resultsOf(p), [r1, r2], 'first flush persists N results');

    // Post-clear flush with delta = [] must NOT wipe earlier results.
    await writeCrawlCheckpoint(p, [], new Set(), [], seedUrl, 2, 50, 2);
    assert.deepEqual(resultsOf(p), [r1, r2], 'empty flush preserves earlier results');

    // A later flush with new results merges without dupes or wipe.
    await writeCrawlCheckpoint(p, [], new Set(), [r3], seedUrl, 2, 50, 3);
    assert.deepEqual(resultsOf(p), [r1, r2, r3], 'merge keeps earlier + new results');
  });

  it('results are capped at MAX_CHECKPOINT_RESULTS after merge', async () => {
    const p = path.join(TMP_DIR, 'cap.json');
    trackFile(p);

    const many = Array.from({ length: 250 }, (_, i) => ({
      url: `https://example.com/page/${i}`,
      html: `<p>${i}</p>`,
      depth: 0,
      links: [],
    }));
    await writeCrawlCheckpoint(p, [], new Set(), many, seedUrl, 2, 50, 250);
    const loaded = loadCheckpoint(p);
    assert.equal(loaded.results.length, 200, 'capped at MAX_CHECKPOINT_RESULTS');
    // Keeps the most recent 200.
    assert.equal(loaded.results[0].url, 'https://example.com/page/50');
    assert.equal(loaded.results[199].url, 'https://example.com/page/249');
  });

  it('_mergeResults evicts oldest entries when merged size exceeds cap', () => {
    const delta = Array.from({ length: MAX_CHECKPOINT_RESULTS + 1 }, (_, i) => ({
      url: `https://example.com/page/${i}`,
      html: `<p>${i}</p>`,
      depth: 0,
      links: [],
    }));
    const merged = _mergeResults([], delta);
    assert.equal(merged.length, MAX_CHECKPOINT_RESULTS, `map bounded at ${MAX_CHECKPOINT_RESULTS}`);
    // Oldest entry (page/0) evicted first.
    assert.ok(!merged.some((r) => r.url === 'https://example.com/page/0'), 'oldest entry evicted');
    // Newest entry (page/200) retained.
    assert.ok(
      merged.some((r) => r.url === `https://example.com/page/${MAX_CHECKPOINT_RESULTS}`),
      'newest entry retained',
    );
  });

  it('corrupt JSON fails closed and leaves original bytes untouched', async () => {
    const p = path.join(TMP_DIR, 'corrupt.json');
    trackFile(p);
    fs.writeFileSync(p, '{not valid json', 'utf8');

    await assert.rejects(
      () => writeCrawlCheckpoint(p, [], new Set(), [r1], seedUrl, 2, 50, 1),
      (err) => err.code === ERROR_CODES.CRAWL_CHECKPOINT_CORRUPT,
      'corrupt checkpoint must throw ERROR_CODES.CRAWL_CHECKPOINT_CORRUPT, never silently fall back to []',
    );
    assert.equal(
      fs.readFileSync(p, 'utf8'),
      '{not valid json',
      'original corrupt bytes preserved on disk (never overwritten)',
    );
  });

  it('crawl-identity mismatch does not merge unrelated crawl records', async () => {
    const p = path.join(TMP_DIR, 'mismatch.json');
    trackFile(p);

    await writeCrawlCheckpoint(p, [], new Set(), [r1], 'https://a.com', 2, 50, 1);
    // Different crawl seed reusing the same path: reset cleanly, no merge.
    await writeCrawlCheckpoint(p, [], new Set(), [r3], 'https://b.com', 2, 50, 1);
    const loaded = loadCheckpoint(p);
    assert.deepEqual(loaded.results, [r3], 'foreign records not merged into new crawl');
    assert.equal(loaded.meta.seedUrl, 'https://b.com');
  });

  it('ENOENT starts fresh; non-ENOENT IO error propagates', async () => {
    const p = path.join(TMP_DIR, 'does-not-exist.json');
    trackFile(p);
    // No existing checkpoint — fresh start, no throw.
    await writeCrawlCheckpoint(p, [], new Set(), [r1], seedUrl, 2, 50, 1);
    assert.deepEqual(resultsOf(p), [r1]);

    // A directory as cpPath → readFile throws EISDIR, must propagate.
    await assert.rejects(
      () => writeCrawlCheckpoint(TMP_DIR, [], new Set(), [r1], seedUrl, 2, 50, 1),
      /EISDIR/,
      'non-ENOENT IO error (EISDIR) must propagate',
    );
  });

  // ─── _safeRenameSync (checkpoint.mjs) ──────────────────────────────────

  it('safeRenameSync retries transient EPERM then succeeds', () => {
    let calls = 0;
    const f = {
      renameSync: () => {
        calls++;
        if (calls < 3) {
          const e = new Error('lock');
          e.code = 'EPERM';
          throw e;
        }
      },
      unlinkSync: () => {},
    };
    let waitCalls = 0;
    const wait = () => {
      waitCalls++;
    };
    assert.doesNotThrow(
      () => _safeRenameSync('src.tmp', 'dest.json', 5, f, wait),
      'should not throw once rename succeeds after retries',
    );
    assert.equal(calls, 3, 'renamed on the third attempt after two EPERM retries');
    assert.equal(waitCalls, 2, 'backoff waited after the first two failed attempts');
  });

  it('safeRenameSync cleans up tmp and rethrows on final transient failure', () => {
    const f = {
      renameSync: mock.fn(() => {
        const e = new Error('busy');
        e.code = 'EBUSY';
        throw e;
      }),
      unlinkSync: mock.fn(),
    };
    const wait = mock.fn();
    assert.throws(
      () => _safeRenameSync('src.tmp', 'dest.json', 3, f, wait),
      /busy/,
      'rethrows the original error after exhausting retries',
    );
    assert.equal(f.renameSync.mock.callCount(), 3, 'renameSync called 3 times (max retries)');
    assert.equal(wait.mock.callCount(), 2, 'wait called 2 times (after first two failures)');
    assert.equal(
      f.unlinkSync.mock.callCount(),
      1,
      'removes the orphaned temp file on final failure',
    );
    assert.equal(
      f.unlinkSync.mock.calls[0].arguments[0],
      'src.tmp',
      'unlink targets the temp source path',
    );
  });

  it('safeRenameSync does not retry non-retryable errors (ENOENT)', () => {
    const f = {
      renameSync: () => {
        const e = new Error('missing');
        e.code = 'ENOENT';
        throw e;
      },
      unlinkSync: mock.fn(),
    };
    const wait = () => {};
    assert.throws(
      () => _safeRenameSync('src.tmp', 'dest.json', 5, f, wait),
      /missing/,
      'rethrows non-retryable ENOENT immediately without retrying',
    );
    assert.equal(
      f.unlinkSync.mock.callCount(),
      1,
      'attempts ENOENT-safe cleanup even for non-retryable errors',
    );
  });
});
