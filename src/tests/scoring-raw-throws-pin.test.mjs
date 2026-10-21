// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreContentRecall, saveGolden } from '../lib/scoring.mjs';
import {
  PagehaulError,
  INVALID_SCORING_METHOD,
  INVALID_SITE_ID,
  PATH_TRAVERSAL,
} from '../lib/errors.mjs';

// why: scoring.mjs threw raw strings at 4 sites (FL-29, audit-suite remediation)
// this pin loops the 3 triggerable throw sites and asserts they now throw coded PagehaulErrors
// with the correct code and message — prevents silent reversion to raw throws
// note: the 4th throw site (path traversal via resolved realpath) requires a symlink
// attack setup and is not easily triggerable in a unit test; it's covered by the
// pattern match on the other PATH_TRAVERSAL throws which share the same error code

const THROW_SITES = [
  {
    name: 'unknown scoring method',
    fn: () => scoreContentRecall('a', 'b', 'unknown'),
    expectedCode: INVALID_SCORING_METHOD,
    expectedMessagePart: 'Unknown scoring method: unknown',
  },
  {
    name: 'invalid siteId pattern',
    fn: async () => await saveGolden('../../etc/passwd', 'auto', 'test'),
    expectedCode: INVALID_SITE_ID,
    expectedMessagePart: 'Invalid siteId or tier',
  },
  {
    name: 'invalid tier pattern',
    fn: async () => await saveGolden('test-site', '../../etc/passwd', 'test'),
    expectedCode: INVALID_SITE_ID,
    expectedMessagePart: 'Invalid siteId or tier',
  },
];

for (const site of THROW_SITES) {
  test(`pin: ${site.name} throws coded PagehaulError`, async () => {
    let threw = false;
    try {
      await site.fn();
    } catch (err) {
      threw = true;
      assert.ok(
        err instanceof PagehaulError,
        `${site.name}: must throw PagehaulError, got ${err?.constructor?.name}`,
      );
      assert.equal(err.code, site.expectedCode, `${site.name}: code must be ${site.expectedCode}`);
      assert.ok(
        err.message.includes(site.expectedMessagePart),
        `${site.name}: message must include "${site.expectedMessagePart}"`,
      );
      assert.ok(
        err.fullMessage.startsWith(`[${site.expectedCode}]`),
        `${site.name}: fullMessage must have code prefix`,
      );
    }
    assert.ok(threw, `${site.name}: must throw`);
  });
}

// Separate test for PATH_TRAVERSAL code being used in getGoldenPath (source-shape pin)
test('pin: getGoldenPath uses PATH_TRAVERSAL code for path traversal throws', async () => {
  // why: verify the two throw sites in getGoldenPath both use PATH_TRAVERSAL code
  // (the code pattern is what matters; triggering the realpath escape requires symlinks)
  const source = await import('node:fs/promises').then((fs) =>
    fs.readFile(new URL('../lib/scoring.mjs', import.meta.url), 'utf8'),
  );
  // Both throw sites in getGoldenPath should use PATH_TRAVERSAL
  const pattern = `throw new PagehaulError\\(${PATH_TRAVERSAL}`;
  const traversalThrows = source.match(new RegExp(pattern, 'g')) || [];
  assert.equal(traversalThrows.length, 2, 'getGoldenPath must have 2 PATH_TRAVERSAL throw sites');
});
