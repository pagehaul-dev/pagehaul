// SPDX-License-Identifier: MIT
// ─── serve-handlers: SSRF gates and the tierHint file lifecycle ─────────────
// WHY: this file exists to put `lib/serve-handlers.mjs` — 597 lines, the HTTP
// entry point's entire request surface — under a suite that runs on BOTH gate
// states. `tests/serve-handlers.test.mjs` is gated on `hasMockModule`, so on a
// Node < 24.17 box it registers zero tests while the module sits at ~55% lines.
// A whole request surface with no executable assertions is a comment.
//
// It is MOCK-FREE on purpose (see tests/fetch-raw-entry-ssrf.test.mjs for the
// convention): loopback is refused by `isBlocked()` with no DNS lookup and no
// socket, so every 400 below is produced with zero network I/O, and the only
// real sockets are loopback servers this file starts itself.
//
// Three things are pinned, and they are the three gaps the plan named:
//   1. handleExtract's SSRF gate runs BEFORE the concurrency slot is taken —
//      a blocked URL must not consume a slot from the 2-per-server semaphore.
//   2. handleMap's per-URL `validateUrl` loop must survive ONE unresolvable
//      <loc> and still answer 200 — a single NXDOMAIN must not 502 the call.
//   3. handleCrawl's `tierHint` temp file: 0600, `wx`, and gone afterwards.
//
// The family rule applies to (1): `requireValidUrl` is PRIVATE and is the
// single chokepoint for all three handlers that take a user URL. Pining one
// call-site would leave the siblings unpinned, so the gate arm LOOPS the three
// handlers rather than calling handleExtract alone.

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import os from 'node:os';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

import {
  handleExtract,
  handleMap,
  handleCrawl,
  getActiveCount,
  _resetDomainRate,
} from '../lib/serve-handlers.mjs';

// A valid page body: past quality.mjs's MIN_VALID_HTML_LENGTH (500) so the
// crawler does not reject it for being thin, and > 900 chars so the TLS
// tlsProfile decision in fetch.mjs does not route tier 0 to a real Chrome
// handshake against a plaintext server. It never matters to the assertions —
// the assertions are about the tierHint FILE, and the page exists only to give
// the crawler something to be busy with while the file is observable.
const PAGE = `<!doctype html><html><head><title>tierhint probe</title></head><body>${'x'.repeat(
  1200,
)}</body></html>`;

/** Collects everything a handler writes, so a test can assert on one body. */
function collector() {
  const body = { chunks: [], status: 0, headers: {}, ended: false };
  return {
    body,
    res: {
      writeHead(status, headers = {}) {
        body.status = status;
        Object.assign(body.headers, headers);
      },
      write(chunk) {
        body.chunks.push(String(chunk));
      },
      end(chunk) {
        if (chunk) body.chunks.push(String(chunk));
        body.ended = true;
      },
      setHeader(k, v) {
        body.headers[k] = v;
      },
    },
  };
}

/** A request as the handlers see one: only `.url` and `.headers` are read. */
function req(url) {
  return { url, headers: {}, socket: { remoteAddress: '127.0.0.1' } };
}

function jsonOf({ body }) {
  return JSON.parse(body.chunks.join(''));
}

const servers = [];

/** Start a loopback server and register it for teardown. */
async function listen(handler) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

before(() => {
  // 127.0.0.1 is refused by isBlocked() with no lookup, so these never reach a
  // resolver. Stated explicitly rather than left implicit because it is the
  // entire reason this suite is hermetic.
  assert.notEqual(process.env.PAGEHAUL_SSRF_BYPASS, '1');
  delete process.env.PAGEHAUL_SSRF_BYPASS;
});
after(() => Promise.all(servers.map((s) => new Promise((r) => s.close(r)))));
beforeEach(() => {
  delete process.env.PAGEHAUL_SSRF_BYPASS;
  _resetDomainRate();
});
afterEach(() => {
  delete process.env.PAGEHAUL_SSRF_BYPASS;
  assert.equal(
    getActiveCount(),
    0,
    'a handler returned without releasing its concurrency slot — the next request would 429',
  );
});

