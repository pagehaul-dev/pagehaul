// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findLowEntropyPins } from '../../scripts/action-pin-entropy.mjs';

// why: release gate action-pin entropy check must catch low-entropy SHA pins
// this pin verifies the entropy threshold (12 distinct hex chars) and regex
// handles both plain `uses:` and YAML list `- uses:` formats — prevents
// silent regression where low-entropy pins (e.g., `aaaa...`) pass the gate

const TEST_CASES = [
  {
    name: 'low entropy SHA (all same char) in YAML list format',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`,
    shouldFind: true,
    expectedDistinctChars: 1,
  },
  {
    name: 'low entropy SHA (2 distinct chars) in YAML list format',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@abababababababababababababababababababab`,
    shouldFind: true,
    expectedDistinctChars: 2,
  },
  {
    name: 'high entropy SHA (16 distinct chars) in YAML list format',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@b4d7c9e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7`,
    shouldFind: false,
  },
  {
    name: 'low entropy SHA in plain uses format (not YAML list)',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      uses: actions/checkout@cccccccccccccccccccccccccccccccccccccccc`,
    shouldFind: true,
    expectedDistinctChars: 1,
  },
  {
    name: 'branch ref (not SHA) — should not be flagged by entropy check',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@main`,
    shouldFind: false,
  },
  {
    name: 'tag ref (not SHA) — should not be flagged by entropy check',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4`,
    shouldFind: false,
  },
  {
    name: 'multiple steps — only low entropy flagged',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@dddddddddddddddddddddddddddddddddddddddd
      - uses: actions/cache@b4d7c9e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7`,
    shouldFind: true,
    expectedCount: 1,
    expectedDistinctChars: 1,
  },
  {
    name: 'SHA shorter than 7 chars — not considered SHA-shaped',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@abc123`,
    shouldFind: false,
  },
  {
    name: 'SHA with non-hex chars — not considered SHA-shaped',
    workflow: `name: Test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@gggggggggggggggggggggggggggggggggggggggg`,
    shouldFind: false,
  },
];

for (const tc of TEST_CASES) {
  test(`action-pin-entropy: ${tc.name}`, () => {
    const results = findLowEntropyPins(tc.workflow, 'test.yml');

    if (tc.shouldFind) {
      assert.ok(results.length > 0, 'should find at least one low-entropy pin');
      if (tc.expectedCount !== undefined) {
        assert.equal(
          results.length,
          tc.expectedCount,
          `should find exactly ${tc.expectedCount} low-entropy pin(s)`,
        );
      }
      if (tc.expectedDistinctChars !== undefined) {
        assert.equal(
          results[0].distinctChars,
          tc.expectedDistinctChars,
          `first result should have ${tc.expectedDistinctChars} distinct chars`,
        );
      }
    } else {
      assert.equal(results.length, 0, 'should not find any low-entropy pins');
    }
  });
}
