// SPDX-License-Identifier: MIT
// Pin: sync-docs stripVaultSections must fail closed on structural defects.
// The load-bearing case is cross-block over-strip: a deleted closer used to
// make the lazy regex eat the NEXT block's opener+closer, deleting public
// text between them with exit 0. The stack parser must throw instead.

import test from 'node:test';
import assert from 'node:assert/strict';
import { stripVaultSections } from '../../scripts/sync-docs.mjs';

test('strips a valid block and keeps public text', () => {
  const input = 'before\n<!-- VAULT-ONLY: x -->\nSECRET\n<!-- /VAULT-ONLY: x -->\nafter';
  const out = stripVaultSections(input);
  assert.ok(!out.includes('SECRET'), 'private body must be removed');
  assert.ok(out.includes('before') && out.includes('after'), 'public text kept');
});

test('strips multiple valid blocks, keeps public text between', () => {
  const input =
    'A\n<!-- VAULT-ONLY: one -->\nS1\n<!-- /VAULT-ONLY: one -->\nMIDDLE\n<!-- VAULT-ONLY: two -->\nS2\n<!-- /VAULT-ONLY: two -->\nB';
  const out = stripVaultSections(input);
  assert.ok(!out.includes('S1') && !out.includes('S2'), 'both bodies removed');
  assert.ok(out.includes('MIDDLE'), 'public text between blocks kept');
});

test('cross-block: deleted closer throws instead of over-stripping public text', () => {
  // First closer is missing. Old lazy regex paired opener1 with closer2 and
  // silently deleted PUBLIC_BELOW. The stack parser sees opener2 while the
  // stack is non-empty and throws (nested), so nothing is emitted.
  const input =
    'TOP\n<!-- VAULT-ONLY: one -->\nSECRET1\n<!-- VAULT-ONLY: two -->\nPUBLIC_BELOW\n<!-- /VAULT-ONLY: two -->\nBOTTOM';
  assert.throws(() => stripVaultSections(input), /nested|unclosed/);
});

test('unclosed opener throws', () => {
  const input = 'A\n<!-- VAULT-ONLY: x -->\nSECRET\nB';
  assert.throws(() => stripVaultSections(input), /unclosed/);
});

test('closer without opener throws', () => {
  const input = 'A\n<!-- /VAULT-ONLY: x -->\nB';
  assert.throws(() => stripVaultSections(input), /closer without opener/);
});

test('nested blocks throw', () => {
  const input =
    'A\n<!-- VAULT-ONLY: a -->\n<!-- VAULT-ONLY: b -->\nS\n<!-- /VAULT-ONLY: b -->\n<!-- /VAULT-ONLY: a -->\nB';
  assert.throws(() => stripVaultSections(input), /nested/);
});

test('malformed opener (space before colon) throws via residue guard', () => {
  // TOKEN does not consume `<!-- VAULT-ONLY : x -->`; without the residue
  // guard its body would ship publicly. No closer present, so the stack is
  // empty at EOF — only the residue check catches this.
  const input = 'A\n<!-- VAULT-ONLY : x -->\nSECRET\nB';
  assert.throws(() => stripVaultSections(input), /malformed/);
});