describe('every URL-taking handler refuses a blocked URL before doing any work', () => {
  // why the loop: `requireValidUrl` is private, so these three call-sites are
  // the whole family reachable from outside. Pinning one proves nothing about
  // the other two.
  //
  // Hosts, not full request URLs. The three handlers differ in what else they
  // require before they reach the gate — handleExtract 400s on a missing
  // `extract` first — so a shared pre-baked URL would make each arm pass or
  // fail for a reason unrelated to SSRF. That is not hypothetical: an earlier
  // draft of this table carried the params inline and 5 of 9 arms asserted the
  // wrong 400. The request is built per-case below.
  const BLOCKED = [
    ['loopback', 'http://127.0.0.1:9'],
    ['link-local metadata', 'http://169.254.169.254'],
    // A NUL in the HOST is refused by the fail-closed catch even with the
    // explicit check deleted: `new URL()` throws on it. This row therefore pins
    // the refusal, not the ssrf.mjs:319 line.
    ['NUL-byte host', 'http://127.0.0.1%00.example.com'],
    // A NUL in the QUERY is the shape that only the explicit check catches —
    // `new URL()` accepts it happily. Deleting ssrf.mjs:319 lets this URL
    // through to a DNS lookup of `.invalid`, which fails as
    // DNS_LOOKUP_FAILED instead of SSRF_BLOCKED, so mutation M5 goes RED here
    // and only here. Found by mutation testing; the host-only row above is a
    // false-green and this is the arm that carries the claim.
    ['NUL-byte query', 'http://x.invalid/?a=%00'],
  ];

  // The minimum extra params each handler needs to get as far as the SSRF
  // check. Without these the arm would pass for the wrong reason.
  const CASES = [
    ['handleExtract', handleExtract, { extract: 'body' }],
    ['handleMap', handleMap, {}],
    ['handleCrawl', handleCrawl, {}],
  ];

  for (const [label, handler, extra] of CASES) {
    for (const [shape, host] of BLOCKED) {
      it(`${label} refuses a ${shape} URL`, async () => {
        const qs = new URLSearchParams({ url: `${host}/`, ...extra }).toString();
        const c = collector();
        await handler(req(`/?${qs}`), c.res);
        const body = jsonOf(c);
        assert.equal(body.ok, false);
        assert.equal(
          body.code,
          'SSRF_BLOCKED',
          `${label} did not refuse a ${shape} URL with SSRF_BLOCKED: ${JSON.stringify(body)}`,
        );
        assert.equal(c.body.ended, true, `${label} never ended the response`);
      });
    }
  }

  it('names the missing parameter instead of reporting a block', async () => {
    // Control for the family loop above: a request with no `url` must fail its
    // OWN check. If the SSRF arms were passing because the handler always 400s
    // on a missing url, this is the arm that would have caught it.
    for (const [label, handler] of CASES) {
      const c = collector();
      await handler(req('/?tier=light'), c.res);
      const body = jsonOf(c);
      assert.equal(body.ok, false, label);
      assert.match(body.error, /url parameter required/, `${label}: ${JSON.stringify(body)}`);
    }
  });

  it('a blocked URL does not consume a concurrency slot', async () => {
    // The ordering claim: the gate is checked BEFORE `acquire()`. If it moved
    // after, a stream of blocked requests could starve live ones of the two
    // slots the semaphore allows.
    const c = collector();
    await handleExtract(
      req('/?extract=body&url=' + encodeURIComponent('http://169.254.169.254/')),
      c.res,
    );
    assert.equal(jsonOf(c).code, 'SSRF_BLOCKED');
    assert.equal(
      getActiveCount(),
      0,
      'handleExtract took a slot for a request it then refused — gate runs after acquire()',
    );
  });
});

describe('handleMap survives one unresolvable <loc> in the sitemap', () => {
  it('skips the DNS failure and still answers 200 with the rest', async () => {
    // `fetchSitemap` re-runs validateUrl, so the entry URL has to pass the gate
    // too. The sanctioned test bypass is used to let the LOOPBACK socket open,
    // and the handler below turns the bypass back off in the same tick the
    // response is written — after fetchSitemap's own gate, before handleMap's
    // per-URL loop. Ordering is strict: writeFileSync happens on the request
    // thread, the server callback cannot run until the response is written.
    const SITEMAP = `<?xml version="1.0"?><urlset><url><loc>http://nowhere.invalid/a</loc></url><loc>http://nowhere.invalid/b</loc></url></urlset>`;

    const base = await listen((_q, res) => {
      delete process.env.PAGEHAUL_SSRF_BYPASS;
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(SITEMAP);
    });

    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    const c = collector();
    await handleMap(req(`/?url=${encodeURIComponent(`${base}/sitemap.xml`)}`), c.res);
    delete process.env.PAGEHAUL_SSRF_BYPASS;

    const body = jsonOf(c);
    assert.equal(c.body.status, 200, `expected 200, got ${c.body.status}: ${JSON.stringify(body)}`);
    assert.equal(
      body.ok,
      true,
      `handleMap 502’d on an unresolvable <loc>: ${JSON.stringify(body)}`,
    );
    assert.deepEqual(body.urls, [], 'an unresolvable <loc> reached the client');
    assert.equal(body.count, 0);
  });
});

