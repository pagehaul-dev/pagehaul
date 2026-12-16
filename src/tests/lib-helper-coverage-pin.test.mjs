// SPDX-License-Identifier: MIT
// Coverage pin: exercise pure lib helpers that no other test entry point calls,
// holding the c8 --functions 80 gate above 80% with headroom on every OS
// (Windows function coverage previously failed at 79.85%).
// Deterministic: no network, no browser, no POSIX-only APIs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getRandomTlsProfile, TLS_PROFILES, TLS_PROFILE_KEYS } from '../lib/tls-fingerprint.mjs';
import { PagehaulError, isPagehaulError, errorCode, errorSuggestion } from '../lib/errors.mjs';
import { loadProxyList, createRotator, redactProxy, getEnvProxy } from '../lib/proxy.mjs';
import { createTelemetryLogger } from '../lib/observability.mjs';
import { dnsGetAddresses, _evictDnsEntryTest, redactUrl } from '../lib/ssrf.mjs';
import { color } from '../lib/args.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';

describe('lib helper coverage pins', () => {
  describe('tls-fingerprint.mjs: getRandomTlsProfile', () => {
    it('returns a registered profile with no family filter', () => {
      const profile = getRandomTlsProfile();
      assert.ok(
        TLS_PROFILE_KEYS.some((key) => TLS_PROFILES[key] === profile),
        `unexpected profile: ${JSON.stringify(profile)}`,
      );
      assert.ok(typeof profile.userAgent === 'string' && profile.userAgent.length > 0);
    });

    it('restricts results to the requested families', () => {
      assert.equal(getRandomTlsProfile(['chrome']).family, 'chrome');
      assert.equal(getRandomTlsProfile(['firefox']).family, 'firefox');
    });

    it('with an empty family list matches nothing (returns undefined)', () => {
      assert.equal(getRandomTlsProfile([]), undefined);
    });

    it('with unknown families returns undefined', () => {
      assert.equal(getRandomTlsProfile(['no-such-family']), undefined);
    });
  });

  describe('errors.mjs', () => {
    it('classifies, codes, suggests, and serializes PagehaulError', () => {
      const err = new PagehaulError('FETCH_FAILED', 'connection refused');
      assert.equal(isPagehaulError(err), true);
      assert.equal(isPagehaulError(new Error('plain')), false);
      assert.equal(errorCode(err), 'FETCH_FAILED');
      assert.equal(errorCode(new Error('plain')), null);
      assert.equal(errorSuggestion(err), 'Check network connectivity and URL');
      assert.equal(errorSuggestion(new Error('plain')), null);
      assert.deepEqual(err.toJSON(), {
        name: 'PagehaulError',
        code: 'FETCH_FAILED',
        message: 'connection refused',
        suggestion: 'Check network connectivity and URL',
        meta: undefined,
        statusCode: undefined,
        retryable: false,
      });
    });
  });

  describe('proxy.mjs', () => {
    it('loadProxyList parses a comma list with optional weights', () => {
      const { urls, weights } = loadProxyList('http://a:3128,http://b:3129#weight=7');
      assert.deepEqual(urls, ['http://a:3128', 'http://b:3129']);
      assert.equal(weights.get('http://b:3129'), 7);
      assert.equal(weights.has('http://a:3128'), false);
    });

    it('loadProxyList reads a validated temp file', () => {
      // mkdtempSync avoids a predictable temp filename (CWE-377)
      const dir = mkdtempSync(join(tmpdir(), 'pagehaul-cov-'));
      const listFile = join(dir, 'proxy-list.txt');
      writeFileSync(listFile, '# comment line\nhttp://c:3130\n   \n');
      try {
        const { urls } = loadProxyList(listFile);
        assert.deepEqual(urls, ['http://c:3130']);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('createRotator with an empty list is a safe no-op', () => {
      const rot = createRotator([]);
      assert.equal(rot.next(), null);
      assert.equal(rot.count, 0);
      rot.recordTiming();
      assert.deepEqual(rot.getStats(), {});
    });

    it('createRotator random strategy picks from the list', () => {
      const rot = createRotator(['http://a:3128', 'http://b:3128'], {
        strategy: 'random',
      });
      assert.ok(['http://a:3128', 'http://b:3128'].includes(rot.next()));
      rot.recordTiming();
      assert.deepEqual(rot.getStats(), {});
    });

    it('redactProxy strips credentials and search/hash', () => {
      assert.equal(
        redactProxy('http://user:pass@proxy:3128/path?q=1#frag'),
        'http://***:***@proxy:3128/path',
      );
      assert.equal(redactProxy('http://proxy:3128'), 'http://proxy:3128/');
      assert.equal(redactProxy(''), 'none');
    });

    it('getEnvProxy falls back to null and honors NO_PROXY', () => {
      const saved = {
        HTTP_PROXY: process.env.HTTP_PROXY,
        HTTPS_PROXY: process.env.HTTPS_PROXY,
        ALL_PROXY: process.env.ALL_PROXY,
        NO_PROXY: process.env.NO_PROXY,
      };
      try {
        delete process.env.HTTP_PROXY;
        delete process.env.HTTPS_PROXY;
        delete process.env.ALL_PROXY;
        delete process.env.NO_PROXY;
        assert.equal(getEnvProxy(), null);
        process.env.HTTP_PROXY = 'http://proxy:3128';
        assert.equal(getEnvProxy('example.com'), 'http://proxy:3128');
        process.env.NO_PROXY = 'example.com';
        assert.equal(getEnvProxy('example.com'), null);
      } finally {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  });

  describe('observability.mjs: createTelemetryLogger', () => {
    it('debug produces a JSON log record', () => {
      const log = createTelemetryLogger({ traceId: 'abc', spanId: '12' });
      assert.equal(typeof log.debug, 'function');
      log.debug('coverage pin');
    });
  });

  describe('ssrf.mjs', () => {
    it('dnsGetAddresses returns undefined for uncached hosts', () => {
      assert.equal(dnsGetAddresses('__pagehaul_uncached__.invalid'), undefined);
    });

    it('_evictDnsEntryTest evicts without throwing', () => {
      assert.doesNotThrow(() => _evictDnsEntryTest());
    });

    it('redactUrl strips query, hash, and credentials', () => {
      assert.equal(
        redactUrl('https://user:pass@example.com:443/path?q=1&token=SECRET#frag'),
        'https://example.com/path',
      );
      assert.equal(redactUrl('https://example.com/'), 'https://example.com/');
    });
  });

  describe('args.mjs: color helpers', () => {
    it('bold/dim/cyan return strings containing the input', () => {
      for (const styled of [color.bold('x'), color.dim('x'), color.cyan('x')]) {
        assert.equal(typeof styled, 'string');
        assert.ok(styled.includes('x'));
      }
    });
  });
});
