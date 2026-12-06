// SPDX-License-Identifier: MIT
// ─── first-push gate (Task 3) ───
// Pins the controller's three acceptance shapes:
//   (a) marker absent + --no-tty → exit 0, warning on stderr
//   (b) marker present → exit 0, silent
//   (c) .githooks/* free of CR; .gitattributes carries *.sh text eol=lf
// Marker: .git/guardrail-seen, next to the repo's .git dir.
//
// why the real marker file: the gate's contract IS the marker. Testing through
// an env-override seam would test the seam, not the gate. Each test unlinks the
// marker first, so tests are order-independent and leave the repo clean.

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, unlinkSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const MARKER = join(ROOT, '.git', 'guardrail-seen');
const GATE = join(ROOT, 'scripts', 'first-push-gate.mjs');
const GITHOOKS = join(ROOT, '.githooks');
const GITATTRIBUTES = join(ROOT, '.gitattributes');

function unlinkMarker() {
  if (existsSync(MARKER)) unlinkSync(MARKER);
}

/** Run the gate script, capturing both streams regardless of exit code. */
function runGate(...args) {
  const res = spawnSync('node', [GATE, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  // res.status is null when killed by a signal — treat as a hard failure
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

describe('first-push gate', () => {
  beforeEach(unlinkMarker);
  afterEach(unlinkMarker);

  it('--check: marker absent → exit 1', () => {
    const result = runGate('--check');
    assert.equal(result.status, 1);
  });

  it('--check: marker present → exit 0', () => {
    writeFileSync(MARKER, '');
    const result = runGate('--check');
    assert.equal(result.status, 0);
  });

  it('marker absent + --no-tty → exit 0 with warning', () => {
    const result = runGate('--no-tty');
    assert.equal(result.status, 0);
    assert.ok(result.stderr.length > 0, 'expected a warn + proceed warning on stderr');
    assert.ok(existsSync(MARKER), 'gate should touch the marker after passing');
  });

  it('marker present → exit 0, silent on stdout and stderr', () => {
    writeFileSync(MARKER, '');
    const result = runGate();
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  it('hook files contain no CR characters', () => {
    for (const name of readdirSync(GITHOOKS)) {
      const path = join(GITHOOKS, name);
      const content = readFileSync(path, 'utf8');
      assert.ok(!content.includes('\r'), `${name} contains CR characters — hooks must be LF-only`);
    }
  });

  it('.gitattributes contains the *.sh text eol=lf rule', () => {
    const content = readFileSync(GITATTRIBUTES, 'utf8');
    assert.ok(
      content.includes('*.sh text eol=lf'),
      '.gitattributes missing the *.sh text eol=lf rule',
    );
  });

  it('.gitattributes contains the .githooks/* text eol=lf rule', () => {
    const content = readFileSync(GITATTRIBUTES, 'utf8');
    assert.ok(
      content.includes('.githooks/* text eol=lf'),
      '.gitattributes missing the .githooks/* text eol=lf rule',
    );
  });
});
