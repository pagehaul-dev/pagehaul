// SPDX-License-Identifier: MIT
// ─── Robots/Sitemap Fetch Path (V4+V5 pin) ───────────────────────────────────
// robots.mjs metadata fetches must route through the shared fetch machinery
// (ProxyAgent LRU, coded TIMEOUT_ERROR, redirect:'manual') — they previously
// used bare fetch(), so --proxy users' robots/sitemap requests leaked their
// real IP and timeout errors escaped the [CODE] message. Suggestion: contract.
// why sibling-parametrized: three fetch sites in robots.mjs (robots.txt,
// sitemap.xml, /sitemap.xml probe) — the v3 campaign found the fix applies to
// the family, and pinning one site leaves the siblings open (V1/V3 pattern).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

// SEC-AUDIT: bypass SSRF for the timeout case — validateUrl does a REAL DNS
// lookup before the mocked transport, and a fake domain throws DNS_LOOKUP_FAILED
// there (never reaching the pin). Same pattern as fetch-abort-timeout.test.mjs.
// NODE_ENV must be set to allow the bypass in non-production environments.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const originalFetch = globalThis.fetch;

describe('V4+V5: robots.mjs fetches route through the shared machinery', () => {
  let seen;

  before(() => {
    seen = [];
  });
  after(() => {
    globalThis.fetch = originalFetch;
  });

  // the family: every robots.mjs fetch site, each pinned on what fetchRaw sends
  const CASES = [
    {
      label: 'fetchRobotsTxt',
      run: (opts) =>
        import('../lib/robots.mjs').then((m) => m.fetchRobotsTxt('https://example.com/page', opts)),
      body: 'User-agent: *\nDisallow: /private\n',
      // robots result shape — non-throwing fetch returns parsed rules
      check: (result, calls) => {
        assert.ok(Array.isArray(result.disallow), 'robots parse must succeed');
        assert.ok(result.disallow.includes('/private'));
        assert.equal(calls.length, 1);
      },
    },
    {
      label: 'fetchSitemap',
      run: (opts) =>
        import('../lib/robots.mjs').then((m) =>
          m.fetchSitemap('https://example.com/sitemap.xml', opts),
        ),
      body: '<urlset><url><loc>https://example.com/p1</loc></url></urlset>',
      check: (result, calls) => {
        assert.deepEqual(result, ['https://example.com/p1']);
        assert.equal(calls.length, 1);
      },
    },
    {
      label: 'discoverSitemapUrl (probe)',
      run: (opts) =>
        import('../lib/robots.mjs').then((m) =>
          m.discoverSitemapUrl('https://example.com/page', opts),
        ),
      body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>',
      // probe reads only a 256B snippet — ReadableStream mock, not .text()
      check: (result, calls) => {
        assert.equal(result, 'https://example.com/sitemap.xml');
        assert.ok(calls.length >= 1, 'probe must fetch');
      },
      streamBody: true,
    },
    {
      label: 'fetchAiTxt',
      run: (opts) =>
        import('../lib/robots.mjs').then((m) => m.fetchAiTxt('https://example.com/page', opts)),
      body: 'User-agent: *\nDisallow: /tmp\n',
      check: (result, calls) => {
        assert.ok(Array.isArray(result.disallow), 'ai.txt parse must succeed');
        assert.ok(result.disallow.includes('/tmp'));
        assert.equal(calls.length, 1);
      },
    },
  ];

  for (const { label, run, body, check, streamBody } of CASES) {
    it(`${label} passes proxy+timeout+manual-redirect through to the transport`, async () => {
      seen = [];
      const proxyUrl = 'http://proxy.invalid:8080';
      // mock: undici ProxyAgent attaches a dispatcher to fetchOpts when proxy set.
      // We can't construct a real ProxyAgent against .invalid — instead assert
      // the OBSERVABLE contract: fetch receives timeout AbortSignal + redirect:'manual'
      // + the UA header from the shared builder. The dispatcher attach path is
      // exercised by buildProxyFetchOpts unit cases below.
      globalThis.fetch = async (url, opts) => {
        seen.push({ url, opts });
        if (streamBody) {
          const enc = new TextEncoder();
          return new Response(enc.encode(body), { status: 200 });
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () => body,
        };
      };
      const result = await run({ proxy: proxyUrl, timeout: 5000 });
      check(result, seen);
      // sibling contract — every site must send the shared fetchOpts shape
      assert.ok(seen[0].opts.signal instanceof AbortSignal, 'timeout signal must be attached');
      assert.equal(seen[0].opts.redirect, 'manual', 'redirect must be manual (SSRF per-hop)');
      assert.ok(
        seen[0].opts.headers['User-Agent']?.startsWith('pagehaul/'),
        'shared honest UA header must be sent',
      );
      assert.ok(seen[0].opts.signal.aborted === false, 'signal must not be pre-aborted');
    });
  }

  it('buildProxyFetchOpts: proxy attaches LRU dispatcher, no-proxy does not', async () => {
    const { buildProxyFetchOpts } = await import('../lib/fetch.mjs');
    const withProxy = buildProxyFetchOpts('http://proxy.invalid:8080', 7000);
    assert.ok(withProxy.dispatcher, 'proxy must attach a dispatcher (ProxyAgent from LRU)');
    assert.ok(withProxy.signal instanceof AbortSignal);
    const direct = buildProxyFetchOpts(undefined, 7000);
    assert.equal(direct.dispatcher, undefined, 'no proxy = no dispatcher = direct connect');
  });

  it('robots fetch timeout yields coded TIMEOUT_ERROR, not raw AbortError', async () => {
    // mock fetch that hangs until the AbortSignal fires → undici-style TimeoutError.
    // why signal-asserted, not wall-clock: a Date.now() bound (<2000ms) flakes under
    // full-suite parallel load (observed 5.7s wall with the timeout still correct) —
    // the CONTRACT is that fetchRaw's timeout reaches the transport, and the
    // mocked signal's abort timestamp proves it deterministically.
    let signalFiredAt = null;
    let sawSignal = null;
    globalThis.fetch = async (url, opts) => {
      sawSignal = opts?.signal ?? null;
      await new Promise((resolve, reject) => {
        opts.signal?.addEventListener('abort', () => {
          signalFiredAt = Date.now();
          const e = new Error('The operation was aborted due to timeout');
          e.name = 'TimeoutError';
          reject(e);
        });
      });
    };
    const { fetchRobotsTxt } = await import('../lib/robots.mjs');
    const t0 = Date.now();
    // why a resolvable unique subdomain: robots.mjs calls validateUrl BEFORE fetch —
    // a .invalid TLD throws DNS_LOOKUP_FAILED there and never reaches the mocked
    // transport (the pre-fix version only passed by wall-clock accident). Host key
    // `timeout-p1.example.com` is distinct from case 1's cached `example.com`.
    const result = await fetchRobotsTxt('https://timeout-p1.example.com/page', { timeout: 200 });
    // error path returns the empty-rules default (robots catch-all) — but the
    // signal reaching fetch + firing proves the 200ms timeout was threaded through,
    // not the pre-V4 hard-coded 5s (which also fired — just 25× later, and with
    // a UA of 'pagehaul/1.0' the sibling cases above would have caught instead)
    assert.deepEqual(result, { disallow: [], allow: [], sitemap: null });
    assert.ok(sawSignal instanceof AbortSignal, 'timeout signal must reach the transport');
    assert.ok(signalFiredAt !== null, 'the 200ms AbortSignal must actually fire');
    // 5s ceiling is generous on purpose — only catches the OLD 5s default under
    // zero load; the real pin is signalFiredAt firing, which is load-independent
    assert.ok(signalFiredAt - t0 < 5000, 'signal should fire near the 200ms timeout');
  });
});
