// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCrawlParams } from '../lib/crawl.mjs';

describe('normalizeCrawlParams', () => {
  describe('defaults', () => {
    it('returns documented defaults when given nothing', () => {
      const r = normalizeCrawlParams();
      assert.deepEqual(r, {
        depth: 2,
        maxPages: 50,
        delay: 1000,
        throttle: 0,
        maxConcurrent: 3,
        checkRobots: undefined,
      });
    });

    it('keeps valid values unchanged', () => {
      const r = normalizeCrawlParams({ depth: 3, maxPages: 20, delay: 1500 });
      assert.equal(r.depth, 3);
      assert.equal(r.maxPages, 20);
      assert.equal(r.delay, 1500);
    });
  });

  describe('depth clamping', () => {
    it('maps NaN depth to default 2', () => {
      assert.equal(normalizeCrawlParams({ depth: 'abc' }).depth, 2);
      assert.equal(normalizeCrawlParams({ depth: NaN }).depth, 2);
    });

    it('maps negative depth to default 2', () => {
      assert.equal(normalizeCrawlParams({ depth: -5 }).depth, 2);
    });

    it('caps depth at maxDepthCap', () => {
      assert.equal(normalizeCrawlParams({ depth: 999 }).depth, 10);
      // custom cap respected
      assert.equal(normalizeCrawlParams({ depth: 999 }, { maxDepthCap: 5 }).depth, 5);
    });
  });

  describe('maxPages clamping', () => {
    it('maps NaN/undefined maxPages to 50', () => {
      assert.equal(normalizeCrawlParams({ maxPages: 'abc' }).maxPages, 50);
      assert.equal(normalizeCrawlParams({}).maxPages, 50);
    });

    it('maps maxPages below 1 to 50', () => {
      assert.equal(normalizeCrawlParams({ maxPages: 0 }).maxPages, 50);
      assert.equal(normalizeCrawlParams({ maxPages: -3 }).maxPages, 50);
    });

    it('caps maxPages at maxPagesCap', () => {
      assert.equal(normalizeCrawlParams({ maxPages: 999 }).maxPages, 50);
      assert.equal(normalizeCrawlParams({ maxPages: 999 }, { maxPagesCap: 10 }).maxPages, 10);
    });
  });

  describe('delay clamping', () => {
    it('maps NaN delay to minDelay', () => {
      assert.equal(normalizeCrawlParams({ delay: NaN }).delay, 1000);
    });

    it('maps delay below minDelay to minDelay', () => {
      assert.equal(normalizeCrawlParams({ delay: 100 }).delay, 1000); // below 1000 default
    });

    it('respects custom minDelay', () => {
      assert.equal(normalizeCrawlParams({ delay: 50 }, { minDelay: 100 }).delay, 100);
    });

    it('caps delay at MAX_CRAWL_DELAY_MS (10 min)', () => {
      assert.equal(normalizeCrawlParams({ delay: 999999999999 }).delay, 600000);
      // also at the exact cap
      assert.equal(normalizeCrawlParams({ delay: 600000 }).delay, 600000);
      // and above cap
      assert.equal(normalizeCrawlParams({ delay: 600001 }).delay, 600000);
    });
  });

  describe('throttle clamping', () => {
    it('maps NaN/negative throttle to 0', () => {
      assert.equal(normalizeCrawlParams({ throttle: NaN }).throttle, 0);
      assert.equal(normalizeCrawlParams({ throttle: -1 }).throttle, 0);
    });

    it('caps throttle at 600000', () => {
      assert.equal(normalizeCrawlParams({ throttle: 999999 }).throttle, 600000);
    });

    it('keeps valid throttle within range', () => {
      assert.equal(normalizeCrawlParams({ throttle: 500 }).throttle, 500);
    });
  });

  describe('maxConcurrent clamping', () => {
    it('maps NaN/<1 maxConcurrent to 3', () => {
      assert.equal(normalizeCrawlParams({ maxConcurrent: NaN }).maxConcurrent, 3);
      assert.equal(normalizeCrawlParams({ maxConcurrent: 0 }).maxConcurrent, 3);
    });

    it('caps maxConcurrent at 10', () => {
      assert.equal(normalizeCrawlParams({ maxConcurrent: 20 }).maxConcurrent, 10);
    });

    it('keeps valid maxConcurrent', () => {
      assert.equal(normalizeCrawlParams({ maxConcurrent: 5 }).maxConcurrent, 5);
    });
  });

  describe('kebab → camel normalization', () => {
    it('reads throttle-delay as throttle', () => {
      assert.equal(normalizeCrawlParams({ 'throttle-delay': 250 }).throttle, 250);
    });

    it('reads max-concurrent as maxConcurrent', () => {
      assert.equal(normalizeCrawlParams({ 'max-concurrent': 7 }).maxConcurrent, 7);
    });

    it('reads check-robots as checkRobots', () => {
      assert.equal(normalizeCrawlParams({ 'check-robots': true }).checkRobots, true);
    });

    it('coerces checkRobots to boolean', () => {
      assert.equal(normalizeCrawlParams({ checkRobots: 'yes' }).checkRobots, true);
      assert.equal(normalizeCrawlParams({ checkRobots: 0 }).checkRobots, false);
    });

    it('camel keys take precedence over kebab', () => {
      const r = normalizeCrawlParams({ throttle: 100, 'throttle-delay': 400 });
      assert.equal(r.throttle, 100);
    });
  });
});
