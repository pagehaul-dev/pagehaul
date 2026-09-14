// SPDX-License-Identifier: MIT
// why: campaign v4 (2026-09-14, F23) — cdp.mjs destructured { default: browserModule }
// from browser.mjs, which has NO default export, so browserModule was undefined and
// browserModule._setupSsrfRoute(ctx) threw TypeError on the SSRF-route line for any
// CDP connection with ≥1 existing context — the security feature crashed instead of
// applying. Source-text asserts are the mock-free surrogate on this Node (24.16, no
// mock.module): they pin the import shape the route behavior depends on.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

describe('CDP SSRF route import contract (F23)', () => {
  it('browser.mjs exports _setupSsrfRoute as a named export with no default', async () => {
    const mod = await import('../lib/browser.mjs');
    assert.equal(mod.default, undefined);
    assert.equal(typeof mod._setupSsrfRoute, 'function');
  });

  it('cdp.mjs imports _setupSsrfRoute by name, never a nonexistent default', () => {
    const src = readFileSync(new URL('../lib/cdp.mjs', import.meta.url), 'utf8');
    assert.ok(
      src.includes('const { _setupSsrfRoute } = await import'),
      'cdp.mjs must destructure the named export from browser.mjs',
    );
    assert.ok(
      !src.includes('default: browserModule'),
      'cdp.mjs must not destructure a default export browser.mjs does not provide (F23 regression)',
    );
  });

  it('cdp.mjs calls _setupSsrfRoute directly on each existing context', () => {
    const src = readFileSync(new URL('../lib/cdp.mjs', import.meta.url), 'utf8');
    assert.ok(
      src.includes('await _setupSsrfRoute(ctx);'),
      'route setup must call the imported function directly, not through a module object',
    );
  });
});
