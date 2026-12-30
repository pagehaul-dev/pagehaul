// SPDX-License-Identifier: MIT
// runSitemap sanitizes sitemap <loc> URLs before writing them to stdout:
// ANSI/C0/C1 control codes (existing) plus bidi/zero-width override code points
// (item 3: chain stripBidiChars from ssrf.mjs). An attacker-controlled sitemap.xml
// could inject these to cause terminal escape injection or zero-width injection.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let runSitemap;
if (hasMockModule) {
  // fetchSitemap is the only network seam runSitemap uses; mock it to return
  // attacker-laden URLs without any real HTTP. discoverSitemapUrl is stubbed by
  // mockLib (never reached because fetchSitemap returns URLs).
  await mockLib('robots.mjs', {
    fetchSitemap: async () => [
      'http://example.com/normal',
      'http://example.com/\u200Bzero-width',
      'http://example.com/\x1b[31mansi\x1b[0m',
      'http://example.com/\u202Abidi-override\u202C',
    ],
  });
  ({ runSitemap } = await import('../lib/cli-server.mjs'));
}

describe('runSitemap sanitizes URLs before stdout', () => {
  it('strips bidi/zero-width and ANSI/control chars, preserves the URL content', async () => {
    if (!hasMockModule) return;
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    process.env.NODE_ENV = 'test';
    const written = [];
    await runSitemap({ url: 'http://127.0.0.1/sitemap.xml' }, (chunk) => written.push(chunk));
    const out = written.join('');
    assert.ok(!out.includes('\u200B'), 'zero-width char must be stripped');
    assert.ok(!out.includes('\u202A'), 'bidi override must be stripped');
    assert.ok(!out.includes('\u202C'), 'PDF bidi override must be stripped');
    assert.ok(!out.includes('\x1b'), 'ANSI escape must be stripped');
    assert.ok(out.includes('http://example.com/normal'), 'normal URL preserved');
    assert.ok(
      out.includes('http://example.com/zero-width'),
      'zero-width URL content preserved sans control char',
    );
    assert.ok(out.includes('http://example.com/ansi'), 'ANSI URL content preserved sans escapes');
    assert.ok(
      out.includes('http://example.com/bidi-override'),
      'bidi URL content preserved sans override',
    );
  });
});
