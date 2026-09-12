// SPDX-License-Identifier: MIT
// ─── CLI flag forwarding family pin (campaign V1) ─────────────────────────────
// why: --capture-xhr was advertised in --help but buildScrapeOpts never forwarded
// it to runScrape, so the flag was silently dead (exit 0, no capture, no warning).
// Family rule: pin the whole browser-mode sibling family (screenshot, session,
// captureXhr, cdpEndpoint) — fixing one call-site while a sibling stays dead
// ships the same bug again through the sibling.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildScrapeOpts } from '../lib/cli-handlers.mjs';

const BASE_EXTRA = {
  maxTierIdx: 4,
  hasCustomHeaders: false,
  customHeaders: undefined,
  screenshot: undefined,
  noRotateUA: undefined,
};

describe('V1: buildScrapeOpts forwards the browser-mode flag family', () => {
  // the family: each advertised flag must appear in the built opts under its opts key
  const CASES = [
    {
      label: 'screenshot',
      merged: {},
      extra: { ...BASE_EXTRA, screenshot: '/tmp/shot.png' },
      key: 'screenshot',
      expected: '/tmp/shot.png',
    },
    {
      label: 'session',
      merged: { session: 'my-session' },
      extra: BASE_EXTRA,
      key: 'session',
      expected: 'my-session',
    },
    {
      label: 'captureXhr',
      merged: { 'capture-xhr': true },
      extra: BASE_EXTRA,
      key: 'captureXhr',
      expected: true,
    },
    {
      label: 'cdpEndpoint',
      merged: { 'cdp-endpoint': 'ws://localhost:9222/devtools/browser/abc' },
      extra: BASE_EXTRA,
      key: 'cdpEndpoint',
      expected: 'ws://localhost:9222/devtools/browser/abc',
    },
  ];

  for (const { label, merged, extra, key, expected } of CASES) {
    it(`forwards ${label} → opts.${key}`, () => {
      const opts = buildScrapeOpts(merged, extra);
      assert.equal(opts[key], expected, `${label} must reach runScrape as opts.${key}`);
    });
  }
});
