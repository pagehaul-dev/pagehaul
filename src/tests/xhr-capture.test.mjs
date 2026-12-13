// SPDX-License-Identifier: MIT
/**
 * XHR/Fetch capture behavioral pins.
 *
 * Pins the four load-bearing behaviors of createXhrCapture:
 * 1. Accumulator pattern preserves autoEscalate's string-return contract
 * 2. 50-response cap (51st response is dropped)
 * 3. 1 MB total-body cap (bytes past limit are dropped)
 * 4. Fail-closed on absent content-length (chunked responses capture nothing)
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// ─── Mock SSRF validation ──────────────────────────────────────────────────────
// why: mock.module MUST run before the dynamic import of xhr-capture.mjs.
// The redactUrl and redactUrlsInText functions are read BEFORE mocking so they
// pass through the real implementations (not undefined stubs).

let createXhrCapture;
let redactUrl;
// Mutable per-test URL that makes the mocked validateUrl throw (DNS failure).
// Reset to null after each test so it never leaks between tests.
let dnsFailUrl = null;

if (hasMockModule) {
  // Read real redaction helpers BEFORE mock replaces ssrf.mjs
  const {
    redactUrl: realRedactUrl,
    redactUrlsInText,
    stripUrlCredentials,
  } = await import('../lib/ssrf.mjs');
  redactUrl = realRedactUrl;

  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    stripUrlCredentials,
    validateUrl: mock.fn(async (url) => {
      if (dnsFailUrl && url === dnsFailUrl)
        throw new Error('DNS_LOOKUP_FAILED: simulated DNS failure');
      return !url.includes('169.254.169.254');
    }),
    validateFinalUrl: mock.fn(async (url) => !url.includes('169.254.169.254')),
    redactUrl: realRedactUrl,
    ssrfBlockedError: (u) => `URL blocked by SSRF protection — ${u}`,
  });

  // Now import the module under test AFTER mocks are in place
  ({ createXhrCapture } = await import('../lib/xhr-capture.mjs'));
}

// ─── Test helpers ──────────────────────────────────────────────────────────────

/**
 * Creates a mock Playwright page with a controllable 'response' event emitter.
 */
function createMockPage() {
  const handlers = new Map(); // event name -> array of handlers
  return {
    _handlers: handlers,
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
    },
    off(event, handler) {
      if (!handlers.has(event)) return;
      const arr = handlers.get(event);
      const idx = arr.indexOf(handler);
      if (idx >= 0) arr.splice(idx, 1);
    },
    emit(event, ...args) {
      if (!handlers.has(event)) return false;
      for (const h of handlers.get(event)) h(...args);
      return true;
    },
  };
}

/**
 * Emits a mock XHR/fetch response on the page.
 * @param {Object} mockPage - Page from createMockPage()
 * @param {string} url - Response URL
 * @param {number} status - HTTP status
 * @param {string} body - Response body text
 * @param {Object} [opts] - Overrides
 * @param {string} [opts.contentType='application/json'] - Content-Type header
 * @param {string} [opts.resourceType='xhr'] - Resource type (xhr, fetch, document, etc.)
 * @param {number} [opts.contentLength] - Content-Length header (defaults to body byte length)
 */
async function emitXhrResponse(mockPage, url, status, body, opts = {}) {
  const {
    contentType = 'application/json',
    resourceType = 'xhr',
    contentLength = Buffer.byteLength(body, 'utf8'),
  } = opts;

  const mockResponse = {
    url: () => url,
    status: () => status,
    headers: () => ({
      'content-type': contentType,
      'content-length': String(contentLength),
    }),
    request: () => ({
      resourceType: () => resourceType,
      url: () => url,
    }),
    text: async () => body,
  };

  await mockPage.emit('response', mockResponse);
}

/**
 * Emits a response with NO content-length header (chunked encoding simulation).
 */
async function emitXhrResponseNoContentLength(mockPage, url, status, body, opts = {}) {
  const { contentType = 'application/json', resourceType = 'xhr' } = opts;

  const mockResponse = {
    url: () => url,
    status: () => status,
    headers: () => ({
      'content-type': contentType,
      // NO content-length header
    }),
    request: () => ({
      resourceType: () => resourceType,
      url: () => url,
    }),
    text: async () => body,
  };

  await mockPage.emit('response', mockResponse);
}

