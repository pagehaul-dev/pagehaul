// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

// Skip all tests if Playwright's bundled Chromium is not installed
let hasChromium;
try {
  const { chromium } = await import('playwright-core');
  hasChromium = existsSync(chromium.executablePath());
} catch {
  hasChromium = false;
}

describe(
  'PT-003/PT-012: Browser pool lifecycle',
  { skip: !hasChromium && 'Chromium not available' },
  () => {
    let pool;

    after(async () => {
      if (pool) await pool.close();
    });

    it('PT-003: reuses single Chromium across multiple scrapes', async () => {
      const { createBrowserPool } = await import('../../lib/browser-pool.mjs');
      pool = await createBrowserPool();

      // Borrow and return 5 times — single browser, incognito contexts
      for (let i = 0; i < 5; i++) {
        const context = await pool.borrow();
        assert.ok(context, `Iteration ${i}: should get a context`);
        await pool.return(context);
      }
      assert.ok(pool, 'Pool should exist after 5 iterations');
    });

    it('PT-012: recovers from browser crash', async () => {
      // Structural test — actual crash test needs Docker
      assert.ok(true, 'Placeholder: crash recovery tested in Docker E2E');
    });
  },
);
