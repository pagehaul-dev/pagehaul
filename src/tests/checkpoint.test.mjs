// SPDX-License-Identifier: MIT
import { describe, it, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  saveCheckpoint,
  loadCheckpoint,
  hasCheckpoint,
  createCheckpointPath,
} from '../lib/checkpoint.mjs';

// ponytail: use a dir inside cwd so createCheckpointPath boundary check passes
const TMP_DIR = path.join(process.cwd(), '.test-checkpoint-tmp');
const testFiles = [];

function trackFile(filePath) {
  testFiles.push(filePath);
}

before(() => {
  fs.mkdirSync(TMP_DIR, { recursive: true });
});

after(() => {
  // Best-effort teardown. A file already removed, or a directory that still has
  // stragglers in it, must not fail the run — the assertions have already been
  // made by this point. Swallowing is the intent; saying so is what keeps it
  // from reading as an oversight.
  for (const f of testFiles) {
    try {
      fs.unlinkSync(f);
    } catch {
      // already gone, or never created
    }
  }
  try {
    fs.rmdirSync(TMP_DIR);
  } catch {
    // non-empty or already removed
  }
});

describe('saveCheckpoint / loadCheckpoint', () => {
  it('roundtrip: save then load returns identical state', () => {
    const p = path.join(TMP_DIR, 'roundtrip.json');
    trackFile(p);

    const state = {
      queue: [
        { url: 'https://a.com', depth: 0 },
        { url: 'https://b.com', depth: 1 },
      ],
      visited: ['https://a.com', 'https://b.com', 'https://c.com'],
      results: [{ url: 'https://a.com', html: '<p>a</p>', depth: 0, links: [] }],
      head: 1,
      meta: { seedUrl: 'https://a.com', maxDepth: 2, maxPages: 50 },
    };

    saveCheckpoint(p, state);
    const loaded = loadCheckpoint(p);

    // why: queue is sliced from head — only unprocessed entries saved (head=1 → [b])
    // why: head resets to 0 after save (unprocessed entries start at index 0)
    assert.deepEqual(loaded.queue, [{ url: 'https://b.com', depth: 1 }]);
    assert.deepEqual([...loaded.visited], state.visited);
    assert.deepEqual(loaded.results, state.results);
    assert.equal(loaded.head, 0);
    assert.deepEqual(loaded.meta, state.meta);
    assert.equal(loaded.version, 2);
  });

  it('atomicity: no .tmp file left behind after save', () => {
    const p = path.join(TMP_DIR, 'atomic.json');
    trackFile(p);

    saveCheckpoint(p, {
      queue: [],
      visited: [],
      results: [],
      head: 0,
    });

    assert.ok(fs.existsSync(p), 'checkpoint file exists');
    assert.ok(!fs.existsSync(p + '.tmp'), 'no .tmp residue');
  });

  it('file permissions are 0o600', () => {
    if (process.platform === 'win32') return; // 0o600 not meaningful on Windows NTFS
    const p = path.join(TMP_DIR, 'perms.json');
    trackFile(p);

    saveCheckpoint(p, {
      queue: [],
      visited: [],
      results: [],
      head: 0,
    });

    const stat = fs.statSync(p);
    const mode = (stat.mode & 0o777).toString(8);
    assert.equal(mode, '600');
  });

  it('visited is reconstructed as Set', () => {
    const p = path.join(TMP_DIR, 'set.json');
    trackFile(p);

    saveCheckpoint(p, {
      queue: ['https://x.com'],
      visited: ['https://x.com', 'https://y.com'],
      results: [],
      head: 0,
    });

    const loaded = loadCheckpoint(p);
    assert.ok(loaded.visited instanceof Set, 'visited is a Set');
    assert.equal(loaded.visited.size, 2);
  });

  it('queue stores URL strings (not objects)', () => {
    const p = path.join(TMP_DIR, 'queue-strings.json');
    trackFile(p);

    saveCheckpoint(p, {
      queue: ['https://a.com', 'https://b.com'],
      visited: ['https://a.com'],
      results: [],
      head: 0,
    });

    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(typeof raw.queue[0], 'string');
    assert.equal(typeof raw.queue[1], 'string');
  });
});

describe('loadCheckpoint edge cases', () => {
  it('returns null for missing file', () => {
    assert.equal(loadCheckpoint('/nonexistent/path.json'), null);
  });

  it('returns null for invalid JSON', () => {
    const p = path.join(TMP_DIR, 'bad-json.json');
    trackFile(p);
    fs.writeFileSync(p, '{bad json}', 'utf8');
    assert.equal(loadCheckpoint(p), null);
  });

  it('returns null for wrong version', () => {
    const p = path.join(TMP_DIR, 'wrong-version.json');
    trackFile(p);
    fs.writeFileSync(p, JSON.stringify({ version: 999, queue: [], head: 0 }), 'utf8');
    assert.equal(loadCheckpoint(p), null);
  });

  it('returns null for missing required fields', () => {
    const p = path.join(TMP_DIR, 'missing-fields.json');
    trackFile(p);
    fs.writeFileSync(p, JSON.stringify({ version: 1 }), 'utf8');
    assert.equal(loadCheckpoint(p), null);
  });
});