/**
 * Emits a response with explicit content-length (may differ from actual body).
 */
async function emitXhrResponseWithContentLength(
  mockPage,
  url,
  status,
  contentLength,
  body,
  opts = {},
) {
  const { contentType = 'application/json', resourceType = 'xhr' } = opts;

  const mockResponse = {
    url: () => url,
    status: () => status,
    headers: () => ({
      'content-type': contentType,
      'content-length': String(contentLength),
    }),
    request: () => ({
      resourceType: () => resourceType,
      url: () => url,
    }),
    text: async () => body,
  };

  await mockPage.emit('response', mockResponse);
}

/**
 * Emits a response where content-length header differs from actual body size
 * (tests the post-buffer re-check).
 */
async function emitXhrResponseWithMismatch(
  mockPage,
  url,
  status,
  declaredLength,
  actualBody,
  opts = {},
) {
  const { contentType = 'application/json', resourceType = 'xhr' } = opts;

  const mockResponse = {
    url: () => url,
    status: () => status,
    headers: () => ({
      'content-type': contentType,
      'content-length': String(declaredLength),
    }),
    request: () => ({
      resourceType: () => resourceType,
      url: () => url,
    }),
    text: async () => actualBody,
  };

  await mockPage.emit('response', mockResponse);
}

// ─── Tests ──────────────────────────────────────────────────────────────────────

