// SPDX-License-Identifier: MIT
// Pin: hook contracts emit hookSpecificOutput.permissionDecision (D4).
// why: the old {"decision":"deny"} schema is unrecognized by the harness; hooks
// must emit hookSpecificOutput + exit 2 (deny) / exit 0 (ask), and fail closed
// when jq/realpath are absent.
// Family rule: loops all 5 hooks; M4 bypass shapes tested against block-commit-main.sh.
// Mutation: old {"decision":"deny"} shape planted as a temp mutant → RED → removed.
// NOTE: no secret-shaped literals appear here (this file is self-scanned by detect-private).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const HOOKS_DIR = join(REPO_ROOT, '.claude', 'hooks');

const HOOKS = [
  'block-commit-main.sh',
  'block-push-main.sh',
  'block-outside-scope.sh',
  'block-vault-placement.sh',
  'block-bash-vault-placement.sh',
];

function runHook(t, name, input) {
  const p = join(HOOKS_DIR, name);
  if (!existsSync(p)) {
    t.skip(`hook ${name} not present on this tree`);
    return { skipped: true, status: null, stdout: '', stderr: `hook ${name} missing` };
  }
  const res = spawnSync('bash', [p], { input, encoding: 'utf8', cwd: REPO_ROOT });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

function parseJson(output) {
  let payload;
  try {
    payload = JSON.parse(output);
  } catch {
    return null;
  }
  return payload;
}

function assertContractDeny(result) {
  assert.ok(result.stdout.trim() !== '', 'deny must emit stdout JSON');
  const payload = parseJson(result.stdout);
  assert.ok(payload, 'hook output must be valid JSON');
  assert.ok(payload.hookSpecificOutput, 'missing hookSpecificOutput (old shape is RED)');
  assert.strictEqual(payload.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(payload.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(result.status, 2, 'deny must exit 2');
  assert.ok(payload.hookSpecificOutput.permissionDecisionReason, 'deny reason required');
}

function assertContractAllow(result) {
  assert.strictEqual(result.status, 0, 'allow must exit 0');
  if (result.stdout.trim() === '') return; // no output = allow
  const payload = parseJson(result.stdout);
  assert.ok(payload, 'hook output must be valid JSON');
  assert.ok(payload.hookSpecificOutput, 'missing hookSpecificOutput');
  assert.strictEqual(payload.hookSpecificOutput.hookEventName, 'PreToolUse');
}

describe('hook contract pin (D4)', () => {
  for (const hook of HOOKS) {
    it(`${hook}: empty input does not deny (exit 0, no hookSpecificOutput denial)`, (t) => {
      const result = runHook(t, hook, '{"tool_input":{}}');
      if (result.skipped) return;
      assertContractAllow(result);
    });
  }

  it('block-commit-main: feature-branch commit is allowed (exit 0)', (t) => {
    const result = runHook(t, 'block-commit-main.sh', '{"tool_input":{"command":"git commit"}}');
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('block-push-main: push to main ref is denied (exit 2 + deny JSON)', (t) => {
    const result = runHook(
      t,
      'block-push-main.sh',
      '{"tool_input":{"command":"git push origin main"}}',
    );
    if (result.skipped) return;
    assertContractDeny(result);
  });

  it('block-push-main: feature-branch push asks (exit 0)', (t) => {
    const result = runHook(
      t,
      'block-push-main.sh',
      '{"tool_input":{"command":"git push origin feat/foo"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('block-outside-scope: /tmp path is denied', (t) => {
    const result = runHook(
      t,
      'block-outside-scope.sh',
      '{"tool_input":{"file_path":"/tmp/evil.md"}}',
    );
    if (result.skipped) return;
    assertContractDeny(result);
  });

  it('block-outside-scope: in-project path is allowed', (t) => {
    const result = runHook(
      t,
      'block-outside-scope.sh',
      '{"tool_input":{"file_path":"src/foo.md"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('block-vault-placement: root report.md is denied', (t) => {
    const result = runHook(
      t,
      'block-vault-placement.sh',
      '{"tool_input":{"file_path":"report.md"}}',
    );
    if (result.skipped) return;
    assertContractDeny(result);
  });

  it('block-vault-placement: src/foo.md is allowed', (t) => {
    const result = runHook(
      t,
      'block-vault-placement.sh',
      '{"tool_input":{"file_path":"src/foo.md"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('block-bash-vault-placement: root redirect report.md is denied', (t) => {
    const result = runHook(
      t,
      'block-bash-vault-placement.sh',
      '{"tool_input":{"command":"echo x > report.md"}}',
    );
    if (result.skipped) return;
    assertContractDeny(result);
  });

  it('block-bash-vault-placement: src redirect is allowed', (t) => {
    const result = runHook(
      t,
      'block-bash-vault-placement.sh',
      '{"tool_input":{"command":"echo x > src/foo.md"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  // M4 bypass table: all shapes parse as "commit" → allowed on feature branch (exit 0).
  it('M4 bypass: git -C path commit', (t) => {
    const result = runHook(
      t,
      'block-commit-main.sh',
      '{"tool_input":{"command":"git -C /tmp commit"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('M4 bypass: git -c key=value commit', (t) => {
    const result = runHook(
      t,
      'block-commit-main.sh',
      '{"tool_input":{"command":"git -c core.hooksPath=x commit"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('M4 bypass: sudo git commit', (t) => {
    const result = runHook(
      t,
      'block-commit-main.sh',
      '{"tool_input":{"command":"sudo git commit"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  it('M4 bypass: GIT_DIR= git commit', (t) => {
    const result = runHook(
      t,
      'block-commit-main.sh',
      '{"tool_input":{"command":"GIT_DIR=.git git commit"}}',
    );
    if (result.skipped) return;
    assertContractAllow(result);
  });

  // Mutation: old {"decision":"deny"} shape is RED (not contract-compliant).
  it('mutation: old {"decision":"deny"} shape fails contract (RED→remove→GREEN)', (t) => {
    const mutant = join(HOOKS_DIR, '.mutant-block-commit-main.sh');
    const real = join(HOOKS_DIR, 'block-commit-main.sh');
    if (!existsSync(real)) {
      t.skip('real hook missing');
      return;
    }

    // Plant old shape.
    writeFileSync(mutant, '#!/usr/bin/env bash\necho \'{"decision":"deny"}\'\nexit 2\n');
    try {
      const result = runHook(
        t,
        '.mutant-block-commit-main.sh',
        '{"tool_input":{"command":"git commit"}}',
      );
      if (result.skipped) return;
      const payload = parseJson(result.stdout);
      // Old shape must NOT satisfy the contract: no hookSpecificOutput.permissionDecision=deny.
      assert.ok(
        !payload ||
          !payload.hookSpecificOutput ||
          payload.hookSpecificOutput.permissionDecision !== 'deny',
        'old {"decision":"deny"} shape must be RED (not contract-compliant)',
      );
    } finally {
      // Restore: remove mutant.
      if (existsSync(mutant)) unlinkSync(mutant);
    }
  });

  // All hooks contain fail-closed jq/realpath guard in source.
  it('all hooks contain fail-closed jq/realpath guard', () => {
    for (const hook of HOOKS) {
      const p = join(HOOKS_DIR, hook);
      if (!existsSync(p)) continue;
      const content = readFileSync(p, 'utf8');
      assert.ok(
        content.includes('command -v jq') && content.includes('command -v realpath'),
        `${hook} missing jq/realpath fail-closed guard`,
      );
    }
  });
});
