// SPDX-License-Identifier: MIT
// Pins the shell-quoting hazard in the CI workflows: a GitHub Actions `${{ }}`
// expression is substituted into the command text BEFORE bash sees it, so it
// lands in the command regardless of the quotes around it and is then subject
// to word splitting (IFS) and pathname expansion (glob). The scanner is
// quote-blind on purpose: quoting cannot mitigate a substitution that happened
// before bash parsed the line.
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
  /\$\{\{\s*(github\.(?:base_ref|ref_name|ref|head_ref|actor|triggering_actor)(?!\w)|github\.event\.)/;

// Quote-blind: GitHub substitutes `${{ }}` into the command text BEFORE bash
// sees it, so a quote does not protect the value — `bash -c "${{ github.actor }}"`
// and `bash -c '...${{ github.actor }}...'` are both substituted first, and the
// substituted value is then word-split/globbed by bash. Every occurrence is
// therefore reported regardless of surrounding quotes; the fix is to route the
// value through env: and reference "$VAR" in the shell.
function interpolationPositions(lines) {
  const out = [];
  for (const line of lines) {
    let i = 0;
    while (i < line.length) {
      if (line.startsWith('${{', i)) {
        const end = line.indexOf('}}', i);
        if (end === -1) break;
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
    if (/^[|>][+-]?$/.test(rest.trim())) {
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

describe('SEC-310: no hazardous GitHub interpolation in run: bodies (quote-blind)', () => {
  it('the workflow directory is actually being scanned', () => {
    // Guards the silent-skip class: an empty/mis-pathed glob makes every
    // assertion below vacuously true.
    assert.ok(workflows.length >= 5, `expected >=5 workflows, found ${workflows.length}`);
  });

  for (const file of workflows) {
    it(`${file} contains no hazardous GitHub interpolation in a run: body`, () => {
      const src = readFileSync(`${WORKFLOW_DIR}/${file}`, 'utf8');
      const offenders = [];
      for (const body of extractRunBodies(src)) {
        for (const { line, expr } of interpolationPositions(body)) {
          if (HAZARDOUS.test(expr)) {
            offenders.push(`${line.trim().slice(0, 90)}   [interp: ${expr}]`);
          }
        }
      }
      assert.deepEqual(
        offenders,
        [],
        `${file} contains a hazardous GitHub interpolation in a run: body. ` +
          `GitHub substitutes expressions into the command text before bash parses it, ` +
          `so quoting does not mitigate; route the value through env: and reference ` +
          `"$VAR" in the shell:\n  ${offenders.join('\n  ')}`,
      );
    });
  }

  it('interpolationPositions reports every interpolation regardless of quotes (control arm)', () => {
    // The control's label is part of its evidence: if the extractor silently
    // returned [] for everything, every test above would pass for the wrong
    // reason. GitHub substitutes expressions into the command text BEFORE bash
    // sees it, so quoting does not mitigate — every occurrence is reported,
    // quoted or not, and quote parity across lines no longer matters.
    assert.equal(interpolationPositions(['podman login -u ${{ github.actor }} --pw']).length, 1);
    assert.equal(interpolationPositions(['podman login -u "${{ github.actor }}" --pw']).length, 1);
    // A quote opened on one line and closed on another: still 1 on the
    // interpolation line — the old quote-parity model reported 0 here and is
    // deliberately gone.
    assert.equal(interpolationPositions(['python3 -c "', '${{ github.actor }}']).length, 1);
    assert.equal(interpolationPositions(['python3 -c "', '${{ github.actor }}', '"']).length, 1);
    // ...and a quote that closes early does not un-report a later interpolation.
    assert.equal(interpolationPositions(['python3 -c "', '"', '${{ github.actor }}']).length, 1);
    // Bash closes a single-quoted region at the NEXT quote even mid-word, so
    // `echo 'it's` is `'it'` + bare `s`; quote-blind, this is flagged on the
    // interpolation line regardless of the quote juggling.
    assert.equal(interpolationPositions(["echo 'it's", '${{ github.actor }}']).length, 1);
  });

  it('HAZARDOUS matches the unconstrained expressions only', () => {
    for (const bad of [
      '${{ github.actor }}',
      '${{ github.triggering_actor }}',
      '${{ github.head_ref }}',
      '${{ github.base_ref }}',
      '${{ github.ref_name }}',
      '${{ github.ref }}',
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