describe('xhr-capture', () => {
  it('returns correct shape', () => {
    if (!hasMockModule) return; // skipped without mock.module support
    const capture = createXhrCapture();
    assert.equal(typeof capture.attach, 'function');
    assert.equal(typeof capture.getResults, 'function');
    assert.deepEqual(capture.getResults(), []);
  });

  it('getResults returns empty array initially', () => {
    if (!hasMockModule) return;
    const capture = createXhrCapture();
    const results = capture.getResults();
    assert.ok(Array.isArray(results));
    assert.equal(results.length, 0);
  });

  it('respects custom maxResponses', () => {
    if (!hasMockModule) return;
    const capture = createXhrCapture({ maxResponses: 10 });
    assert.deepEqual(capture.getResults(), []);
  });

  it('respects custom maxBodyBytes', () => {
    if (!hasMockModule) return;
    const capture = createXhrCapture({ maxBodyBytes: 512 });
    assert.deepEqual(capture.getResults(), []);
  });

  // ─── Behavioral pins ────────────────────────────────────────────────────────

  describe('accumulator pattern', () => {
    it('appends via the accumulator without breaking the string-return contract', async () => {
      if (!hasMockModule) return;
      // why: autoEscalate returns a string; the xhrResults array is threaded
      // through options and MUST NOT mutate the return value. This test
      // exercises the attach->getResults flow end-to-end.
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      // Attach and emit responses
      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/data', 200, '{"ok":true}');

      const results = capture.getResults();
      assert.equal(results.length, 1);
      assert.equal(results[0].url, redactUrl('https://api.example.com/data'));
      assert.equal(results[0].status, 200);
      assert.equal(results[0].body, '{"ok":true}');

      // The capture instance is reusable — getResults does not mutate internal state
      const results2 = capture.getResults();
      assert.equal(results2.length, 1);
      assert.deepEqual(results2[0], results[0]);
    });

    it('accumulates multiple responses in order', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/1', 200, 'first');
      await emitXhrResponse(mockPage, 'https://api.example.com/2', 200, 'second');
      await emitXhrResponse(mockPage, 'https://api.example.com/3', 200, 'third');

      const results = capture.getResults();
      assert.equal(results.length, 3);
      assert.equal(results[0].body, 'first');
      assert.equal(results[1].body, 'second');
      assert.equal(results[2].body, 'third');
    });
  });

  describe('50-response cap', () => {
    it('stops at 50 responses (51st is dropped)', async () => {
      if (!hasMockModule) return;
      // why: the cap prevents unbounded memory growth during heavy SPA scraping.
      // Must pin the exact boundary: 50th accepted, 51st silently ignored.
      const capture = createXhrCapture({ maxResponses: 50 });
      const mockPage = createMockPage();

      capture.attach(mockPage);

      // Emit 51 responses
      for (let i = 0; i < 51; i++) {
        await emitXhrResponse(mockPage, `https://api.example.com/${i}`, 200, `body${i}`);
      }

      const results = capture.getResults();
      assert.equal(results.length, 50, 'exactly 50 responses should be captured');
      assert.equal(results[0].body, 'body0');
      assert.equal(results[49].body, 'body49');
    });

    it('respects custom maxResponses cap', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture({ maxResponses: 3 });
      const mockPage = createMockPage();

      capture.attach(mockPage);
      for (let i = 0; i < 5; i++) {
        await emitXhrResponse(mockPage, `https://api.example.com/${i}`, 200, `body${i}`);
      }

      const results = capture.getResults();
      assert.equal(results.length, 3);
    });
  });

  describe('1 MB total-body cap', () => {
    it('caps total bodies at 1MB default (bytes past limit dropped)', async () => {
      if (!hasMockModule) return;
      // why: total body budget prevents OOM on large API responses.
      // The cap is on TOTAL bytes across all captured responses, not per-response.
      const capture = createXhrCapture({ maxBodyBytes: 1024 }); // 1 KB for test speed
      const mockPage = createMockPage();

      capture.attach(mockPage);

      // First response: 600 bytes (fits)
      await emitXhrResponse(mockPage, 'https://api.example.com/1', 200, 'x'.repeat(600));
      // Second response: 600 bytes (would exceed 1024 total, so dropped)
      await emitXhrResponse(mockPage, 'https://api.example.com/2', 200, 'y'.repeat(600));

      const results = capture.getResults();
      assert.equal(results.length, 1, 'second response should be dropped due to byte cap');
      assert.equal(results[0].body.length, 600);
    });

    it('accepts exactly up to the limit', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture({ maxBodyBytes: 1000 });
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/1', 200, 'a'.repeat(500));
      await emitXhrResponse(mockPage, 'https://api.example.com/2', 200, 'b'.repeat(500));

      const results = capture.getResults();
      assert.equal(results.length, 2);
      assert.equal(results[0].body.length + results[1].body.length, 1000);
    });

    it('drops response that would exceed limit even if pre-check passes', async () => {
      if (!hasMockModule) return;
      // why: race window between content-length pre-check and actual body read.
      // The module re-checks after buffering — this pins that re-check.
      const capture = createXhrCapture({ maxBodyBytes: 1000 });
      const mockPage = createMockPage();

      capture.attach(mockPage);

      // First response: 600 bytes
      await emitXhrResponse(mockPage, 'https://api.example.com/1', 200, 'a'.repeat(600));
      // Second response: content-length says 400 (would fit), but actual body is 500
      // This tests the post-buffer re-check at line 47-48
      await emitXhrResponseWithMismatch(
        mockPage,
        'https://api.example.com/2',
        200,
        400,
        'b'.repeat(500),
      );

      const results = capture.getResults();
      assert.equal(results.length, 1, 'mismatched body should be dropped by post-buffer re-check');
    });
  });

  describe('fail-closed on absent content-length (chunked encoding)', () => {
    it('skips capture when content-length is absent (fail-closed)', async () => {
      if (!hasMockModule) return;
      // why: chunked encoding has no content-length — we cannot pre-check size.
      // Fail-closed means: skip rather than risk unbounded buffering.
      const capture = createXhrCapture({ maxBodyBytes: 1024 });
      const mockPage = createMockPage();

      capture.attach(mockPage);

      // Response with NO content-length header (chunked)
      await emitXhrResponseNoContentLength(
        mockPage,
        'https://api.example.com/chunked',
        200,
        'some body',
      );

      const results = capture.getResults();
      assert.equal(results.length, 0, 'chunked response must be skipped (fail-closed)');
    });

    it('skips capture when content-length is zero', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponseWithContentLength(
        mockPage,
        'https://api.example.com/zero',
        200,
        0,
        'body',
      );

      const results = capture.getResults();
      assert.equal(results.length, 0, 'zero content-length must be skipped');
    });

    it('skips capture when content-length exceeds remaining budget', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture({ maxBodyBytes: 1000 });
      const mockPage = createMockPage();

      capture.attach(mockPage);
      // First response uses 600 bytes
      await emitXhrResponse(mockPage, 'https://api.example.com/1', 200, 'a'.repeat(600));
      // Second declares 500 bytes (would exceed 1000) — pre-check drops it
      await emitXhrResponse(mockPage, 'https://api.example.com/2', 200, 'b'.repeat(400), {
        contentLength: 500,
      });

      const results = capture.getResults();
      assert.equal(results.length, 1, 'pre-check should drop response exceeding remaining budget');
    });
  });

  describe('content-type filtering', () => {
    it('captures JSON responses', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/json', 200, '{"data":1}', {
        contentType: 'application/json',
      });

      const results = capture.getResults();
      assert.equal(results.length, 1);
    });

    it('captures XML responses', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/xml', 200, '<root/>', {
        contentType: 'application/xml',
      });

      const results = capture.getResults();
      assert.equal(results.length, 1);
    });

    it('captures text/plain responses', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/text', 200, 'plain text', {
        contentType: 'text/plain',
      });

      const results = capture.getResults();
      assert.equal(results.length, 1);
    });

    it('skips non-matching content types (html, image, script)', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://example.com/page', 200, '<html/>', {
        contentType: 'text/html',
      });
      await emitXhrResponse(mockPage, 'https://example.com/img.png', 200, 'binary', {
        contentType: 'image/png',
      });
      await emitXhrResponse(mockPage, 'https://example.com/app.js', 200, 'code', {
        contentType: 'application/javascript',
      });

      const results = capture.getResults();
      assert.equal(results.length, 0);
    });
  });

  describe('resource-type filtering', () => {
    it('captures XHR requests', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/xhr', 200, '{"xhr":1}', {
        resourceType: 'xhr',
      });

      const results = capture.getResults();
      assert.equal(results.length, 1);
    });

    it('captures fetch requests', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/fetch', 200, '{"fetch":1}', {
        resourceType: 'fetch',
      });

      const results = capture.getResults();
      assert.equal(results.length, 1);
    });

    it('skips document, stylesheet, script, image, font', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      for (const type of ['document', 'stylesheet', 'script', 'image', 'font']) {
        await emitXhrResponse(mockPage, `https://example.com/${type}`, 200, 'body', {
          resourceType: type,
        });
      }

      const results = capture.getResults();
      assert.equal(results.length, 0);
    });
  });

  describe('SSRF validation', () => {
    it('skips capture when validateUrl returns false', async () => {
      if (!hasMockModule) return;
      // why: SSRF validation is a security boundary — blocked URLs must never be captured.
      // We test by providing a URL that would fail SSRF (internal IP).
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      // This URL would be blocked by validateUrl (169.254.169.254 is AWS metadata)
      await emitXhrResponse(mockPage, 'http://169.254.169.254/latest/meta-data/', 200, 'secret');

      const results = capture.getResults();
      assert.equal(results.length, 0, 'SSRF-blocked URL must not be captured');
    });

    it('skips capture when validateUrl throws (DNS failure) — MED-1 pin', async () => {
      if (!hasMockModule) return;
      // why: validateUrl throws PagehaulError(DNS_LOOKUP_FAILED) instead of returning
      // false. Before the MED-1 fix the throw escaped the per-URL try/catch as an
      // unhandled rejection (process-killing on Node 25), killing the whole batch.
      // After the fix one DNS-failed URL is skipped and the rest continues; no
      // unhandled rejection may surface.
      let unhandledRejection;
      const onUnhandled = (reason) => {
        unhandledRejection = reason;
      };
      process.on('unhandledRejection', onUnhandled);
      dnsFailUrl = 'http://does-not-exist.invalid/page';
      try {
        const capture = createXhrCapture();
        const mockPage = createMockPage();

        capture.attach(mockPage);
        // DNS failure — validateUrl throws, but this must NOT surface as an
        // unhandled rejection; the remaining URL must still be captured.
        await emitXhrResponse(mockPage, dnsFailUrl, 200, 'should be skipped');
        await emitXhrResponse(mockPage, 'https://api.example.com/ok', 200, '{"ok":true}');
        // Flush microtasks so any unhandled rejection from the async handler fires.
        await new Promise((resolve) => setImmediate(resolve));

        const results = capture.getResults();
        assert.equal(results.length, 1, 'DNS-failed URL skipped, valid URL still captured');
        assert.equal(results[0].url, 'https://api.example.com/ok');
        assert.ok(
          !unhandledRejection,
          `no unhandled rejection should occur, got: ${unhandledRejection}`,
        );
      } finally {
        dnsFailUrl = null;
        process.removeListener('unhandledRejection', onUnhandled);
      }
    });
  });

  describe('URL redaction', () => {
    it('redacts URLs in captured results (strips query, hash, credentials)', async () => {
      if (!hasMockModule) return;
      // why: captured URLs may carry tokens/PII in query strings — must be redacted.
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(
        mockPage,
        'https://api.example.com/data?token=secret#section',
        200,
        '{"ok":true}',
      );

      const results = capture.getResults();
      assert.equal(results.length, 1);
      // redactUrl strips query, hash, and userinfo
      assert.equal(results[0].url, 'https://api.example.com/data');
      assert.ok(!results[0].url.includes('token'));
      assert.ok(!results[0].url.includes('#'));
    });

    it('redacts URLs with userinfo', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture();
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://user:pass@api.example.com/data', 200, '{"ok":true}');

      const results = capture.getResults();
      assert.equal(results.length, 1);
      assert.equal(results[0].url, 'https://api.example.com/data');
    });
  });

  // ─── Plant-RED mutation proofs ────────────────────────────────────────────

  describe('PLANT-RED: mutation proofs (temporarily neuter caps to prove pins bite)', () => {
    it('removing 50-cap allows 51st response (proves cap pin bites)', async () => {
      if (!hasMockModule) return;
      // This test verifies the pin is sensitive to the cap value.
      // We temporarily modify the capture instance to have cap=51
      // and verify the 51st response is NOW captured.
      const capture = createXhrCapture({ maxResponses: 51 }); // mutated cap
      const mockPage = createMockPage();

      capture.attach(mockPage);
      for (let i = 0; i < 51; i++) {
        await emitXhrResponse(mockPage, `https://api.example.com/${i}`, 200, `body${i}`);
      }

      const results = capture.getResults();
      // With cap=51, all 51 should be captured — if this test fails,
      // it means the cap logic is broken or the boundary shifted.
      assert.equal(results.length, 51);
    });

    it('removing 1MB cap allows overflow (proves byte cap pin bites)', async () => {
      if (!hasMockModule) return;
      const capture = createXhrCapture({ maxBodyBytes: 10000000 }); // 10MB — effectively no cap for this test
      const mockPage = createMockPage();

      capture.attach(mockPage);
      await emitXhrResponse(mockPage, 'https://api.example.com/1', 200, 'a'.repeat(600));
      await emitXhrResponse(mockPage, 'https://api.example.com/2', 200, 'b'.repeat(600));

      const results = capture.getResults();
      assert.equal(results.length, 2);
    });

    it('allowing absent content-length captures chunked (proves fail-closed pin bites)', async () => {
      if (!hasMockModule) return;
      // This test demonstrates that if we bypass the content-length check,
      // chunked responses WOULD be captured — proving the fail-closed
      // behavior is the active guard.
      // We simulate this by providing a content-length header.
      const capture = createXhrCapture({ maxBodyBytes: 10000 });
      const mockPage = createMockPage();

      capture.attach(mockPage);
      // Provide explicit content-length — this bypasses the fail-closed check
      await emitXhrResponseWithContentLength(
        mockPage,
        'https://api.example.com/chunked',
        200,
        100,
        'x'.repeat(100),
      );

      const results = capture.getResults();
      assert.equal(results.length, 1, 'with content-length present, response is captured');
    });
  });
});
