// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VALID_FORMATS } from '../lib/constants.mjs';
import { formatOutput } from '../lib/format.mjs';

describe('JSONL format', () => {
  it('jsonl is in VALID_FORMATS', () => {
    assert.ok(VALID_FORMATS.includes('jsonl'), 'jsonl should be a valid format');
  });

  it('formatOutput with jsonl returns JSON string', async () => {
    const html = '<html><head><title>Test</title></head><body><p>Hello world</p></body></html>';
    const result = await formatOutput(html, 'https://example.com', 'jsonl');
    // jsonl maps to formatJson — should be valid JSON
    const parsed = JSON.parse(result);
    assert.ok(parsed.title || parsed.content, 'result should have title or content field');
  });

  it('formatOutput with jsonl produces same output as json', async () => {
    const html = '<html><head><title>Test</title></head><body><p>Hello world</p></body></html>';
    const jsonResult = await formatOutput(html, 'https://example.com', 'json');
    const jsonlResult = await formatOutput(html, 'https://example.com', 'jsonl');
    assert.equal(
      jsonlResult,
      jsonResult,
      'jsonl and json should produce identical output for single page',
    );
  });

  it('formatOutput with jsonl and selector works', async () => {
    const html = '<html><body><article><h1>Title</h1><p>Content</p></article></body></html>';
    const result = await formatOutput(html, 'https://example.com', 'jsonl', {
      selector: 'article',
    });
    const parsed = JSON.parse(result);
    assert.ok(parsed, 'should produce valid JSON');
  });
});
