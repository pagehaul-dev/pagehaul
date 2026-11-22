// SPDX-License-Identifier: MIT
// why: FUZZ-051 — parseScrapeQuery accepts a 100K-char URL with no length cap,
// enabling URL-length DoS and potential buffer/proxy issues. Pin: URLs over
// MAX_SCRAPE_URL_LENGTH (8192) are rejected with URL_TOO_LONG before scrapeUrl
// is called. No mock.module — real parseScrapeQuery behavior is the contract.
// Scope boundary: cap lives at the HTTP entry point only; scrapeUrl itself is
// unchanged (verified separately).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseScrapeQuery } from '../lib/serve-handlers.mjs';

const MAX_SCRAPE_URL_LENGTH = 8192;

describe('parseScrapeQuery rejects URLs over 8KB (FUZZ-051)', () => {
  const base = 'http://example.com/';

  it('rejects a URL just over the cap with URL_TOO_LONG', async () => {
    const tooLong = base + 'a'.repeat(MAX_SCRAPE_URL_LENGTH - base.length + 1);
    await assert.rejects(
      parseScrapeQuery({ url: tooLong }),
      (err) => err.code === 'URL_TOO_LONG',
      `URL ${tooLong.length} chars must throw URL_TOO_LONG`,
    );
  });

  it('rejects a 100K-char URL with URL_TOO_LONG', async () => {
    const hundredK = base + 'a'.repeat(100_000 - base.length);
    await assert.rejects(
      parseScrapeQuery({ url: hundredK }),
      (err) => err.code === 'URL_TOO_LONG',
      '100K-char URL must throw URL_TOO_LONG',
    );
  });

  it('error message contains redacted URL, not raw', async () => {
    const queryParam = 'tok=SECRET123';
    const tooLong = base + 'a'.repeat(MAX_SCRAPE_URL_LENGTH - base.length + 1) + `?${queryParam}`;
    let err;
    try {
      await parseScrapeQuery({ url: tooLong });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'should have thrown');
    assert.equal(err.code, 'URL_TOO_LONG');
    // why: redacted URL — the secret token must not appear raw in the message
    assert.notEqual(err.message.includes(queryParam), true, 'secret must be redacted');
  });

  it('accepts a URL exactly at the cap', async () => {
    const atCap = base + 'a'.repeat(MAX_SCRAPE_URL_LENGTH - base.length);
    const result = await parseScrapeQuery({ url: atCap });
    assert.equal(result.url, atCap);
  });

  it('accepts a URL under the cap', async () => {
    const underCap = base + 'a'.repeat(MAX_SCRAPE_URL_LENGTH - base.length - 1);
    const result = await parseScrapeQuery({ url: underCap });
    assert.equal(result.url, underCap);
  });

  it('still rejects invalid schemes', async () => {
    await assert.rejects(
      parseScrapeQuery({ url: 'ftp://example.com/' }),
      (err) => err.code === 'INVALID_URL',
      'ftp scheme must still throw INVALID_URL',
    );
  });
});
