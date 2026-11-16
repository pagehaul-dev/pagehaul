// SPDX-License-Identifier: MIT
// Pin for the path-valued flag defect: `--batch urls.txt` parsed to
// {batch: true, url: 'urls.txt'} and then scraped http://urls.txt, because the
// normalizer's URL heuristic ate every value that looked like a host.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { parseArgs, KNOWN_FLAGS, PATH_VALUE_FLAGS } from '../lib/args.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(__dirname, '..', 'scrape.mjs');

function runCli(args) {
  try {
    return {
      stdout: execFileSync(process.execPath, [CLI, ...args], {
        encoding: 'utf8',
        timeout: 10000,
        stdio: ['pipe', 'pipe', 'pipe'],
      }),
      stderr: '',
      exitCode: 0,
    };
  } catch (err) {
    return { stdout: err.stdout || '', stderr: err.stderr || '', exitCode: err.status || 1 };
  }
}

describe('path-valued flags consume their filename', () => {
  // why loop the set: the defect was class-wide, so a per-flag pin is the only shape
  // that catches a new path flag added without the heuristic exemption.
  for (const flag of PATH_VALUE_FLAGS) {
    it(`--${flag} keeps a bare filename as its value`, () => {
      assert.equal(parseArgs([`--${flag}`, 'x.txt'])[flag], 'x.txt');
    });
  }

  // why: a member that is not a known flag is a hard exit 1 at the CLI, so the set
  // must stay inside the flag universe.
  it('every member is a known flag', () => {
    for (const flag of PATH_VALUE_FLAGS) {
      assert.ok(KNOWN_FLAGS.has(flag), `${flag} must appear in KNOWN_FLAGS`);
    }
  });

  // why hand-written: a case derived from the set disappears with the member it covers.
  it('--out consumes report.md (hand-written, not set-derived)', () => {
    assert.equal(parseArgs(['--out', 'report.md']).out, 'report.md');
  });

  // why: the heuristic must survive for genuine URL values — a URL arg is the target,
  // not a flag value, so `--tier light https://x` must keep both.
  // Measured 2026-11-16: the plan's step 6 also expected `--proxy socks5://h:1` to keep
  // its URL, but it does not — the value is left unconsumed and lands as a second
  // positional (`{proxy: true, _unknown: ['socks5://h:1']}`, a loud CLI error, not a
  // silent mis-scrape). That is a pre-existing defect on a flag this task's scope
  // boundary forbids changing; the `=` form is the supported spelling.
  it('keeps a URL positional instead of eating it as a flag value', () => {
    const parsed = parseArgs(['--tier', 'light', 'https://x.com']);
    assert.equal(parsed.tier, 'light');
    assert.equal(parsed.url, 'https://x.com');
  });
});

describe('scrape.mjs backstop', () => {
  // why: a valueless --batch must not fall through to a single scrape and DNS-resolve
  // a filename; the CLI codes it instead of attempting network.
  it('--batch with no value exits with a coded error', () => {
    const { exitCode, stderr } = runCli(['--batch']);
    assert.equal(exitCode, 1);
    assert.match(stderr, /INVALID_CONFIG/);
    assert.match(stderr, /--batch needs a filename/);
  });
});
