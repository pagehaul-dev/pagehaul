// SPDX-License-Identifier: MIT
// NEW-9: cache.mjs hardening — Cache-Control parsing & enforcement (offline, no network).
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { getCached, setCache, clearCache, _backdoorExpireEntry } from '../../lib/cache.mjs';

after(() => clearCache());

describe('parseCacheControl / setCache enforcement', () => {
  it('no-store is never cached', () => {
    const url = 'https://no-store-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'no-store' });
    assert.equal(getCached(url), null);
  });

  it('no-cache is never cached (pagehaul does not revalidate)', () => {
    const url = 'https://no-cache-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'no-cache' });
    assert.equal(getCached(url), null);
  });

  it('private is never cached (single-user response)', () => {
    const url = 'https://private-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'private' });
    assert.equal(getCached(url), null);
  });

  it('negative max-age is not stored', () => {
    const url = 'https://neg-maxage-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=-5' });
    assert.equal(getCached(url), null);
  });

  it('malformed max-age is not stored', () => {
    const url = 'https://malformed-maxage-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=abc' });
    assert.equal(getCached(url), null);
  });

  it('max-age=0 is treated as no-cache', () => {
    const url = 'https://maxage0-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=0' });
    assert.equal(getCached(url), null);
  });

  it('positive max-age still overrides default TTL', () => {
    const url = 'https://pos-maxage-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=1' });
    _backdoorExpireEntry(url, 5000);
    assert.equal(getCached(url), null);
  });

  it('positive max-age entry is fresh right after store', () => {
    const url = 'https://fresh-maxage-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=3600' });
    assert.equal(getCached(url), '<p>x</p>');
  });
});

describe('parseCacheControl edge shapes', () => {
  after(() => clearCache());

  it('double/trailing commas leave no empty keys and still parse', () => {
    const url = 'https://doublecomma-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=3600,,no-cache,' });
    // no-cache present -> must not be stored
    assert.equal(getCached(url), null);
  });

  it('quoted comma inside a value does not split the directive', () => {
    const url = 'https://quotedcomma-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'foo="a,b", max-age=60' });
    assert.equal(getCached(url), '<p>x</p>');
    _backdoorExpireEntry(url, 70000);
    assert.equal(getCached(url), null);
  });

  it('prototype-key directive (__proto__) does not pollute Object.prototype', () => {
    const url = 'https://proto-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: '__proto__=polluted, max-age=3600' });
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(getCached(url), '<p>x</p>');
  });

  it('constructor / prototype directives are ignored', () => {
    const url = 'https://ctor-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'constructor=evil, prototype=evil, max-age=3600' });
    assert.equal(getCached(url), '<p>x</p>');
  });
});

describe('getCached does not extend TTL', () => {
  after(() => clearCache());

  it('repeated access does not refresh entry.ts (TTL unchanged)', () => {
    const url = 'https://ttl-hardening.example.com';
    setCache(url, '<p>x</p>', { cacheControl: 'max-age=1' });
    _backdoorExpireEntry(url, 5000);
    // first access: expired -> null (and entry removed)
    assert.equal(getCached(url), null);
    // second access: still null, not resurrected
    assert.equal(getCached(url), null);
  });
});
