// SPDX-License-Identifier: MIT
// Family pins for the proxy fail-closed contract (Task 2, platinum launch plan).
// All cases are network-free: the factory guard and the fallback chokepoint are
// reached directly, and the robots pin is a source scan (a behavioural loop is
// impossible offline — validateUrl resolves DNS before the proxy guard is hit).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { _getProxyAgent } from '../lib/fetch-agents.mjs';
import { _withProxyFallback } from '../lib/fetch-transport.mjs';
import { PagehaulError, WAF_BLOCKED } from '../lib/errors.mjs';

const _read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('proxy scheme guard — factory', () => {
  // why a family loop: the guard exists so no transport gap can silently retry
  // without the proxy, and each non-HTTP scheme reaches the same branch.
  for (const scheme of ['socks4:', 'socks5:', 'ftp:']) {
    it(`rejects ${scheme} with INVALID_PROXY_URL`, () => {
      assert.throws(
        () => _getProxyAgent(`${scheme}//h:1`),
        (err) => err.code === 'INVALID_PROXY_URL',
      );
    });
  }

  // why separate from the loop: a different branch throws it, so a scheme-only
  // loop leaves the parse-failure path unexecuted.
  it('rejects a malformed proxy URL', () => {
    assert.throws(() => _getProxyAgent('not-a-url'), /INVALID_PROXY_URL|valid URL/);
  });

  it('accepts http:// and https://', () => {
    for (const proxyUrl of ['http://p:1', 'https://p:2']) {
      const agent = _getProxyAgent(proxyUrl);
      assert.ok(agent, `${proxyUrl} should build an agent`);
      agent.close();
    }
  });
});

describe('_withProxyFallback — opt-in gate', () => {
  // why: a retry that drops the proxy shows the target the real IP, so it must
  // never be the default error path.
  it('rejects instead of retrying without the opt-in', async () => {
    const stub = async () => {
      throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
    };
    let calls = 0;
    const impl = async (...args) => {
      calls++;
      return stub(...args);
    };
    await assert.rejects(() =>
      _withProxyFallback(impl, 'http://example.com', { proxy: 'http://p:1' }),
    );
    assert.equal(calls, 1, 'must not retry without proxy by default');
  });

  it('retries without the proxy when proxyFallback is true', async () => {
    let calls = 0;
    const impl = async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
      return 'body';
    };
    const result = await _withProxyFallback(impl, 'http://example.com', {
      proxy: 'http://p:1',
      proxyFallback: true,
    });
    assert.equal(result, 'body');
    assert.equal(calls, 2);
  });

  // why still keeps the classifier: an HTTP error through a proxy must never
  // trigger a proxy-less retry even when the caller opted in (SEC-047).
  it('does not retry on a non-connection error even when opted in', async () => {
    let calls = 0;
    const impl = async () => {
      calls++;
      throw new Error('SSL handshake failed');
    };
    await assert.rejects(() =>
      _withProxyFallback(impl, 'http://example.com', { proxy: 'http://p:1', proxyFallback: true }),
    );
    assert.equal(calls, 1);
  });

  // SEC-047: a coded PagehaulError whose statusText names a transport errno must not
  // be reclassified as transport by the message scan. A hostile 'HTTP 403: ECONNREFUSED'
  // must not trigger a proxy-less retry that shows the target the real IP; impl must be
  // called exactly once.
  it('does not retry without proxy on WAF_BLOCKED whose statusText names a transport errno', async () => {
    let calls = 0;
    const impl = async () => {
      calls++;
      throw new PagehaulError(WAF_BLOCKED, 'HTTP 403: ECONNREFUSED');
    };
    await assert.rejects(
      () =>
        _withProxyFallback(impl, 'http://example.com', {
          proxy: 'http://p:1',
          proxyFallback: true,
        }),
      (err) => err.code === WAF_BLOCKED,
      'expected WAF_BLOCKED to be rethrown untouched',
    );
    assert.equal(calls, 1, 'no proxy-less retry: impl must be called exactly once');
  });
});

describe('wiring — both HTTP tiers go through the chokepoint', () => {
  // why a source scan: the pass-through is only observable with network, so the
  // wiring is pinned structurally.
  for (const rel of ['../lib/fetch-light.mjs', '../lib/fetch-ultralight.mjs']) {
    it(`${rel} calls _withProxyFallback`, () => {
      const hits = _read(rel).match(/_withProxyFallback\(/g) ?? [];
      assert.ok(hits.length >= 1, `${rel} must route through the shared chokepoint`);
    });
  }
});

describe('robots.mjs — propagates blocking errors instead of defaulting permissive', () => {
  // why a source scan: fetchRobotsTxt calls validateUrl first (real DNS), so any
  // offline host fails before reaching the proxy guard and returns the permissive
  // default — a behavioural pin would pass for the wrong reason.
  const src = _read('../lib/robots.mjs');

  it('has no bare WAF_BLOCKED-only guards left', () => {
    const bare = src.match(/code === WAF_BLOCKED\) throw/g) ?? [];
    assert.equal(bare.length, 0, 'every rethrow site must use _isBlockingError');
  });

  it('uses _isBlockingError at all five sites', () => {
    const hits = src.match(/_isBlockingError\(err\)/g) ?? [];
    assert.equal(hits.length, 5, 'four per-call sites plus the discoverSitemapUrl frame');
  });
});
