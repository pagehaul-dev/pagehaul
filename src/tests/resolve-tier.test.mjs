// SPDX-License-Identifier: MIT
// Unit tests for tier-walk.resolveTier.
// Pins the suffix-returns-value contract: resolveTier returns the tier's INDEX (the value),
// not the matched key's position — the historical bug was returning the key (e.g. 'example.com').

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTier } from '../lib/tier-walk.mjs';
import { TIER_ORDER } from '../lib/constants.mjs';

const IDX = Object.fromEntries(TIER_ORDER.map((t, i) => [t, i]));

describe('resolveTier', () => {
  it('returns the tier index for an exact hostname match', () => {
    assert.equal(resolveTier('https://example.com/', { 'example.com': 'balanced' }), IDX.balanced);
  });

  it('matches a suffix (sub.example.com matches example.com)', () => {
    assert.equal(resolveTier('https://sub.example.com/', { 'example.com': 'light' }), IDX.light);
  });

  it('uses the wildcard "*" when no domain key matches', () => {
    assert.equal(resolveTier('https://other.com/', { '*': 'ultralight' }), IDX.ultralight);
  });

  it('prefers an exact hostname key over a suffix key', () => {
    const hint = { 'example.com': 'heavy', 'sub.example.com': 'ultralight' };
    assert.equal(resolveTier('https://sub.example.com/', hint), IDX.ultralight);
  });

  it('defaults an unknown tier name to the cheapest tier (0), not the heaviest', () => {
    assert.equal(resolveTier('https://example.com/', { 'example.com': 'bogus' }), 0);
  });

  it('returns the heaviest tier index (3) when no hint matches', () => {
    assert.equal(resolveTier('https://example.com/', {}), IDX.heavy);
  });

  it('returns the heaviest tier index (3) for an invalid URL', () => {
    assert.equal(resolveTier('not a url', { '*': 'ultralight' }), IDX.heavy);
  });

  it('ignores a bare-TLD key so it does not misroute every domain under it', () => {
    // old: 'example.com'.endsWith('.com') === true → matchKey='com' → resolves to 'heavy'
    // new: bare-TLD key 'com' has no dot → ignored → falls to '*' wildcard
    assert.equal(
      resolveTier('https://example.com/', { com: 'heavy', '*': 'ultralight' }),
      IDX.ultralight,
    );
  });

  it('ignores an empty suffix key', () => {
    // empty key must not match every hostname via endsWith('.')
    assert.equal(
      resolveTier('https://example.com/', { '': 'heavy', '*': 'ultralight' }),
      IDX.ultralight,
    );
  });

  it('matches a real domain suffix key containing a dot', () => {
    assert.equal(resolveTier('https://shop.example.com/', { 'example.com': 'light' }), IDX.light);
  });

  it('ignores inherited prototype keys on exact hostname lookup', () => {
    // prototype has 'constructor':'ultralight' and '*':'heavy', no own keys.
    // Without the Object.hasOwn guard, hostname 'constructor' would resolve to
    // 'ultralight' via the prototype; with it, it falls to the own wildcard.
    const hint = Object.create({ constructor: 'ultralight', '*': 'heavy' });
    assert.equal(resolveTier('https://constructor/', hint), IDX.heavy);
  });

  it('ignores inherited prototype wildcard key when no own keys match', () => {
    const hint = Object.create({ '*': 'ultralight' });
    // Without the Object.hasOwn guard, '*' on the prototype would resolve to
    // 'ultralight'; with it, no own key matches and the heaviest tier is returned.
    assert.equal(resolveTier('https://unknown.example.com/', hint), IDX.heavy);
  });

  it('ignores inherited prototype suffix key', () => {
    const hint = Object.create({ 'example.com': 'ultralight', '*': 'heavy' });
    // Object.keys is own-only, so the prototype suffix key never enters matchKey.
    assert.equal(resolveTier('https://sub.example.com/', hint), IDX.heavy);
  });
});
