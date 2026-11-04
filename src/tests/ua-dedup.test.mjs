// SPDX-License-Identifier: MIT
// Family pin: the light tier draws every UA family from the one shared pool.
// why sibling-parametrized: firefox/safari/ios must be pinned together — the bug class is
// "one family's inline list drifted", and pinning only the family reported leaves the sibling
// branches on their own stale lists. Mock-free: fetchLight is native fetch, driven against a
// local echo server, so the outgoing UA is the real string on the real wire.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight } = await import('../lib/fetch.mjs');
const { UAS } = await import('../lib/ua.mjs');
const { readFileSync } = await import('node:fs');

// The pre-fix inline lists. Arm (a)'s composition assertion uses these directly: the point is
// that the fixed pools emit strings these lists cannot. Firefox inline = 3 desktop-only strings
// all at rv:128.0; Safari inline = Version/17.4 + /17.5.
const INLINE_FIREFOX = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
];

let mock;

before(async () => {
  mock = await createMockServer({
    routes: {
      '/echo-ua': (req, res) => {
        res.setHeader('content-type', 'text/html');
        res.end(req.headers['user-agent'] ?? '');
      },
    },
  });
});

after(() => {
  mock?.close();
});

describe('family: light-tier UA comes from the shared UAS pool', () => {
  // 60 draws: per-draw divergence from the old inline list is ~0.889 (firefox, 8 of 9 pool
  // entries) and ~0.333 (safari, 1 of 3), so P(no divergent draw in 60) ≈ 5e-29 and ≈2e-11 —
  // far below the suite's observed flake rate.
  const DRAWS = 60;

  const FAMILIES = [
    {
      impersonate: 'firefox',
      coherences: [/Firefox\/\d+/],
      forbidden: [/Chrome\/\d+/, /Safari\/\d+/i],
      inline: INLINE_FIREFOX,
    },
    {
      impersonate: 'safari',
      coherences: [/Safari/],
      forbidden: [/Chrome\/\d+/, /Firefox/],
      // both inline Safari strings are already in UAS, so the composition assertion against the
      // LITERAL pool must find a divergent draw only because the pool carries a third version.
      inline: [
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
      ],
    },
    {
      // ios shares the safari branch
      impersonate: 'ios',
      coherences: [/Safari/],
      forbidden: [/Chrome\/\d+/, /Firefox/],
      inline: [],
    },
  ];

  for (const { impersonate, coherences, forbidden, inline } of FAMILIES) {
    it(`impersonate=${impersonate}: coherent, UAS-sourced, pool-shaped`, async () => {
      const draws = [];
      for (let i = 0; i < DRAWS; i++) {
        const ua = await fetchLight(mock.url + '/echo-ua', {
          impersonate,
          timeout: 10000,
          skipThrottle: true,
        });
        draws.push(ua.trim());
      }
      assert.equal(draws.length, DRAWS);

      // 1. coherence — a firefox request must never emit a Chromium/Safari UA, and vice versa.
      for (const ua of draws) {
        for (const re of coherences)
          assert.match(ua, re, `incoherent UA for ${impersonate}: ${ua}`);
        for (const re of forbidden) {
          assert.doesNotMatch(ua, re, `incoherent UA for ${impersonate}: ${ua}`);
        }
      }

      // 2. single source of truth — every draw is one of the shared pool's entries.
      for (const ua of draws) assert.ok(UAS.includes(ua), `UA not from UAS: ${ua}`);

      // 3. composition — at least one draw is NOT in the old inline list. This is the
      //    assertion that distinguishes the fix from the inline list: both inline Safari
      //    strings and 1 of 3 inline Firefox strings are in UAS, so (2) alone passes on the
      //    pre-fix code just as happily.
      if (inline.length > 0) {
        assert.ok(
          draws.some((d) => !inline.includes(d)),
          'every draw is from the old inline list — the pool is not being used',
        );
      }

      // 4. it really is a pool — a regressed fixed-string pick satisfies 1-3 with one value.
      assert.ok(
        new Set(draws).size > 1,
        `only one distinct UA emitted across ${DRAWS} draws — rotation is not happening`,
      );
    });
  }

  it('source-scan: the light tier has no inline UA literals left', () => {
    // why: arm (a) passes whenever the emitted UA happens to be in UAS — which it does for
    // 1 of the 3 inline Firefox strings and BOTH inline Safari strings. So restoring the
    // inline lists can still pass the behavioural assertions; this arm is what fails on that
    // regression. Scoped to the _fetchLightImpl body, not the whole file: matching anywhere
    // would hit a literal that merely moved.
    const src = readFileSync(new URL('../lib/fetch-light.mjs', import.meta.url), 'utf8');
    const start = src.indexOf('async function _fetchLightImpl');
    assert.ok(start !== -1, '_fetchLightImpl not found — the scan target moved');
    const end = src.indexOf('\n}\n', src.indexOf('const hostname', start));
    const body = src.slice(start, end);

    assert.match(body, /UAS\.filter\(\(u\) => \/Firefox\/i\.test\(u\)\)/, 'firefox pool not used');
    assert.match(
      body,
      /UAS\.filter\(\(u\) => \/Safari\/i\.test\(u\) && !\/Chrome\/i\.test\(u\) && !\/Firefox\/i\.test\(u\)\)/,
      'safari pool not used',
    );
    assert.doesNotMatch(
      body,
      /rv:128\.0\) Gecko\/20100101 Firefox\/128\.0/,
      'inline Firefox UA literal is back',
    );
    assert.doesNotMatch(body, /Version\/17\.5 Safari/, 'inline Safari UA literal is back');
    assert.doesNotMatch(body, /Version\/17\.4 Safari/, 'inline Safari UA literal is back');
  });
});
