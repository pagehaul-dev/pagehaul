// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fetchRobotsTxt } from '../../lib/robots.mjs';

describe('Issue #5 — robots.txt cache', () => {
  it('fetchRobotsTxt can be imported without errors', () => {
    assert.equal(typeof fetchRobotsTxt, 'function');
  });

  it('fetchRobotsTxt returns default rules for invalid URL', async () => {
    const result = await fetchRobotsTxt('https://nonexistent.invalid/robots.txt');
    assert.deepEqual(result, { disallow: [], allow: [], sitemap: null });
  });
});