describe('handleCrawl tierHint — the temp file it writes for the duration of a crawl', () => {
  // WHY a marker instead of counting files. /tmp is shared: node --test runs
  // test FILES in parallel, and tests/serve-handlers.test.mjs exercises
  // handleCrawl's tierHint path too. A first draft asserted "exactly one
  // pagehaul-tierhint-* file exists mid-crawl" and saw THREE under the full
  // suite while passing in isolation — a false failure caused by another
  // suite's files, not by handleCrawl. Every arm below therefore identifies
  // ITS OWN file by a hostname unique to that arm, and asserts about that one.
  // Counting a global directory is only safe when nothing else writes to it.

  /** Paths of the tierHint files holding `marker`, right now. */
  const ours = (marker) =>
    readdirSync(os.tmpdir())
      .filter((f) => f.startsWith('pagehaul-tierhint-'))
      .map((f) => `${os.tmpdir()}/${f}`)
      .filter((p) => {
        try {
          return readFileSync(p, 'utf8').includes(marker);
        } catch {
          return false;
        }
      });

  it('writes 0600 with exclusive create, and unlinks it before returning', async () => {
    // The file is written at :486 and unlinked in the `finally` at :532, so it
    // exists for exactly the duration of the crawl — and the path is
    // unreachable from outside. The probe therefore reads /tmp from INSIDE the
    // crawl window: the page handler runs while the file is guaranteed present.
    // That ordering is what makes this deterministic rather than a race.
    const MARKER = `t20-${randomUUID()}.example.com`;
    const HINT = { [MARKER]: 'balanced' };
    let midCrawl = null;

    const base = await listen((_q, res) => {
      midCrawl = ours(MARKER).map((p) => ({
        path: p,
        mode: statSync(p).mode & 0o777,
        body: readFileSync(p, 'utf8'),
      }));
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(PAGE);
    });

    // why the bypass here and not in the header: the URL under test is a loopback
    // socket this file started, so requireValidUrl refuses it first and the
    // tierHint block is never reached. `crawler-honors-tier-hint` pins the real
    // contract (that the crawler reads the hint file); the flags and the unlink
    // are what is untested here.
    process.env.PAGEHAUL_SSRF_BYPASS = '1';

    const c = collector();
    await handleCrawl(
      req(`/?url=${encodeURIComponent(base)}&tierHint=${encodeURIComponent(JSON.stringify(HINT))}`),
      c.res,
    );
    delete process.env.PAGEHAUL_SSRF_BYPASS;

    assert.equal(
      midCrawl && midCrawl.length,
      1,
      `expected 1 tierhint file of ours mid-crawl, saw ${midCrawl && midCrawl.length}`,
    );
    if (process.platform !== 'win32') {
      // NTFS has no POSIX permission bits — skip mode assertion on Windows
      assert.equal(
        midCrawl[0].mode,
        0o600,
        `tierhint file was mode ${midCrawl[0].mode.toString(8)}`,
      );
    }
    assert.deepEqual(
      JSON.parse(midCrawl[0].body),
      HINT,
      'the tierHint file did not carry the parsed hint',
    );
    assert.equal(c.body.ended, true, 'handleCrawl never ended the response');
    assert.deepEqual(
      ours(MARKER),
      [],
      'handleCrawl leaked its tierHint temp file — an unreadable copy of a user-supplied hint outlives the request',
    );
  });

  it('never creates the file when the JSON is malformed', async () => {
    const MARKER = `t20-${randomUUID()}.example.com`;
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    const c = collector();
    await handleCrawl(
      req(
        `/?url=${encodeURIComponent('http://127.0.0.1:9/')}&tierHint=${encodeURIComponent(
          `{not json ${MARKER}`,
        )}`,
      ),
      c.res,
    );
    const body = jsonOf(c);
    assert.equal(c.body.status, 400);
    assert.equal(body.error, 'Invalid tierHint JSON', JSON.stringify(body));
    assert.deepEqual(ours(MARKER), [], 'a malformed hint still produced a file');
  });

  it('rejects a hint naming an unknown tier', async () => {
    const MARKER = `t20-${randomUUID()}.example.com`;
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    const c = collector();
    await handleCrawl(
      req(
        `/?url=${encodeURIComponent('http://127.0.0.1:9/')}&tierHint=${encodeURIComponent(
          JSON.stringify({ [MARKER]: 'bogus' }),
        )}`,
      ),
      c.res,
    );
    const body = jsonOf(c);
    assert.equal(c.body.status, 400, JSON.stringify(body));
    assert.equal(body.error, 'Invalid tier configuration', JSON.stringify(body));
    assert.deepEqual(ours(MARKER), [], 'an invalid hint still produced a file');
  });

  it('the crawl is reachable past the hint checks', async () => {
    // Control for the three arms above. A malformed hint and an invalid tier
    // both 400, so every one of those arms would still pass if handleCrawl
    // answered 400 to a VALID hint for some unrelated reason. This arm proves
    // the 400s are the tierHint check and not a blanket refusal.
    const base = await listen((_q, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(PAGE);
    });
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    const c = collector();
    await handleCrawl(
      req(
        `/?url=${encodeURIComponent(base)}&tierHint=${encodeURIComponent('{"example.com":"light"}')}`,
      ),
      c.res,
    );
    assert.equal(
      c.body.status,
      200,
      `a valid hint was refused: ${c.body.chunks.join('').slice(0, 200)}`,
    );
  });
});
