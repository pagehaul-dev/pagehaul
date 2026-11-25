// SPDX-License-Identifier: MIT
/**
 * Pin: reference-transaction blocks real trunk deletions (fail-safe posture).
 *
 * WHY: the hook guards refs/heads/main|master deletion (the 2026-09-11 v3
 * cleanup incident). It blocks ANY new=zero on a protected ref — the
 * fail-safe choice. `git pack-refs` (run by `git gc`) also presents new=zero
 * for the loose-entry removal (txn 2 of two), so the hook over-blocks `git
 * gc` (loose refs stay unpacked, gc exits nonzero). That is a known,
 * documented cosmetic cost: the two pack-refs transactions are separate hook
 * invocations, so no per-invocation old/new test and no packed-refs-file
 * test can distinguish the loose removal from `branch -D` without risking a
 * real deletion (a packed-refs check waves through `branch -D` of a packed
 * trunk; a cross-invocation marker file can go stale after a crash). The
 * guard stays fail-safe — never miss a real trunk deletion — over-block gc.
 * Maintainer workaround for the gc cost: `git -c core.hooksPath=/dev/null gc`.
 *
 * This pin proves the fail-safe contract so a future loosening that drops
 * the block arm re-opens the trunk-deletion hole, and a broadening that
 * blocks non-protected refs breaks feature-branch cleanup:
 *   - real deletion   (old=nonzero, new=zero, main)   -> exit 1 (blocked)
 *   - ref update      (old=nonzero, new=nonzero, main)-> exit 0
 *   - feature delete  (old=nonzero, new=zero, feature)-> exit 0
 *   - master deletion (old=nonzero, new=zero, master) -> exit 1 (protected)
 *
 * Mutation-proven: removing the `new=zero` block arm fails tests 1 and 4
 * RED; broadening the ref match to all refs fails test 3 RED.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const HOOK = join(ROOT, '.githooks', 'reference-transaction');

const ZERO = '0000000000000000000000000000000000000000';
const A = '1111111111111111111111111111111111111111';
const B = '2222222222222222222222222222222222222222';

/** Run the hook in the "prepared" state with the given stdin lines. */
function runHook(stdin) {
  return spawnSync('sh', [HOOK, 'prepared'], { input: stdin, encoding: 'utf8' });
}

test('real trunk deletion (old=nonzero, new=zero, main) is blocked', () => {
  // why: the load-bearing arm — the 2026-09-11 incident. Dropping this arm
  // re-opens the trunk-deletion hole.
  const r = runHook(`${A} ${ZERO} refs/heads/main\n`);
  assert.equal(r.status, 1, `deletion must be blocked, got exit ${r.status}`);
  assert.match(r.stderr, /BLOCKED: refusing to delete protected branch refs\/heads\/main/);
});

test('ref update (old=nonzero, new=nonzero) passes', () => {
  // why: a normal commit to main updates the ref; the guard must not block it
  // (that surface is the pre-commit hook's job, not this one).
  const r = runHook(`${A} ${B} refs/heads/main\n`);
  assert.equal(r.status, 0, `update must pass, got exit ${r.status}: ${r.stderr}`);
});

test('non-protected ref deletion passes', () => {
  // why: the guard is scoped to main/master only; feature-branch cleanup must
  // not be caught by a too-broad trigger.
  const r = runHook(`${A} ${ZERO} refs/heads/feature/foo\n`);
  assert.equal(r.status, 0, `feature delete must pass, got exit ${r.status}: ${r.stderr}`);
});

test('master deletion is blocked (protected alias)', () => {
  // why: master is the alternate trunk name; the guard must cover both.
  const r = runHook(`${A} ${ZERO} refs/heads/master\n`);
  assert.equal(r.status, 1, `master delete must be blocked, got exit ${r.status}`);
  assert.match(r.stderr, /BLOCKED: refusing to delete protected branch refs\/heads\/master/);
});

test('pack-refs loose-removal shape is over-blocked (known fail-safe cost)', () => {
  // why: documents the deliberate posture. pack-refs txn 2 presents old=oid,
  // new=zero for main — byte-identical to a real deletion — so the fail-safe
  // hook blocks it (gc exits nonzero). This is the accepted cosmetic cost,
  // not a bug to "fix" with an unsafe discriminator. If this test ever goes
  // GREEN (exit 0), someone loosened the guard — re-check the trunk-deletion
  // arm still holds before keeping that change.
  const r = runHook(`${A} ${ZERO} refs/heads/main\n`);
  assert.equal(r.status, 1, `fail-safe over-block must hold, got exit ${r.status}`);
});
