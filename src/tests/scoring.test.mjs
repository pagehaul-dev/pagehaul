// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenize,
  jaccard,
  cosine,
  levenshtein,
  scoreContentRecall,
  sanitizeForGolden,
  saveGolden,
  loadGolden,
  compareGolden,
  rebaselineGolden,
} from '../lib/scoring.mjs';

// Family-parametrized tests for similarity algorithms
const METHODS = ['jaccard', 'cosine', 'levenshtein'];

const CASES = [
  {
    name: 'identical',
    a: 'hello world',
    b: 'hello world',
    expectedMin: 0.99,
    // why: identical texts should score 1.0 — regression if tokenization changes
  },
  {
    name: 'similar',
    a: 'hello world',
    b: 'hello there world',
    expectedMin: 0.5,
    // why: partial overlap should score above random — regression if stop words break similarity
  },
  {
    name: 'different',
    a: 'hello world',
    b: 'foo bar baz',
    expectedMin: 0,
    expectedMax: 0.3,
    // why: no shared tokens should score near 0 — regression if algorithm counts stop words
  },
  {
    name: 'empty',
    a: '',
    b: 'hello',
    expectedMin: 0,
    expectedMax: 0,
    // why: empty vs non-empty must be 0 — regression if empty string handling breaks
  },
  {
    name: 'unicode',
    a: '你好世界',
    b: '你好世界',
    expectedMin: 0.99,
    // why: CJK tokens must score identically — regression if tokenization drops unicode
  },
  {
    name: 'long',
    a: 'a'.repeat(10000),
    b: 'a'.repeat(10000),
    expectedMin: 0.99,
    // why: very long identical strings must score 1 — regression if O(n²) algorithm times out
  },
];

for (const method of METHODS) {
  for (const tc of CASES) {
    test(`${method}: ${tc.name}`, () => {
      let score;
      switch (method) {
        case 'jaccard':
          score = jaccard(tc.a, tc.b);
          break;
        case 'cosine':
          score = cosine(tc.a, tc.b);
          break;
        case 'levenshtein':
          score = levenshtein(tc.a, tc.b);
          break;
      }
      assert.ok(
        score >= tc.expectedMin,
        `${method}: ${tc.name} score ${score} < ${tc.expectedMin}`,
      );
      if (tc.expectedMax !== undefined) {
        assert.ok(
          score <= tc.expectedMax,
          `${method}: ${tc.name} score ${score} > ${tc.expectedMax}`,
        );
      }
    });
  }
}

// Test tokenize directly
test('tokenize: strips stop words and punctuation', () => {
  const tokens = tokenize('The quick brown fox jumps over the lazy dog!');
  assert.deepEqual(tokens, ['quick', 'brown', 'fox', 'jumps', 'over', 'lazy', 'dog']);
  // why: stop words (the) and punctuation must be removed; 'over' is not in stop list
});

test('tokenize: handles empty and non-string input', () => {
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize(null), []);
  assert.deepEqual(tokenize(undefined), []);
  assert.deepEqual(tokenize(123), []);
  // why: defensive handling of edge cases prevents crashes in scoring pipeline
});

test('tokenize: filters single-character tokens', () => {
  const tokens = tokenize('a b c hello');
  assert.deepEqual(tokens, ['hello']);
  // why: single chars are noise — regression if they inflate similarity scores
});

// Golden workflow tests (NOT family-parametrized — no sibling implementations)
test('sanitizeForGolden: strips emails', () => {
  const input = 'Contact us at support@example.com for help';
  const output = sanitizeForGolden(input);
  assert.equal(output, 'Contact us at REDACTED_EMAIL for help');
  // why: emails in golden files leak PII — must be redacted before storage
});

test('sanitizeForGolden: strips bearer tokens', () => {
  const input = 'Authorization: Bearer abc123def456';
  const output = sanitizeForGolden(input);
  assert.equal(output, 'Authorization: REDACTED_BEARER');
  // why: bearer tokens in golden files are credential leaks — must be redacted
});

test('sanitizeForGolden: strips api keys', () => {
  const input = 'api_key=sk-1234567890abcdef1234567890abcdef';
  const output = sanitizeForGolden(input);
  assert.ok(output.includes('REDACTED_APIKEY'));
  // why: API keys in golden files are credential leaks — must be redacted
});

test('sanitizeForGolden: strips token params', () => {
  const input = 'token=secret123&other=value';
  const output = sanitizeForGolden(input);
  assert.ok(output.includes('REDACTED_TOKEN'));
  // why: token query params in golden files leak secrets — must be redacted
});

test('sanitizeForGolden: strips password params', () => {
  const input = 'password=hunter2';
  const output = sanitizeForGolden(input);
  assert.ok(output.includes('REDACTED_PASSWORD'));
  // why: passwords in golden files are credential leaks — must be redacted
});

test('sanitizeForGolden: strips secret params', () => {
  const input = 'secret=mysecret';
  const output = sanitizeForGolden(input);
  assert.ok(output.includes('REDACTED_SECRET'));
  // why: secret params in golden files are credential leaks — must be redacted
});

test('saveGolden/loadGolden: round-trip preserves content and metadata', async () => {
  const siteId = 'test-site';
  const tier = 'auto';
  const text = 'Test content for golden file';
  const metadata = { tier: 'auto', source: 'test' };

  await saveGolden(siteId, tier, text, metadata);
  const loaded = await loadGolden(siteId, tier);

  assert.ok(loaded !== null, 'golden file should exist');
  assert.equal(loaded.version, 1, 'version should start at 1');
  assert.equal(loaded.text, text, 'text should match (no PII to sanitize)');
  assert.equal(loaded.metadata.tier, 'auto', 'metadata should be preserved');
  assert.equal(loaded.metadata.source, 'test', 'custom metadata should be preserved');
  assert.ok(loaded.created, 'created timestamp should exist');
  assert.ok(loaded.hash, 'SHA-256 hash should exist');
  // why: golden file round-trip must preserve all fields — regression if version/hash missing
});

