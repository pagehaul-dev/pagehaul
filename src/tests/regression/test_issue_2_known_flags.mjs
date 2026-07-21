// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../../lib/args.mjs';

describe('Issue #2 — --host, --port, --delay are known flags', () => {
  it('does not flag --host, --port, --delay as unknown', () => {
    const result = parseArgs([
      'https://example.com',
      '--host=0.0.0.0',
      '--port=8080',
      '--delay=2000',
    ]);
    assert.equal(result._unknown, undefined);
  });

  it('parses values correctly', () => {
    const result = parseArgs([
      'https://example.com',
      '--host=0.0.0.0',
      '--port=8080',
      '--delay=2000',
    ]);
    assert.equal(result.url, 'https://example.com');
    assert.equal(result.host, '0.0.0.0');
    assert.equal(result.port, '8080');
    assert.equal(result.delay, '2000');
  });

  it('works with subcommand prefix', () => {
    const result = parseArgs(['serve', '--host=0.0.0.0', '--port=8080']);
    assert.equal(result.subcommand, 'serve');
    assert.equal(result.host, '0.0.0.0');
    assert.equal(result.port, '8080');
    assert.equal(result._unknown, undefined);
  });
});
