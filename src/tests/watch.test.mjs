// SPDX-License-Identifier: MIT
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { WATCH_HASH_DIR, WATCH_INTERVAL_DEFAULT, computeDiff } from '../lib/watch.mjs';
import { VALID_FORMATS } from '../lib/constants.mjs';

describe('watch module', () => {
  const testHashDir = join(homedir(), '.pagehaul', 'watch', '__test__');

  beforeEach(async () => {
    await mkdir(testHashDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(testHashDir, { recursive: true, force: true });
  });

  describe('computeDiff', () => {
    it('returns empty array for identical content', () => {
      const diffs = computeDiff('hello\nworld', 'hello\nworld');
      assert.equal(diffs.length, 0);
    });

    it('detects added lines', () => {
      const diffs = computeDiff('hello', 'hello\nworld');
      assert.equal(diffs.length, 1);
      assert.equal(diffs[0].type, 'added');
      assert.equal(diffs[0].line, 'world');
    });

    it('detects removed lines', () => {
      const diffs = computeDiff('hello\nworld', 'hello');
      assert.equal(diffs.length, 1);
      assert.equal(diffs[0].type, 'removed');
      assert.equal(diffs[0].line, 'world');
    });

    it('detects changed lines', () => {
      const diffs = computeDiff('old\nkeep', 'new\nkeep');
      assert.equal(diffs.length, 2);
      assert.equal(diffs[0].type, 'removed');
      assert.equal(diffs[0].line, 'old');
      assert.equal(diffs[1].type, 'added');
      assert.equal(diffs[1].line, 'new');
    });

    it('handles empty content', () => {
      const diffs = computeDiff('', '');
      assert.equal(diffs.length, 0);
    });

    it('handles empty old content (all added)', () => {
      const diffs = computeDiff('', 'a\nb');
      assert.equal(diffs.length, 3);
      assert.equal(diffs[0].type, 'removed');
      assert.equal(diffs[0].line, '');
      assert.equal(diffs[1].type, 'added');
      assert.equal(diffs[1].line, 'a');
      assert.equal(diffs[2].type, 'added');
      assert.equal(diffs[2].line, 'b');
    });
  });

  describe('WATCH_INTERVAL_DEFAULT', () => {
    it('is 5 minutes', () => {
      assert.equal(WATCH_INTERVAL_DEFAULT, 300_000);
    });
  });

  describe('watch URL hash persistence', () => {
    it('watch.mjs exports are usable', async () => {
      const { watchUrl } = await import('../lib/watch.mjs');
      assert.equal(typeof watchUrl, 'function');
    });
  });

  describe('jsonl in VALID_FORMATS', () => {
    it('jsonl is still valid', () => {
      assert.ok(VALID_FORMATS.includes('jsonl'));
    });
  });
});
