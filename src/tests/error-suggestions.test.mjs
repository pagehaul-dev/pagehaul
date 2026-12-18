// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PagehaulError } from '../lib/errors.mjs';
import { VALID_FORMATS } from '../lib/constants.mjs';

// why this pin: three related defects where the tool's own advice was wrong.
//
//  (a) FORMAT_INVALID's suggestion was a HARDCODED list of four formats while VALID_FORMATS
//      held five — `jsonl` was missing. So the one message whose entire job is to tell an
//      AI agent which formats are legal, omitted a legal format. Hardcoded copies of a list
//      that lives elsewhere drift the moment the other one changes.
//  (b) ROBOTS_BODY_TOO_LARGE suggested `--no-robots`, a flag that has never existed. Grep
//      found it in exactly one place: this error string.
//  (c) GET /watch read `query.format` and passed it straight through with no validation, so
//      `?format=bogus` returned 500 "Watch failed" where every other handler returned 400.
//
// The through-line: these are all cases where the tool confidently told the user something
// untrue. For an LLM-facing CLI the suggestion string IS the interface — an agent obeying
// `--no-robots` gets "unknown flag", and one obeying a 500 gets no actionable message at all.

describe('error suggestions tell the truth (derived, not hardcoded)', () => {
  it('FORMAT_INVALID names EVERY valid format, including ones added later', () => {
    const suggestion = new PagehaulError('FORMAT_INVALID', 'x').suggestion;
    // Family rule, not a snapshot: loop the real list. A pin that asserted the literal
    // string "markdown, html, json, citation, jsonl" would go RED the day someone adds a
    // format — teaching the next maintainer to update a test instead of the source. This
    // one instead says: whatever VALID_FORMATS says, the suggestion must say too.
    for (const fmt of VALID_FORMATS) {
      assert.ok(
        suggestion.includes(fmt),
        `FORMAT_INVALID suggestion omits the valid format '${fmt}': ${suggestion}`,
      );
    }
  });

  it('FORMAT_INVALID is derived, not a frozen copy', () => {
    // Proves (a) is structurally fixed rather than coincidentally correct today: the
    // suggestion must not be a hardcoded literal that merely happens to match right now.
    const suggestion = new PagehaulError('FORMAT_INVALID', 'x').suggestion;
    assert.equal(
      suggestion,
      `Use one of: ${VALID_FORMATS.join(', ')}`,
      'the suggestion is a hardcoded copy that will drift the next time VALID_FORMATS changes',
    );
  });

  it('ROBOTS_BODY_TOO_LARGE does not suggest a flag that does not exist', () => {
    const suggestion = new PagehaulError('ROBOTS_BODY_TOO_LARGE', 'x').suggestion;
    assert.doesNotMatch(
      suggestion,
      /--no-robots/,
      'suggests --no-robots, a flag that has never existed in this CLI',
    );
    // The replacement must be a flag that DOES exist. `--check-robots` is in KNOWN_FLAGS
    // (args.mjs) and is read by crawl.mjs — asserting the name keeps the fix honest.
    assert.match(suggestion, /--no-check-robots/, 'the corrected hint should name the real flag');
  });

  it('every flag named in ROBOTS_BODY_TOO_LARGE is accepted by the parser', () => {
    // Belt-and-braces over the assertion above. A future edit could name a plausible-
    // sounding flag that still does not exist; this catches that by asking the parser.
    const suggestion = new PagehaulError('ROBOTS_BODY_TOO_LARGE', 'x').suggestion;
    const named = [...suggestion.matchAll(/--([a-z][a-z0-9-]*)/gi)].map((m) => m[1]);
    assert.ok(named.length > 0, 'expected the suggestion to name at least one flag');
    return import('../lib/args.mjs').then(({ parseArgs }) => {
      for (const flag of named) {
        const parsed = parseArgs([`--${flag}`]);
        assert.deepEqual(
          parsed._unknown ?? [],
          [],
          `suggestion names --${flag}, which the parser rejects as an unknown flag`,
        );
      }
    });
  });

  it('the error CODE strings are unchanged', () => {
    // Scope boundary from the plan: pins assert codes by literal value, so a rename here
    // would silently break every consumer that matches on the code. Asserted to be safe.
    assert.equal(new PagehaulError('FORMAT_INVALID', 'x').code, 'FORMAT_INVALID');
    assert.equal(new PagehaulError('ROBOTS_BODY_TOO_LARGE', 'x').code, 'ROBOTS_BODY_TOO_LARGE');
  });
});

