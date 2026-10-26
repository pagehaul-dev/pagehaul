// SPDX-License-Identifier: MIT
// FL-06: Pin test for bulk error contract — error strings must be sanitized
// (control chars + ANSI stripped) AND URLs redacted.
// FL-08: Error strings must be prefixed with [CODE] (PagehaulError.code or
// transport error code like ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
// Module: src/lib/bulk.mjs — bulkScrape per-URL error shaping
// Behaviour: every error string in results[].error passes through
// sanitizeForLog(redactUrlsInText(...)) so terminal injection and credential
// leakage are both prevented. Family pin: one case per validation push site
// + deadline push + catch site.

import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PagehaulError, DNS_LOOKUP_FAILED, FETCH_FAILED } from '../lib/errors.mjs';
import { mockLib } from './helpers/module-mock.mjs';

describe('bulk error contract — FL-06 sanitizeForLog + redactUrlsInText', () => {
  let bulkScrape;

  // Shared mock state - functions that can be swapped per test
  const mockState = {
    ssrfValidateUrl: async (_url) => true,
    scrapeUrl: async (url, _tier, _format, _opts) => ({ content: 'test content', finalUrl: url }),
  };

  before(async () => {
    // Mock ssrf.mjs with configurable validateUrl
    await mockLib('ssrf.mjs', {
      validateUrl: async (url) => mockState.ssrfValidateUrl(url),
      redactUrl: (u) => u.replace(/https?:\/\/[^/]+/, '[REDACTED]'),
      redactUrlsInText: (msg) => msg.replace(/https?:\/\/[^\s]+/g, '[REDACTED]'),
      validatePath: (_p) => true,
      resolveAndPin: async (_url) => new URL(_url),
      assertUrlSafe: async (_url) => {},
      validateFinalUrl: async (_url) => true,
      validateRedirectUrl: async (_url) => true,
      clearDnsCache: () => {},
      dnsGetAddresses: async (_host) => [_host],
      stripUrlCredentials: (_url) => _url,
      ssrfBlockedError: (_url) => new Error('SSRF blocked'),
      validateHeader: (_name, _value) => true,
      isBlocked: (_ip, _family) => false,
    });

    // Mock logger.mjs
    await mockLib('logger.mjs', {
      sanitizeForLog: (msg) => {
        return (
          String(msg)
            // eslint-disable-next-line no-control-regex
            .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
            // eslint-disable-next-line no-control-regex
            .replace(
              /\u001B(?:[@-Z\-_]|\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[P\\^_].*?(?:\u001b\\|\u0007))/g,
              '',
            )
        );
      },
      createLogger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
    });

    // Mock scrape.mjs with configurable scrapeUrl
    await mockLib('scrape.mjs', {
      scrapeUrl: async (_url, _tier, _format, _opts) =>
        mockState.scrapeUrl(_url, _tier, _format, _opts),
    });

    const mod = await import('../lib/bulk.mjs');
    bulkScrape = mod.bulkScrape;
  });

  after(async () => {
    mock.restoreAll();
  });

  // Helper to run test with custom ssrf validateUrl
  async function withSsrfValidateUrl(impl, testFn) {
    const original = mockState.ssrfValidateUrl;
    mockState.ssrfValidateUrl = impl;
    try {
      await testFn();
    } finally {
      mockState.ssrfValidateUrl = original;
    }
  }

  // Helper to run test with custom scrapeUrl
  async function withScrapeMock(impl, testFn) {
    const original = mockState.scrapeUrl;
    mockState.scrapeUrl = impl;
    try {
      await testFn();
    } finally {
      mockState.scrapeUrl = original;
    }
  }

  it('validation: non-string URL → error sanitized and code-prefixed [BULK_LIMIT]', async () => {
    const result = await bulkScrape([123], { tier: 'light', format: 'markdown' });
    const err = result.results[0].error;
    assert.ok(!err.includes('\x1B'), 'ANSI escape stripped');
    assert.ok(!err.includes('\x00'), 'null byte stripped');
    assert.match(err, /^\[BULK_LIMIT\] /, 'validation error gets BULK_LIMIT prefix');
  });

  it('validation: SSRF-blocked URL → error sanitized + URL redacted + [SSRF_BLOCKED] prefix', async () => {
    await withSsrfValidateUrl(
      async (url) => {
        if (url.includes('blocked.example.com')) return false;
        return true;
      },
      async () => {
        const result = await bulkScrape(['https://blocked.example.com/page'], {
          tier: 'light',
          format: 'markdown',
        });
        const err = result.results[0].error;
        assert.ok(!err.includes('blocked.example.com'), 'SSRF URL redacted');
        assert.ok(err.includes('[REDACTED]'), 'redaction marker present');
        assert.ok(!err.includes('\x1B'), 'ANSI escape stripped');
        assert.ok(!err.includes('\x00'), 'null byte stripped');
        assert.match(err, /^\[SSRF_BLOCKED\] /, 'SSRF blocked gets code prefix');
      },
    );
  });

  it('validation: DNS failure → error sanitized + URL redacted + [DNS_LOOKUP_FAILED] prefix', async () => {
    await withSsrfValidateUrl(
      async (url) => {
        if (url.includes('dns-fail.example.com')) {
          const err = new PagehaulError(DNS_LOOKUP_FAILED, `DNS lookup failed — ${url}`);
          throw err;
        }
        return true;
      },
      async () => {
        const result = await bulkScrape(['https://dns-fail.example.com/page'], {
          tier: 'light',
          format: 'markdown',
        });
        const err = result.results[0].error;
        assert.ok(!err.includes('dns-fail.example.com'), 'DNS fail URL redacted');
        assert.ok(err.includes('[REDACTED]'), 'redaction marker present');
        assert.ok(!err.includes('\x1B'), 'ANSI escape stripped');
        assert.ok(!err.includes('\x00'), 'null byte stripped');
        assert.match(err, /^\[DNS_LOOKUP_FAILED\] /, 'DNS failure gets code prefix');
      },
    );
  });

  it('validation: generic validation failure → error sanitized + [FETCH_FAILED] prefix', async () => {
    await withSsrfValidateUrl(
      async () => {
        throw new Error('validation failed');
      },
      async () => {
        const result = await bulkScrape(['https://example.com/page'], {
          tier: 'light',
          format: 'markdown',
        });
        const err = result.results[0].error;
        assert.ok(!err.includes('\x1B'), 'ANSI escape stripped');
        assert.ok(!err.includes('\x00'), 'null byte stripped');
        assert.match(err, /^\[FETCH_FAILED\] /, 'generic validation gets FETCH_FAILED prefix');
      },
    );
  });

  it('catch site: transport timeout → error sanitized + [ETIMEDOUT] prefix', async () => {
    await withScrapeMock(
      async () => {
        const err = new Error('Request timed out');
        err.code = 'ETIMEDOUT';
        throw err;
      },
      async () => {
        const result = await bulkScrape(['https://example.com/page'], {
          tier: 'light',
          format: 'markdown',
          timeout: 50,
        });
        const err = result.results[0].error;
        assert.ok(!err.includes('\x1B'), 'ANSI escape stripped');
        assert.ok(!err.includes('\x00'), 'null byte stripped');
        assert.match(err, /^\[ETIMEDOUT\] Request timed out/, 'timeout gets ETIMEDOUT prefix');
      },
    );
  });

  it('catch site: transport error with OSC-8 escape and raw URL → both stripped + [ECONNREFUSED] prefix', async () => {
    await withScrapeMock(
      async () => {
        const msg = `fetch failed \u001B]8;;https://evil.com/secret\u001B\\ connection refused`;
        const err = new Error(msg);
        err.code = 'ECONNREFUSED';
        throw err;
      },
      async () => {
        const result = await bulkScrape(['https://example.com/page'], {
          tier: 'light',
          format: 'markdown',
        });
        const err = result.results[0].error;

        assert.ok(!err.includes('evil.com'), 'OSC-8 URL redacted');
        assert.ok(!err.includes('secret'), 'secret in URL redacted');
        assert.ok(!err.includes('\x1B'), 'OSC-8 escape stripped');
        assert.match(err, /^\[ECONNREFUSED\] /, 'transport error gets code prefix');
      },
    );
  });

  it('catch site: PagehaulError (FETCH_FAILED) → error prefixed with [FETCH_FAILED]', async () => {
    await withScrapeMock(
      async () => {
        const err = new PagehaulError(FETCH_FAILED, 'Network error');
        throw err;
      },
      async () => {
        const result = await bulkScrape(['https://example.com/page'], {
          tier: 'light',
          format: 'markdown',
        });
        const err = result.results[0].error;

        assert.match(err, /^\[FETCH_FAILED\] Network error/, 'PagehaulError gets code prefix');
      },
    );
  });

  it('catch site: transport error ETIMEDOUT → error prefixed with [ETIMEDOUT]', async () => {
    await withScrapeMock(
      async () => {
        const err = new Error('Request timed out');
        err.code = 'ETIMEDOUT';
        throw err;
      },
      async () => {
        const result = await bulkScrape(['https://example.com/page'], {
          tier: 'light',
          format: 'markdown',
        });
        const err = result.results[0].error;

        assert.match(err, /^\[ETIMEDOUT\] Request timed out/, 'ETIMEDOUT gets code prefix');
      },
    );
  });

  // FL-09: pin test — bulk scrape caps content at MAX_BULK_CONTENT_BYTES (10MB)
  // why: bulk.mjs caps content at 10MB per URL in the sink to prevent OOM.
  // This test verifies the truncation logic by mocking scrapeUrl to return
  // oversized content and asserting the result is capped with the truncation marker.
  it('FL-09: caps content at 10MB per URL with truncation marker', async () => {
    const oversizedContent = 'x'.repeat(11 * 1024 * 1024); // 11MB
    await withScrapeMock(
      async () => ({
        content: oversizedContent,
        finalUrl: 'http://example.com/large',
      }),
      async () => {
        const result = await bulkScrape(['http://example.com/large'], {
          tier: 'light',
          format: 'markdown',
        });

        // Content should be truncated to 10MB + truncation marker
        const content = result.results[0].content;
        const maxBytes = 10 * 1024 * 1024;
        assert.equal(content.length, maxBytes + '\n\n[TRUNCATED: content exceeded 10MB]'.length);
        assert.ok(content.startsWith('x'.repeat(maxBytes)), 'content should be truncated at 10MB');
        assert.ok(
          content.endsWith('[TRUNCATED: content exceeded 10MB]'),
          'should have truncation marker',
        );
        assert.equal(result.results[0].ok, true);
      },
    );
  });
});
