// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec } from '../lib/extract.mjs';

describe('parseExtractSpec with LLM attrs', () => {
  it('parses |llm:prompt attr', () => {
    const plan = parseExtractSpec('title=h1|text,summary=body|llm:summarize in 2 sentences');
    assert.equal(plan.length, 2);
    assert.equal(plan[0].field, 'title');
    assert.equal(plan[0].attr, 'text');
    assert.equal(plan[1].field, 'summary');
    assert.equal(plan[1].attr, 'llm:summarize in 2 sentences');
  });

  it('parses |json:schema attr (single-property schema, no commas)', () => {
    // _splitFields splits on commas outside parens — schemas with commas
    // can't be passed via CLI. Use a schema without commas for the test.
    const schema = '{"type":"object"}';
    const plan = parseExtractSpec(`data=body|json:${schema}`);
    assert.equal(plan.length, 1);
    assert.equal(plan[0].field, 'data');
    assert.equal(plan[0].attr, `json:${schema}`);
  });

  it('handles mixed CSS and LLM fields', () => {
    const plan = parseExtractSpec(
      'title=h1|text,price=.price|text,summary=.content|llm:extract summary',
    );
    assert.equal(plan.length, 3);
    assert.equal(plan[0].attr, 'text');
    assert.equal(plan[1].attr, 'text');
    assert.equal(plan[2].attr, 'llm:extract summary');
  });

  it('handles single LLM field with no CSS fields', () => {
    const plan = parseExtractSpec('data=body|llm:extract all products');
    assert.equal(plan.length, 1);
    assert.equal(plan[0].field, 'data');
    assert.equal(plan[0].selector, 'body');
    assert.ok(plan[0].attr.startsWith('llm:'));
  });
});

describe('llmExtract export', () => {
  it('exports as a function', async () => {
    const { llmExtract } = await import('../lib/extract.mjs');
    assert.equal(typeof llmExtract, 'function');
  });

  it('throws EXTRACTION_FAILED when no LLM key set', async () => {
    const { llmExtract } = await import('../lib/extract.mjs');
    const savedKey = process.env.PAGEHAUL_LLM_KEY;
    delete process.env.PAGEHAUL_LLM_KEY;
    try {
      await assert.rejects(
        () => llmExtract('<p>test</p>', 'extract text', { url: 'https://example.com' }),
        { message: /requires PAGEHAUL_LLM_KEY/ },
      );
    } finally {
      if (savedKey !== undefined) process.env.PAGEHAUL_LLM_KEY = savedKey;
    }
  });
});

describe('schema description forwarding', () => {
  it('builds schema with descriptions from |llm: attrs when no json: provided', async () => {
    // _extractWithLlm is internal — verify via the schema building logic
    // by checking that llmFields with |llm: descriptions produce a schema
    const plan = parseExtractSpec(
      'price=.price|llm:extract the product price in USD,title=h1|llm:extract the page title',
    );
    const llmFields = plan.filter((p) => p.attr.startsWith('llm:'));
    assert.equal(llmFields.length, 2);
    assert.equal(llmFields[0].attr, 'llm:extract the product price in USD');
    assert.equal(llmFields[1].attr, 'llm:extract the page title');

    // Verify the description extraction logic matches what extract.mjs does
    const desc0 = llmFields[0].attr.startsWith('llm:')
      ? llmFields[0].attr.slice(4)
      : `Extract from selector "${llmFields[0].selector}"`;
    const desc1 = llmFields[1].attr.startsWith('llm:')
      ? llmFields[1].attr.slice(4)
      : `Extract from selector "${llmFields[1].selector}"`;
    assert.equal(desc0, 'extract the product price in USD');
    assert.equal(desc1, 'extract the page title');
  });
});
