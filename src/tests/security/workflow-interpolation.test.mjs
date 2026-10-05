// SPDX-License-Identifier: MIT
// Pins the shell-quoting hazard in the CI workflows: a GitHub Actions `${{ }}`
// expression interpolated into a `run:` line is substituted into the command
// text BEFORE bash sees it, so it lands unquoted and is subject to word
// splitting (IFS) and pathname expansion (glob).
//
// why this is a pin and not a code path: the release workflow cannot be
// exercised by the test suite — there is no `podman login`, no GHCR token, and
// no registry to talk to. A behavioural test is impossible, so the contract
// this file enforces is the STATIC one, and a static pin is decorative until
// proven able to fail (see the mutation evidence in plan.md).
//
// Historical trigger: release.yml ran
//   podman login ghcr.io -u ${{ github.actor }} --password-stdin
// unquoted. `${{ github.actor }}` cannot carry whitespace (GitHub
// authenticates it), so word splitting was NOT reachable — but a bot actor
// `github-actions[bot]` contains glob metacharacters, and unquoted expansion
// would have expanded it against the step's cwd, handing `podman login`
// whatever single-character filename matched instead of the actor name.
//
// DELIBERATELY NOT a blanket "quote every interpolation" rule. Fifteen
// `ghcr.io/${{ github.repository }}` sites in release.yml stay unquoted:
// GitHub validates owner and repository names to `[A-Za-z0-9._-]`, so no value
// reachable there can contain a glob or whitespace character. A style rule
// would force a 15-line no-op diff that implies a hazard which cannot occur,
// and — worse — would train reviewers to ignore the real signal. The pin
// encodes the HAZARD (expressions whose values GitHub does not constrain) and
// stays quiet about constrained ones.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WORKFLOW_DIR = fileURLToPath(new URL('../../../.github/workflows/', import.meta.url));

// Expressions GitHub does NOT constrain to a metacharacter-free alphabet.
// `github.event.*` covers every branch of the event payload, including
// PR-title and head-ref fields that a repository visitor fully controls.
const HAZARDOUS =
  /\$\{\{\s*(github\.actor|github\.triggering_actor|github\.head_ref|github\.event\.)/;

// Indices of every `${{ ... }}` occurrence on `line` that sit OUTSIDE a quoted
// region. Quote parity is tracked across the whole run: block, not per line,
// because a block may open a quote on one line (e.g. `python3 -c "`) and close
// it several lines later — per-line parity would mis-read the continuation.
function unquotedPositions(lines) {
  const out = [];
  let quote = null; // "'" | '"' | null
  for (const line of lines) {
    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (quote) {
        if (ch === '\\')
          i += 2; // skip the escaped char inside the quoted region
        else if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '$' && line.startsWith('${{', i)) {
        const end = line.indexOf('}}', i);
        out.push({ line, expr: line.slice(i, end + 2) });
        i = end + 2;
        continue;
      }
      i += 1;
    }
  }
  return out;
}

/**
 * Splits a workflow into its `run:` shell bodies. Handles both the inline form
 * (`run: cmd`) and the block form (`run: |` + indented body). A block ends at
 * the first line that is empty or indented no further than the `run:` key.
 */
function extractRunBodies(src) {
  const lines = src.split('\n');
  const bodies = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)run:(.*)$/.exec(lines[i]);
    if (!m) continue;
    const [, indent, rest] = m;
    if (rest.trim() === '|' || rest.trim() === '>') {
      const body = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const l = lines[j];
        if (l.trim() === '') {
          body.push(l);
          continue;
        }
        if (!l.startsWith(`${indent}  `)) break;
        body.push(l);
      }
      bodies.push(body);
    } else {
      bodies.push([rest]);
    }
  }
  return bodies;
}

const workflows = readdirSync(WORKFLOW_DIR).filter(
  (f) => f.endsWith('.yml') || f.endsWith('.yaml'),
);

describe('SEC-310: GitHub interpolation is quoted in run: shell lines', () => {
  it('the workflow directory is actually being scanned', () => {
    // Guards the silent-skip class: an empty/mis-pathed glob makes every
    // assertion below vacuously true.
    assert.ok(workflows.length >= 5, `expected >=5 workflows, found ${workflows.length}`);
  });

  for (const file of workflows) {
    it(`${file} interpolates no hazardous expression unquoted`, () => {
      const src = readFileSync(`${WORKFLOW_DIR}/${file}`, 'utf8');
      const offenders = [];
      for (const body of extractRunBodies(src)) {
        for (const { line, expr } of unquotedPositions(body)) {
          if (HAZARDOUS.test(expr)) {
            offenders.push(`${line.trim().slice(0, 90)}   [interp: ${expr}]`);
          }
        }
      }
      assert.deepEqual(
        offenders,
        [],
        `${file} interpolates an expression bash will word-split or glob ` +
          `unquoted. Route it through env: and reference "$VAR", or quote the ` +
          `interpolation in place:\n  ${offenders.join('\n  ')}`,
      );
    });
  }

  it('unquotedPositions detects a bare interpolation (control arm)', () => {
    // The control's label is part of its evidence: if the extractor silently
    // returned [] for everything, every test above would pass for the wrong
    // reason. These two cases are what make the extractor trustworthy.
    assert.equal(unquotedPositions(['podman login -u ${{ github.actor }} --pw']).length, 1);
    assert.equal(unquotedPositions(['podman login -u "${{ github.actor }}" --pw']).length, 0);
    // Quote parity carries across lines within one block: `python3 -c "` opens a
    // quoted region on the first line and the interpolation on the next sits
    // inside it, so it is reported as quoted.
    assert.equal(unquotedPositions(['python3 -c "', '${{ github.actor }}']).length, 0);
    assert.equal(unquotedPositions(['python3 -c "', '${{ github.actor }}', '"']).length, 0);
    // ...and once parity returns to unquoted, the next line is flagged again.
    assert.equal(unquotedPositions(['python3 -c "', '"', '${{ github.actor }}']).length, 1);
    // Bash closes a single-quoted region at the NEXT quote even mid-word, so
    // `echo 'it's` is `'it'` + bare `s` — unquoted after it. The scanner models
    // bash here rather than counting quotes naively.
    assert.equal(unquotedPositions(["echo 'it's", '${{ github.actor }}']).length, 1);
  });

  it('HAZARDOUS matches the unconstrained expressions only', () => {
    for (const bad of [
      '${{ github.actor }}',
      '${{ github.triggering_actor }}',
      '${{ github.head_ref }}',
      '${{ github.event.pull_request.title }}',
    ]) {
      assert.ok(HAZARDOUS.test(bad), `${bad} must be treated as hazardous`);
    }
    // Constrained by GitHub validation to [A-Za-z0-9._-] — cannot glob.
    for (const ok of [
      '${{ github.repository }}',
      '${{ github.repository_owner }}',
      '${{ matrix.node }}',
      '${{ github.sha }}',
    ]) {
      assert.ok(!HAZARDOUS.test(ok), `${ok} must NOT be treated as hazardous`);
    }
  });
});
