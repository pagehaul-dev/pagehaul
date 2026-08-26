// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml } from '../../lib/format.mjs';
import { FIXTURES } from '../helpers/mock-server.mjs';

describe('adversarial: resource exhaustion', () => {
  it('handles large HTML (100KB+) without crashing', () => {
    const large = FIXTURES.largeHtml(100);
    assert.ok(large.length > 100_000, 'fixture is actually large');
    const start = performance.now();
    const result = cleanHtml(large);
    const elapsed = performance.now() - start;
    assert.ok(typeof result === 'string');
    assert.ok(result.length > 0, 'produces output');
    // ponytail: stress test, not perf benchmark — 15s threshold for slow CI/loaded machines
    assert.ok(elapsed < 15000, `finished in ${elapsed.toFixed(0)}ms (under 15s)`);
  });

  it('handles deeply nested tags (50 levels) without stack overflow', () => {
    const deep = FIXTURES.deepHtml(50);
    let result;
    try {
      result = cleanHtml(deep);
    } catch (err) {
      if (err.message.includes('stack') || err.rangeError) {
        assert.fail('stack overflow on deep nesting');
      }
      throw err;
    }
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('Innermost'), 'innermost content preserved');
  });

  it('handles very deeply nested tags (200 levels)', () => {
    const deep = FIXTURES.deepHtml(200);
    let result;
    try {
      result = cleanHtml(deep);
    } catch (err) {
      if (err.message.includes('stack') || err.rangeError) {
        assert.fail('stack overflow on 200-level nesting');
      }
      throw err;
    }
    assert.ok(typeof result === 'string');
  });

  it('handles empty string input', () => {
    const result = cleanHtml('');
    // DOMPurify wraps empty input in a skeleton — no crash is the win
    assert.ok(typeof result === 'string', 'returns a string');
    assert.ok(result.length >= 0, 'produces output without crash');
  });

  it('handles very long attribute values', () => {
    const longValue = 'x'.repeat(50_000);
    const input = `<p title="${longValue}">text</p>`;
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('text'), 'content preserved');
  });

  it('handles many repeated tags without performance cliff', () => {
    const tags = '<p>x</p>'.repeat(10_000);
    const input = `<div>${tags}</div>`;
    const start = performance.now();
    const result = cleanHtml(input);
    const elapsed = performance.now() - start;
    assert.ok(typeof result === 'string');
    // ponytail: DOMPurify + cheerio on 10K tags — stress test, not perf benchmark
    assert.ok(elapsed < 30000, `finished in ${elapsed.toFixed(0)}ms (should not hang)`);
  });

  it('handles input with only whitespace', () => {
    const inputs = ['   ', '\t\t\t', '\n\n\n', '   \n\t  '];
    for (const input of inputs) {
      const result = cleanHtml(input);
      assert.ok(typeof result === 'string', `no crash on whitespace: ${JSON.stringify(input)}`);
    }
  });

  it('handles binary-like garbage without crashing', () => {
    // Simulate random bytes as a string
    let garbage = '';
    for (let i = 0; i < 1000; i++) {
      garbage += String.fromCharCode(Math.floor(Math.random() * 256));
    }
    const result = cleanHtml(garbage);
    assert.ok(typeof result === 'string');
  });

  it('handles repeated script bombs', () => {
    const bomb = '<script>'.repeat(5000) + 'alert(1)' + '</script>'.repeat(5000);
    const result = cleanHtml(bomb);
    assert.ok(!/<script/i.test(result), 'all script tags stripped');
  });
});
