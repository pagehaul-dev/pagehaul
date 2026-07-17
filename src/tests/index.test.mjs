// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../lib/index.mjs';

describe('lib/index.mjs — programmatic API exports', () => {
  it('exports all expected symbols', () => {
    const expected = [
      'validateUrl',
      'redactUrl',
      'clearDnsCache',
      'autoEscalate',
      'getRetryCount',
      'fetchAndExtract',
      'extractStructured',
      'parseExtractSpec',
      'crawl',
      'fetchSitemap',
      'formatOutput',
      'scrapeUrl',
      'VERSION',
    ];
    for (const name of expected) {
      assert.ok(typeof api[name] !== 'undefined', `Missing export: ${name}`);
    }
  });

  it('exports are functions (except VERSION)', () => {
    const functions = [
      'validateUrl',
      'redactUrl',
      'clearDnsCache',
      'autoEscalate',
      'getRetryCount',
      'fetchAndExtract',
      'extractStructured',
      'parseExtractSpec',
      'crawl',
      'fetchSitemap',
      'formatOutput',
      'scrapeUrl',
    ];
    for (const name of functions) {
      assert.equal(typeof api[name], 'function', `${name} should be a function`);
    }
    assert.equal(typeof api.VERSION, 'string', 'VERSION should be a string');
  });

  it('VERSION matches package.json', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    assert.equal(api.VERSION, pkg.version);
  });
});
