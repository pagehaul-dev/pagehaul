// SPDX-License-Identifier: MIT
// why: SEC-AUDIT — proxy URLs flow to the network through four chokepoints that were
// previously unvalidated: scrapeUrl (HTTP+MCP+watch+bulk), runScrape (CLI --proxy /
// env-proxy path that bypasses scrapeUrl entirely), runBatch pooled-browser path, and
// crawl per-URL fetch. A blocked proxy (loopback, link-local, RFC1918, unresolvable,
// socks5://127.0.0.1:1080) must throw SSRF_BLOCKED before any proxy-based network use.
// Sibling-family rule: loop all three entry points plus the direct helper, never just
// one call-site — pinning only scrapeUrl left CLI/crawl exposed (the V1/V4 pattern).
//
// Determinism: target is IP-literal http://1.2.3.4/ (resolves locally, unblocked,
// never reached because the proxy guard throws first). PAGEHAUL_SSRF_BYPASS is deleted
// so validateUrl cannot short-circuit to true. No real network is exercised.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertProxyUrlSafe } from '../lib/ssrf.mjs';
import { scrapeUrl } from '../lib/scrape.mjs';
import { runScrape } from '../lib/cli-scrape.mjs';
import { crawl } from '../lib/crawl.mjs';

delete process.env.PAGEHAUL_SSRF_BYPASS;

const TARGET = 'http://1.2.3.4/'; // IP literal: resolves offline, unblocked, never fetched

const BLOCKED_PROXIES = [
  'http://127.0.0.1:9222', // loopback dev-tool port
  'http://169.254.169.254', // link-local cloud metadata
  'http://10.0.0.1:8080', // RFC1918 private
  'http://192.168.1.1', // RFC1918 private
  'socks5://127.0.0.1:1080', // socks scheme (checkProtocol:false path)
  'http://pagehaul.invalid', // unresolvable -> DNS_LOOKUP_FAILED -> SSRF_BLOCKED
];

describe('assertProxyUrlSafe (direct helper)', () => {
  for (const proxy of BLOCKED_PROXIES) {
    it(`rejects ${proxy} → SSRF_BLOCKED`, async () => {
      // why: every blocked proxy shape must fail closed at the helper itself, not only
      // at one entry point — the helper is the shared contract all four call sites use.
      await assert.rejects(
        assertProxyUrlSafe(proxy),
        (err) => err.code === 'SSRF_BLOCKED',
        `blocked proxy ${proxy} must throw SSRF_BLOCKED`,
      );
    });
  }

  it('allows a public IP-literal proxy', async () => {
    // why: a legitimate public proxy must not be blocked — checkProtocol:false permits
    // socks schemes while isBlocked() still rejects internal hosts.
    await assertProxyUrlSafe('http://8.8.8.8:8080'); // must not throw
  });

  it('allows a missing proxy (non-proxy fetches untouched)', async () => {
    // why: the falsy early return keeps validateUrl(undefined) from throwing and every
    // non-proxy fetch free of SSRF_BLOCKED.
    await assertProxyUrlSafe(undefined);
    await assertProxyUrlSafe(null);
  });
});

describe('entry points reject blocked proxies (sibling family loop)', () => {
  const entryPoints = [
    {
      name: 'scrapeUrl',
      // why: covers HTTP handler, MCP server, watch and bulk — all route through scrapeUrl
      run: (proxy) =>
        scrapeUrl(TARGET, 'ultralight', 'markdown', {
          proxy,
          skipThrottle: true,
          checkRobots: false,
        }),
    },
    {
      name: 'runScrape',
      // why: CLI --proxy / env-proxy path bypasses scrapeUrl entirely (V1 regression shape)
      run: (proxy) =>
        runScrape(TARGET, 'ultralight', 'markdown', {
          proxy,
          skipThrottle: true,
          checkRobots: false,
        }),
    },
    {
      name: 'crawl',
      // why: crawl per-URL fetch was unvalidated — proxy guard sits inside the per-URL try.
      // for-await drives the generator past every await until the guard throws before the
      // first page is yielded; the body is a deliberate no-op.
      run: (proxy) =>
        (async () => {
          for await (const _page of crawl(TARGET, {
            proxy,
            maxPages: 1,
            checkRobots: false,
            tier: 'ultralight',
          })) {
            void _page;
          }
        })(),
    },
  ];

  for (const { name, run } of entryPoints) {
    for (const proxy of BLOCKED_PROXIES) {
      it(`${name} rejects ${proxy} → SSRF_BLOCKED`, async () => {
        // why: the proxy guard must throw before any fetch/robots/network use at every
        // entry point — otherwise a blocked proxy leaks the real IP or reaches internal hosts.
        await assert.rejects(
          run(proxy),
          (err) => err.code === 'SSRF_BLOCKED',
          `${name} with blocked proxy ${proxy} must throw SSRF_BLOCKED`,
        );
      });
    }
  }
});
