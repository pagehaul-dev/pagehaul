// SPDX-License-Identifier: MIT
// Pin: vault-content leak guard in scripts/detect-private.mjs.
// why: GENERATED_PUBLIC_OUTPUTS (root CLAUDE/AGENTS.md, src/README|SECURITY|QUICKSTART|SKILL,
// NOTICE, THIRD_PARTY_LICENSES) must be clean of `.vault/` references and
// VAULT-ONLY marker residue — sync-docs strips the markers, so a leak means
// private content reached the public surface.
// Mutation: guard block (GENERATED_PUBLIC_OUTPUTS.test gate) removed → this file RED → restored.
// NOTE: no secret-shaped literals appear here (this file is self-scanned by detect-private).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const SCANNER = join(REPO_ROOT, 'scripts', 'detect-private.mjs');

function scan(files, cwd) {
  const res = spawnSync('node', [SCANNER, ...files], {
    cwd,
    encoding: 'utf8',
  });
  // The scanner's report goes to stderr — check both streams.
  return { status: res.status, stdout: `${res.stdout || ''}${res.stderr || ''}` };
}

describe('vault-content leak guard', () => {
  it('flags a .vault/ reference in root CLAUDE.md', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'vaultpin-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'CLAUDE.md'), '# generated\nSee .vault/AGENTS.md for context\n');
    const r = scan(['CLAUDE.md'], dir);
    assert.strictEqual(r.status, 1, `expected block, got: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /vault-content leak/);
  });

  it('flags VAULT-ONLY marker residue in src/README.md', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'vaultpin-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'README.md'), '# readme\n<!-- VAULT-ONLY -->\ninternal note\n');
    const r = scan(['src/README.md'], dir);
    assert.strictEqual(r.status, 1, `expected block, got: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /vault-content leak/);
  });

  it('passes a clean generated output (no false positive)', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'vaultpin-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'CLAUDE.md'), '# generated\nClean public content, no markers.\n');
    const r = scan(['CLAUDE.md'], dir);
    assert.strictEqual(r.status, 0, `expected clean, got: ${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /vault-content leak/);
  });

  it('does not apply the guard to non-generated files', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'vaultpin-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    // docs/CONFIGURATION.md legitimately documents PAGEHAUL_* vars; a `.vault/`
    // mention there is out of the guard's narrow scope by design.
    writeFileSync(join(dir, 'notes.md'), 'mention .vault/ here is fine\n');
    const r = scan(['notes.md'], dir);
    assert.doesNotMatch(r.stdout, /vault-content leak/);
  });
});
