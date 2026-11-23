// SPDX-License-Identifier: MIT
// T-3 / F5 deprecation-warning pin: zero DeprecationWarning on the scrape hot path.
// why: a Node or dependency upgrade can silently add deprecation warnings to hot-path
// modules; this pin fails RED if scrapeUrl (and the modules it touches) emits any
// DeprecationWarning during a real scrape. Family-looped over the output formats.
// Real pipeline (ultralight, no browser): ssrf.validateUrl is mocked to allow the
// local test server; fetch + format run for real.
import { describe, it, afterEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';
import { mockLib } from './helpers/module-mock.mjs';

const captured = [];
const originalEmitWarning = process.emitWarning;
let scrapeUrl;

before(async () => {
  // Capture warnings before importing hot-path modules so import-time warnings count too.
  process.emitWarning = (...args) => {
    captured.push(args);
  };
  // Let scrapeUrl reach the local server: real SSRF blocks 127.0.0.1 ephemeral ports.
  await mockLib('ssrf.mjs', {
    validateUrl: () => true,
    validateFinalUrl: () => true,
    stripUrlCredentials: (u) => u,
    redactUrl: (u) => u,
    assertUrlSafe: async () => undefined,
    stripBidiFromResult: (s) => s,
    redactUrlsInText: (t) => t,
  });
  // Import AFTER mocking ssrf so scrape.mjs binds the mocked surface.
  ({ scrapeUrl } = await import('../lib/scrape.mjs'));
});

afterEach(() => {
  captured.length = 0;
});

after(() => {
  process.emitWarning = originalEmitWarning;
});

function deprecationWarnings() {
  return captured.filter(
    ([type]) => type === 'DeprecationWarning' || String(type ?? '').includes('Deprecation'),
  );
}

describe('deprecation warnings (F5 pin)', () => {
  let server;

  before(async () => {
    server = await createMockServer();
  });

  after(async () => {
    await server.close();
  });

  for (const format of ['markdown', 'html', 'json', 'citation', 'jsonl']) {
    it(`scrapeUrl emits zero deprecation warnings (format: ${format})`, async () => {
      const result = await scrapeUrl(`${server.url}/html`, 'ultralight', format, {
        skipThrottle: true,
        checkRobots: false,
      });
      assert.ok(result, `scrapeUrl returned a result for format ${format}`);
      assert.deepStrictEqual(deprecationWarnings(), []);
    });
  }
});