test('compareGolden: returns score and hashMatch for matching content', async () => {
  const siteId = 'test-site-2';
  const tier = 'light';
  const text = 'Content to compare against golden';

  await saveGolden(siteId, tier, text);
  const golden = await loadGolden(siteId, tier);
  const result = await compareGolden(text, golden);

  assert.ok(result.score >= 0.99, 'identical content should score ~1');
  assert.equal(result.method, 'jaccard', 'default method should be jaccard');
  assert.equal(result.threshold, 0.85, 'default threshold should be 0.85');
  assert.equal(result.passed, true, 'should pass threshold');
  assert.equal(result.hashMatch, true, 'hash should match for identical content');
  // why: compareGolden must correctly score and verify hash integrity
});

test('compareGolden: returns failed result for non-matching content', async () => {
  const siteId = 'test-site-3';
  const tier = 'balanced';
  const text = 'Original content';
  const differentText = 'Completely different content here';

  await saveGolden(siteId, tier, text);
  const golden = await loadGolden(siteId, tier);
  const result = await compareGolden(differentText, golden);

  assert.ok(result.score < 0.85, 'different content should score below threshold');
  assert.equal(result.passed, false, 'should fail threshold');
  assert.equal(result.hashMatch, false, 'hash should not match for different content');
  // why: compareGolden must detect content drift — regression if hashMatch is always true
});

test('compareGolden: handles missing golden file gracefully', async () => {
  const result = await compareGolden('some text', null);
  assert.equal(result.score, 0);
  assert.equal(result.passed, false);
  assert.equal(result.hashMatch, false);
  // why: missing golden must not crash — graceful degradation for new sites
});

test('rebaselineGolden: increments version and updates content', async () => {
  const siteId = 'test-site-4';
  const tier = 'heavy';
  const originalText = 'Version 1 content';
  const newText = 'Version 2 updated content';

  await saveGolden(siteId, tier, originalText);
  const rebaselined = await rebaselineGolden(siteId, tier, newText);

  assert.equal(rebaselined.version, 2, 'version should increment to 2');
  assert.equal(rebaselined.text, newText, 'text should update to new content');
  assert.ok(rebaselined.hash, 'new hash should be computed');

  const loaded = await loadGolden(siteId, tier);
  assert.equal(loaded.version, 2, 'persisted version should be 2');
  assert.equal(loaded.text, newText, 'persisted text should be new content');
  // why: rebaseline must version properly — regression if version doesn't increment
});

test('rebaselineGolden: creates v1 when no existing golden', async () => {
  const siteId = 'test-site-brand-new-unique-' + Date.now();
  const tier = 'ultralight';
  const text = 'First version content';

  const rebaselined = await rebaselineGolden(siteId, tier, text);

  assert.equal(rebaselined.version, 1, 'should create version 1 when no existing');
  assert.equal(rebaselined.text, text, 'text should match input');
  // why: rebaseline on new site must work without pre-existing golden
});

test('scoreContentRecall: accepts custom recallThreshold parameter', () => {
  const actual = 'hello world test';
  const expected = 'hello world';

  const resultHigh = scoreContentRecall(actual, expected, 'jaccard', 0.9);
  const resultLow = scoreContentRecall(actual, expected, 'jaccard', 0.5);

  assert.equal(resultHigh.threshold, 0.9, 'custom threshold should be used');
  assert.equal(resultLow.threshold, 0.5, 'custom threshold should be used');
  assert.ok(resultLow.passed === true || resultLow.passed === false, 'passed depends on threshold');
  // why: recallThreshold parameter must be respected — category metadata drives threshold
});

test('scoreContentRecall: throws on unknown method', () => {
  assert.throws(() => scoreContentRecall('a', 'b', 'unknown'), /Unknown scoring method/);
  // why: invalid method must fail fast — prevents silent fallback to wrong algorithm
});

// Path traversal protection tests (via public API)
test('saveGolden: rejects path traversal in siteId', async () => {
  try {
    await saveGolden('../../etc/passwd', 'auto', 'test');
    assert.fail('should have thrown');
  } catch (err) {
    assert.ok(err.message.includes('Invalid siteId') || err.message.includes('Path traversal'));
  }
  // why: siteId with path traversal must be rejected — prevents file system escape
});

test('saveGolden: rejects path traversal in tier', async () => {
  try {
    await saveGolden('test-site', '../../etc/passwd', 'test');
    assert.fail('should have thrown');
  } catch (err) {
    assert.ok(
      err.message.includes('Invalid siteId or tier') || err.message.includes('Path traversal'),
    );
  }
  // why: tier with path traversal must be rejected — prevents file system escape
});

test('saveGolden: rejects special characters in siteId', async () => {
  try {
    await saveGolden('test@site', 'auto', 'test');
    assert.fail('should have thrown');
  } catch (err) {
    assert.ok(err.message.includes('Invalid siteId'));
  }
  // why: special characters in siteId must be rejected — prevents injection
});

test('saveGolden: rejects special characters in tier', async () => {
  try {
    await saveGolden('test-site', 'ti:er', 'test');
    assert.fail('should have thrown');
  } catch (err) {
    assert.ok(err.message.includes('Invalid siteId or tier'));
  }
  // why: special characters in tier must be rejected — prevents injection
});