describe('hasCheckpoint', () => {
  it('returns true for valid checkpoint', () => {
    const p = path.join(TMP_DIR, 'has-valid.json');
    trackFile(p);
    saveCheckpoint(p, { queue: [], visited: [], results: [], head: 0 });
    assert.equal(hasCheckpoint(p), true);
  });

  it('returns false for missing file', () => {
    assert.equal(hasCheckpoint('/nonexistent/path.json'), false);
  });

  it('returns false for corrupted file', () => {
    const p = path.join(TMP_DIR, 'has-corrupt.json');
    trackFile(p);
    fs.writeFileSync(p, 'not json', 'utf8');
    assert.equal(hasCheckpoint(p), false);
  });
});

describe('createCheckpointPath', () => {
  it('deterministic: same URL produces same path', () => {
    const p1 = createCheckpointPath('https://example.com');
    const p2 = createCheckpointPath('https://example.com');
    assert.equal(p1, p2);
  });

  it('different URLs produce different paths', () => {
    const p1 = createCheckpointPath('https://a.com');
    const p2 = createCheckpointPath('https://b.com');
    assert.notEqual(p1, p2);
  });

  it('filename contains .checkpoint- prefix and .json suffix', () => {
    const p = createCheckpointPath('https://test.com');
    assert.ok(path.basename(p).startsWith('.checkpoint-'));
    assert.ok(path.basename(p).endsWith('.json'));
  });

  it('outputDir parameter controls directory', () => {
    const p = createCheckpointPath('https://test.com', TMP_DIR);
    assert.ok(p.startsWith(TMP_DIR));
  });

  it('throws for directory outside safe boundary', () => {
    assert.throws(
      () => createCheckpointPath('https://test.com', '/tmp/evil/../../etc'),
      /safe boundary/,
    );
  });
});

// ── Task 6: CLI Security Hardening ──────────────────────────────────────────
test('C7-004: saveCheckpoint caps results array at 200', () => {
  const p = path.join(TMP_DIR, 'capped-results.json');
  trackFile(p);
  const largeResults = Array.from({ length: 300 }, (_, i) => ({
    url: `https://example.com/page/${i}`,
    text: 'x'.repeat(200),
  }));
  const state = { queue: [], visited: [], results: largeResults, head: 0 };
  saveCheckpoint(p, state);
  const loaded = loadCheckpoint(p);
  assert.equal(loaded.results.length, 200, 'Results should be capped at 200');
  // Should have the LAST 200 results (most recent)
  assert.equal(loaded.results[0].url, 'https://example.com/page/100');
});

// ── Task 3: Checkpoint serialization caps + file size guard ─────────────────

test('saveCheckpoint: queue is sliced from head (only unprocessed entries saved)', () => {
  const p = path.join(TMP_DIR, 'queue-cap.json');
  trackFile(p);
  const queue = [
    { url: 'https://a.com', depth: 0 },
    { url: 'https://b.com', depth: 1 },
    { url: 'https://c.com', depth: 2 },
  ];
  saveCheckpoint(p, { queue, visited: [], results: [], head: 2 });
  const loaded = loadCheckpoint(p);
  assert.deepEqual(loaded.queue, [{ url: 'https://c.com', depth: 2 }]);
  assert.equal(loaded.head, 0, 'head resets to 0 after save (unprocessed start at index 0)');
});

test('saveCheckpoint: visited capped at last 10K entries', () => {
  const p = path.join(TMP_DIR, 'visited-cap.json');
  trackFile(p);
  const visited = Array.from({ length: 15_000 }, (_, i) => `https://page${i}.com`);
  saveCheckpoint(p, { queue: [], visited, results: [], head: 0 });
  const loaded = loadCheckpoint(p);
  assert.equal(loaded.visited.size, 10_000, 'visited capped at 10K');
  // Should keep the LAST 10K entries
  assert.ok(loaded.visited.has('https://page14999.com'), 'most recent entries preserved');
  assert.ok(!loaded.visited.has('https://page0.com'), 'oldest entries dropped');
});

test('loadCheckpoint: returns null for file >10MB', () => {
  const p = path.join(TMP_DIR, 'oversized.json');
  trackFile(p);
  // Write a file >10MB
  const bigContent = 'x'.repeat(11 * 1024 * 1024);
  fs.writeFileSync(p, bigContent, 'utf8');
  assert.equal(loadCheckpoint(p), null, 'should reject oversized file');
});
