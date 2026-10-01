// SPDX-License-Identifier: MIT
// Standalone probe for the robots glob matcher, run as a child process by
// tests/robots-glob-redos.test.mjs. See that file for what it asserts.
//
// This is a PROGRAM, not a test file, and it has to stay one. When it lived at
// the bottom of the test file, `node robots-glob-redos.test.mjs --sweep` printed
// its result and then went on to RUN THE WHOLE TEST SUITE — which spawned more
// probes, which spawned more probes. The parent saw correct stdout followed by a
// hang. Guarding with `process.exit()` would have hidden that by paper over the
// recursion; a separate file removes the recursion.
import assert from 'node:assert/strict';
import { _globMatchLength } from '../../lib/robots.mjs';

function flag(name, dflt) {
  const i = process.argv.indexOf(name);
  return i === -1 ? dflt : process.argv[i + 1];
}

const n = Number(flag('--path-octets', '320'));
const iterations = Number(flag('--iterations', '2000'));

if (process.argv.includes('--sweep')) {
  // 0..12 wildcards across the cap at 5, plus the `$` forms. Long paths, so the
  // bounded branch is exercised and the unbounded one cannot hide.
  let cases = 0;
  let matched = 0;
  for (let stars = 0; stars <= 12; stars++) {
    const rule = '/' + '*a'.repeat(stars) + '*b';
    const path = '/' + 'a'.repeat(n - 2) + 'c';
    assert.equal(_globMatchLength(rule, path), -1, `expected no match for ${stars} wildcards`);
    cases++;
    _globMatchLength(rule + '$', '/' + 'a'.repeat(n - 1));
    cases++;
    // and the family must still MATCH something — control, not just absence
    assert.ok(_globMatchLength('/*', '/' + 'a'.repeat(n - 1)) > 0, 'a leading `*` must match');
    matched++;
  }
  process.stdout.write(`OK cases=${cases} control=${matched}\n`);
} else {
  const rule = flag('--rule', '/*a*a*a*a*a*b');
  const path = '/' + 'a'.repeat(n - 2) + 'c';
  const t0 = process.hrtime.bigint();
  let len = 0;
  for (let i = 0; i < iterations; i++) len = _globMatchLength(rule, path);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(len, -1, 'a non-matching path must not match');
  process.stdout.write(`OK matches=${len} iterations=${iterations} elapsed_ms=${ms.toFixed(1)}\n`);
}
