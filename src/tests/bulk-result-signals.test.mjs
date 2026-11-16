// SPDX-License-Identifier: MIT
// why: bulkScrape reduced each scrapeUrl result to `content` alone, so two things a consumer
// needs to know were silently dropped: that extraction had degraded to the cheerio fallback, and
// that the payload had been cut at 10MB. The in-band prose markers stay (raw-text consumers read
// them), but a machine consumer reading the JSON needs the same facts as fields.
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mockLib } from './helpers/module-mock.mjs';
import { MAX_HTTP_BODY_SIZE } from '../lib/constants.mjs';

describe('bulk results carry degradation and truncation signals', () => {
  let bulkScrape;
  const mockState = { scrapeUrl: async () => ({ content: 'ok' }) };

  before(async () => {
    await mockLib('ssrf.mjs', {
      validateUrl: async () => true,
      redactUrl: (u) => u,
      redactUrlsInText: (t) => t,
    });
    await mockLib('logger.mjs', { sanitizeForLog: (t) => t });
    await mockLib('scrape.mjs', { scrapeUrl: (...args) => mockState.scrapeUrl(...args) });

    const mod = await import('../lib/bulk.mjs');
    bulkScrape = mod.bulkScrape;
  });

  after(() => {
    mock.restoreAll();
  });

  async function withScrape(impl, testFn) {
    const original = mockState.scrapeUrl;
    mockState.scrapeUrl = impl;
    try {
      await testFn();
    } finally {
      mockState.scrapeUrl = original;
    }
  }

  // The family: both signals are optional booleans, present only when true, so a consumer can
  // treat presence as the fact. Absence is asserted too — a field that is always `false` reads
  // as "checked and fine" when the backend never checked anything.
  const cases = [
    {
      name: 'degraded',
      upstream: { content: 'body', degraded: true },
      field: 'degraded',
    },
    {
      name: 'truncated',
      upstream: { content: 'x'.repeat(MAX_HTTP_BODY_SIZE + 10) },
      field: 'truncated',
    },
  ];

  for (const { name, upstream, field } of cases) {
    it(`sets ${name} on the result when the upstream scrape reports it`, async () => {
      await withScrape(
        async () => upstream,
        async () => {
          const { results } = await bulkScrape(['https://example.com/a'], { format: 'markdown' });
          assert.equal(results[0].ok, true);
          assert.equal(results[0][field], true, `${field} must survive into the bulk result`);
        },
      );
    });

    it(`omits ${name} on an ordinary result`, async () => {
      await withScrape(
        async () => ({ content: 'body' }),
        async () => {
          const { results } = await bulkScrape(['https://example.com/a'], { format: 'markdown' });
          assert.ok(!(field in results[0]), `${field} must be absent when the fact is false`);
        },
      );
    });
  }

  // The 10MB cut keeps its prose marker: an LLM reading `content` has no other way to learn it.
  it('keeps the in-band truncation marker alongside the flag', async () => {
    await withScrape(
      async () => ({ content: 'x'.repeat(MAX_HTTP_BODY_SIZE + 10) }),
      async () => {
        const { results } = await bulkScrape(['https://example.com/a'], { format: 'markdown' });
        assert.match(results[0].content, /\[TRUNCATED: content exceeded 10MB\]$/);
        assert.equal(results[0].truncated, true);
      },
    );
  });
});