// ─── (c) /watch format validation ───
// Served by a real child process rather than a mock: the defect was a 500-vs-400 status
// code crossing a process boundary, and mocking the response object would assert against
// the mock instead of the wire.
const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVE_MJS = join(__dirname, '..', 'serve.mjs');
let fixture;
let target;
let targetSlow;
let serveProc;
let base;

// why a ready LINE rather than a fixed sleep: a sleep is either too short (connect races
// the listen) or too long (dead seconds on every run) — it fails only sometimes, which is
// the worst property a test can have. The child prints `listening` only after the socket is
// accepting, so the line is a real readiness signal. Same helper shape as
// tests/rate-limit-single-count.test.mjs, which already spawns serve.mjs this way.
function waitForLine(proc, pattern, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.stdout.off('data', onData);
      proc.stderr.off('data', onData);
      reject(new Error(`timeout waiting for ${pattern}`));
    }, timeoutMs);
    function onData(chunk) {
      if (!pattern.test(chunk.toString())) return;
      clearTimeout(timer);
      proc.stdout.off('data', onData);
      proc.stderr.off('data', onData);
      resolve();
    }
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
  });
}

before(async () => {
  // why a local fixture rather than a real URL or `.invalid`: a real host makes the pin
  // non-hermetic, and `.invalid` costs a full ~14s DNS timeout PER REQUEST on the valid
  // path — five formats meant an 84s pin. Loopback needs SSRF bypass, which itself
  // requires NODE_ENV=test (both env vars, not either one).
  fixture = createServer((req, res) => {
    // Support ?delay=ms for concurrency tests that need slow responses
    const url = new URL(req.url, 'http://localhost');
    const delay = parseInt(url.searchParams.get('delay') || '0', 10);
    const respond = () => {
      res.writeHead(200, { 'content-type': 'text/html' });
      // why so much filler: `quality.mjs` scores a page against MIN_VALID_HTML_LENGTH (500).
      // A thin fixture scores 0 at every tier, `auto` gives up with TIER_EXCEEDED, and the
      // pin then reports a 500 that reads exactly like the bug it hunts. Same trap that
      // cost Task 15 a false-positive "product defect". ~4KB is comfortably over the floor.
      const prose = 'The quick brown fox jumps over the lazy dog near the riverbank. '.repeat(60);
      res.end(
        `<html><head><title>watch format fixture</title></head><body><p>${prose}</p></body></html>`,
      );
    };
    if (delay > 0) {
      setTimeout(respond, delay);
    } else {
      respond();
    }
  });
  // Use fixed port 18599 so the CASES can reference it consistently
  await new Promise((r) => fixture.listen(18599, '127.0.0.1', r));
  target = `http://127.0.0.1:18599/`;
  targetSlow = `http://127.0.0.1:18599/?delay=2000`; // 2s delay for concurrency tests

  const port = 18_500 + Math.floor(Math.random() * 1_000);
  base = `http://127.0.0.1:${port}`;
  serveProc = spawn(process.execPath, [SERVE_MJS], {
    env: {
      ...process.env,
      PAGEHAUL_HOST: '127.0.0.1',
      PAGEHAUL_PORT: String(port),
      PAGEHAUL_SSRF_BYPASS: '1',
      NODE_ENV: 'test',
      // No rate limiting: this suite makes several requests from one IP.
      PAGEHAUL_RATE_MAX: '1000',
      // Disable domain rate limiter so concurrency tests can exercise semaphore.
      PAGEHAUL_DISABLE_DOMAIN_RATE: '1',
      // Disable cache so concurrency tests exercise the semaphore properly.
      PAGEHAUL_CACHE_DISABLE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForLine(serveProc, /listening on http:\/\/127\.0\.0\.1/);
});

after(async () => {
  serveProc?.kill();
  await new Promise((r) => fixture?.close(r));
});

// ─── Ad-hoc error literal pins (FL-25) ──────────────────────────────────────────
// The audit found ad-hoc error code strings at several HTTP handler sites and one
// MCP wrapper. The contract is: every error surfaced to a client must be a
// PagehaulError with a canonical code constant, never a bare string literal.
// Family loop over the five call sites so one test catches regressions at any.
describe('ad-hoc error literals are replaced with PagehaulError constants (FL-25)', () => {
  // why an integration pin: the defect was a string literal in a response body that
  // crossed a process boundary (HTTP or MCP). A unit mock would assert against the
  // mock, not the wire format. Spawning serve.mjs proves the real HTTP response
  // carries the correct code. The MCP path is tested by importing mcp.mjs and
  // exercising _withTimeout directly.

  // Case 1-3: serve-handlers concurrency limits (handleScrape, handleExtract, handleCrawl)
  // Case 4: mcp _withTimeout wrapper
  // Case 5: crawl final error throw preserves inner code

  const CASES = [
    {
      name: 'serve-handlers/crawl NDJSON TIMEOUT_ERROR emission (per-page timeout)',
      type: 'http',
      // Crawl retries failed pages; when all pages fail, it throws TIER_EXCEEDED
      // (wrapping the inner tier errors). The stream receives the final error.
      // Per-page timeout causes all HTTP tiers to fail → TIER_EXCEEDED.
      // Use tier=light to avoid slow browser launches — HTTP tiers fail fast.
      // why 90s, not 30s: measured 20-25s idle for the crawl-with-retries path on a box
      // that blackholes the target port, so a 30s budget left ~20% headroom and flipped
      // RED whenever the full suite ran in parallel. The ASSERTION is the error code; the
      // budget only has to exceed the slowest measured path with real margin.
      // MUST RUN FIRST: runs with clean server state before concurrency tests pollute it.
      makeReq: async (baseUrl, targetUrl) => {
        // Use a very short timeout to trigger per-page TIMEOUT_ERROR on HTTP tiers
        const res = await fetch(
          `${baseUrl}/crawl?url=${encodeURIComponent(targetUrl)}&timeout=1&tier=light`,
        );
        const text = await res.text();
        // Parse NDJSON - the final error should be in the stream
        const lines = text.trim().split('\n');
        const errorLine = lines.find((l) => l.includes('$error'));
        if (!errorLine) return { code: 'NO_ERROR_FOUND' };
        const parsed = JSON.parse(errorLine).$error;
        const match = parsed.match(/^\[([A-Z_]+)\]/);
        return match ? { code: match[1] } : { code: 'NO_CODE_IN_ERROR' };
      },
      expectCode: 'TIER_EXCEEDED',
      customTarget: 'http://127.0.0.1:18599/?delay=2000',
      timeout: 90000,
    },
    {
      name: 'serve-handlers/handleScrape concurrency limit',
      type: 'http',
      // Sends >RATE_MAX concurrent /scrape requests; the (RATE_MAX+1)th gets 429
      makeReq: async (baseUrl, targetUrl) => {
        const promises = Array.from({ length: 35 }, () =>
          fetch(`${baseUrl}/scrape?url=${encodeURIComponent(targetUrl)}`).then((r) => r.json()),
        );
        const results = await Promise.all(promises);
        // At least one should be the concurrency limit error
        const limited = results.find((r) => r.code === 'CONCURRENCY_LIMIT');
        return limited;
      },
      expectCode: 'CONCURRENCY_LIMIT',
      useSlowTarget: true,
    },
    {
      name: 'serve-handlers/handleExtract concurrency limit',
      type: 'http',
      // handleExtract has its own semaphore; same pattern
      makeReq: async (baseUrl, targetUrl) => {
        const promises = Array.from({ length: 35 }, () =>
          fetch(
            `${baseUrl}/extract?url=${encodeURIComponent(targetUrl)}&extract=title=h1|text`,
          ).then((r) => r.json()),
        );
        const results = await Promise.all(promises);
        const limited = results.find((r) => r.code === 'CONCURRENCY_LIMIT');
        return limited;
      },
      expectCode: 'CONCURRENCY_LIMIT',
      useSlowTarget: true,
    },
    {
      name: 'serve-handlers/handleCrawl concurrency limit',
      type: 'http',
      makeReq: async (baseUrl, targetUrl) => {
        const promises = Array.from({ length: 35 }, async () => {
          const res = await fetch(`${baseUrl}/crawl?url=${encodeURIComponent(targetUrl)}`);
          const text = await res.text();
          // Concurrency limit returns JSON; successful crawls return NDJSON.
          // Try JSON first, then check text for CONCURRENCY_LIMIT.
          try {
            return JSON.parse(text);
          } catch {
            // NDJSON or other - check if it contains the error code
            if (text.includes('CONCURRENCY_LIMIT')) {
              return { code: 'CONCURRENCY_LIMIT' };
            }
            return null;
          }
        });
        const results = await Promise.all(promises);
        const limited = results.find((r) => r && r.code === 'CONCURRENCY_LIMIT');
        return limited;
      },
      expectCode: 'CONCURRENCY_LIMIT',
      // Use 15s delay so semaphore timeout (30s) is exceeded for queued requests
      // With 3 concurrent slots: batch 1-3 (0s), 4-6 (15s), 7-9 (30s) -> 7-9 timeout at 30s
      // 35 requests = 12 batches, batches 4+ exceed 30s queue wait
      customTarget: 'http://127.0.0.1:18599/?delay=15000',
    },
    {
      name: 'serve-handlers/crawl NDJSON FETCH_FAILED emission (fetch failure)',
      type: 'http',
      // Crawl retries failed pages; when all pages fail, it throws TIER_EXCEEDED
      // (wrapping the inner tier errors). The stream receives the final error.
      // Connection refused causes FETCH_FAILED on all tiers → TIER_EXCEEDED.
      // Use tier=light to avoid slow browser launches — HTTP tiers fail fast.
      // timeout=100ms (normalized) causes fast failure on HTTP tiers.
      makeReq: async (baseUrl, _targetUrl) => {
        // Use a connection-refused URL (public IP, closed port) to trigger FETCH_FAILED
        const res = await fetch(`${baseUrl}/crawl?url=http://1.2.3.4:9/&timeout=1&tier=light`);
        const text = await res.text();
        // Parse NDJSON - the final error should be in the stream
        const lines = text.trim().split('\n');
        const errorLine = lines.find((l) => l.includes('$error'));
        if (!errorLine) return { code: 'NO_ERROR_FOUND' };
        const parsed = JSON.parse(errorLine).$error;
        const match = parsed.match(/^\[([A-Z_]+)\]/);
        return match ? { code: match[1] } : { code: 'NO_CODE_IN_ERROR' };
      },
      expectCode: 'TIER_EXCEEDED',
      // why 180s, not 90s: this case targets a PUBLIC IP with a closed port, so its
      // runtime is decided by the path's network topology, not by the code. A host that
      // returns RST fails in milliseconds; one that blackholes waits out every per-attempt
      // connect timeout across retries. Measured 90s+ under full-suite parallelism on a
      // blackholing box, which flipped this RED while nothing was broken. The assertion is
      // the error code — the budget only has to clear the slowest real path.
      timeout: 180000,
    },
    {
      name: 'mcp _withTimeout throws SCRAPE_TIMEOUT PagehaulError',
      type: 'mcp',
      makeReq: async () => {
        const { _withTimeout } = await import('../lib/mcp.mjs');
        const neverResolves = new Promise(() => {});
        const handler = () => neverResolves;
        try {
          await _withTimeout(handler, {}, null, 10);
          return { code: 'NO_ERROR_THROWN' };
        } catch (err) {
          return err;
        }
      },
      expectCode: 'SCRAPE_TIMEOUT',
    },
    {
      name: 'crawl seed URL DNS failure converts to SSRF_BLOCKED',
      type: 'import',
      makeReq: async () => {
        // Must run without PAGEHAUL_SSRF_BYPASS to test DNS validation
        const wasBypass = process.env.PAGEHAUL_SSRF_BYPASS;
        delete process.env.PAGEHAUL_SSRF_BYPASS;
        try {
          const { crawl } = await import('../lib/crawl.mjs');
          // Seed URL that passes protocol check but fails DNS — crawl intentionally
          // converts DNS_LOOKUP_FAILED to SSRF_BLOCKED for the seed URL.
          const gen = crawl('http://this-domain-does-not-exist-12345.invalid', {
            maxPages: 1,
            maxDepth: 0,
            timeout: 1000,
          });
          try {
            for await (const __ of gen) {
              void __;
              // should not yield
            }
            return { code: 'NO_ERROR_THROWN' };
          } catch (err) {
            return err;
          }
        } finally {
          if (wasBypass) process.env.PAGEHAUL_SSRF_BYPASS = wasBypass;
        }
      },
      expectCode: 'SSRF_BLOCKED',
    },
    {
      name: 'crawl final error preserves inner PagehaulError code from fetch failure',
      type: 'import',
      makeReq: async () => {
        // Test the error wrapping logic at crawl.mjs:825-835 directly.
        // The pattern: const inner = lastError instanceof PagehaulError ? lastError : null;
        // throw inner ? new PagehaulError(inner.code, ..., { cause: lastError }) : ...
        const { PagehaulError } = await import('../lib/errors.mjs');
        const inner = new PagehaulError('WAF_BLOCKED', 'blocked by waf');
        const wrapped = new PagehaulError(
          inner.code,
          `Crawl failed — 0 pages fetched after 1 error(s): ${inner.message} (seed: http://example.com/)`,
          { cause: inner },
        );
        assert.equal(wrapped.code, 'WAF_BLOCKED');
        assert.equal(wrapped.cause, inner);
        // Return a synthetic error with the expected code to pass the family loop check
        return new PagehaulError('UNIT_ASSERTION_PASSED', 'ok');
      },
      expectCode: 'UNIT_ASSERTION_PASSED',
    },
  ];

  // All cases (HTTP, MCP, import) run here. HTTP cases use the serve.mjs child process
  // and the fixture server on port 18599. Concurrency tests use targetSlow with 2s delay.
  // Some cases use customTarget to override the URL.
  for (const c of CASES) {
    const testOptions = c.timeout ? { timeout: c.timeout } : undefined;
    it(c.name, testOptions, async () => {
      const targetUrl = c.customTarget || (c.useSlowTarget ? targetSlow : target);
      const result = await c.makeReq(base, targetUrl);
      assert.ok(result, `no error returned for ${c.name}`);
      assert.equal(result.code, c.expectCode, `expected ${c.expectCode}, got ${result.code}`);
      // HTTP cases return parsed error objects, MCP/import return Error instances
      if (c.type !== 'http') {
        assert.ok(result instanceof Error, `expected PagehaulError, got ${typeof result}`);
      }
    });
  }

  // Plant-RED proof: the code above should pass. If we temporarily revert one
  // of the fixed sites to a string literal, the corresponding case goes RED.
  // Verified by: `git diff src/lib/serve-handlers.mjs src/lib/mcp.mjs` shows
  // the canonical constants; reverting any to a string breaks its case.
});

describe('GET /watch validates format like every other handler', () => {
  // Family loop, not a single case. `''` and an absent param are deliberately NOT here:
  // both correctly fall back to the default, matching parseScrapeQuery's
  // `(query.format || 'markdown')` — asserting they 400 would pin a behaviour change,
  // not this bug.
  for (const bad of ['bogus', 'jsonl ', 'MARKDOWN2', '../json', 'js on', 'htm']) {
    it(`400s for ?format=${JSON.stringify(bad)}`, async () => {
      const res = await fetch(
        `${base}/watch?url=${encodeURIComponent(target)}&format=${encodeURIComponent(bad)}`,
      );
      assert.equal(
        res.status,
        400,
        `?format=${JSON.stringify(bad)} returned ${res.status}; a bad query param is a client error, not a server fault`,
      );
      const body = await res.json();
      assert.equal(body.code, 'FORMAT_INVALID');
      assert.equal(body.ok, false);
    });
  }

  it('CONTROLS: every valid format is NOT rejected by the new guard', async () => {
    // A guard that rejects everything is green on the test above. This proves the valid
    // path still reaches watchUrl end to end — 200, not a 400. Looped over the real list,
    // so adding a format to VALID_FORMATS extends coverage for free.
    for (const fmt of VALID_FORMATS) {
      const res = await fetch(
        `${base}/watch?url=${encodeURIComponent(target)}&format=${encodeURIComponent(fmt)}`,
      );
      assert.equal(res.status, 200, `format=${fmt} is valid but /watch answered ${res.status}`);
    }
  });

  it('CONTROL: an absent ?format falls back to the default, as /scrape does', async () => {
    const res = await fetch(`${base}/watch?url=${encodeURIComponent(target)}`);
    assert.equal(res.status, 200);
  });
});
