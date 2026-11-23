// SPDX-License-Identifier: MIT
// T-4 / F7 envelope superset pin: json/jsonl envelope always carries the required fields,
// tier + waf nested under _meta when scrapeMeta is given, and _truncated/_degraded appear
// exactly when their gates fire. Pins the machine-format contract so a future refactor can't
// silently drop a field consumers parse programmatically.
// why: formatJson builds the envelope; without a pin, removing/reordering a field fails
// silently until a consumer breaks. Real formatOutput path, no mocks, no network.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

const HTML = `<!DOCTYPE html>
<html><head><title>Example Page</title>
<meta name="description" content="A test description.">
<meta property="og:title" content="OG Title">
</head><body>
<article>
<h1>Hello World</h1>
<p>This is real page content with <strong>formatted</strong> text.</p>
<a href="http://example.com/link">Example Link</a>
</article>
</body></html>`;

const REQUIRED = [
  'url',
  'title',
  'description',
  'content',
  'textContent',
  'excerpt',
  'htmlLength',
  'textLength',
  'linkCount',
  'links',
  'metadata',
  'tables',
];

function parseJson(output) {
  return JSON.parse(output);
}

describe('envelope superset (F7 pin)', () => {
  it('json: all required fields present, tier/waf nested under _meta, no signal keys', async () => {
    const out = await formatOutput(HTML, 'http://example.com/page', 'json', {
      scrapeMeta: { tier: 'ultralight', waf: false },
    });
    const env = parseJson(out);

    for (const field of REQUIRED) {
      assert.ok(field in env, `json envelope missing required field: ${field}`);
    }

    assert.deepEqual(env._meta, { tier: 'ultralight', waf: false });
    assert.equal(env._meta.tier, 'ultralight');
    assert.equal(env._meta.waf, false);
    assert.equal(env.url, 'http://example.com/page');
    assert.equal(env.title, 'Example Page');
    assert.equal(env.description, 'A test description.');
    assert.equal(typeof env.content, 'string');
    assert.equal(env.content.length > 0, true);
    assert.equal(env._truncated, undefined);
    assert.equal(env._degraded, undefined);
  });

  it('jsonl: same superset as json (single scrape = one JSON line)', async () => {
    const out = await formatOutput(HTML, 'http://example.com/page', 'jsonl', {
      scrapeMeta: { tier: 'light', waf: true },
    });
    const env = parseJson(out);

    for (const field of REQUIRED) {
      assert.ok(field in env, `jsonl envelope missing required field: ${field}`);
    }
    assert.deepEqual(env._meta, { tier: 'light', waf: true });
    assert.equal(env._truncated, undefined);
    assert.equal(env._degraded, undefined);
  });

  it('no scrapeMeta: no _meta key at all', async () => {
    const out = await formatOutput(HTML, 'http://example.com/page', 'json');
    const env = parseJson(out);
    assert.equal(env._meta, undefined);
    for (const field of REQUIRED) assert.ok(field in env);
  });

  it('size gate fired: _truncated present', async () => {
    const big = 'x'.repeat(600_000);
    const out = await formatOutput(big, 'http://example.com/page', 'json');
    const env = parseJson(out);
    assert.equal(env._truncated, true);
    assert.equal(env.htmlLength, big.length); // true pre-slice length
  });

  it('diagnostics.degraded: _degraded present', async () => {
    const out = await formatOutput(HTML, 'http://example.com/page', 'json', {
      scrapeMeta: { tier: 'balanced', waf: false },
      diagnostics: { degraded: true },
    });
    const env = parseJson(out);
    assert.equal(env._degraded, true);
    assert.deepEqual(env._meta, { tier: 'balanced', waf: false });
  });
});
