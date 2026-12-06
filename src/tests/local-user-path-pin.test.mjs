// SPDX-License-Identifier: MIT
// Pin: detect-private.mjs flags concrete local-user paths
// (/home/<user> or C:\Users\<user>, \\wsl$ and \\wsl.localhost UNC roots) in
// scanned content, and never flags generic or placeholder segments.
// Regression guard for the local-user-path scanner (Task 1, guardrail system).
//
// No /home/<user>-shaped literal lives in this source: detect-private
// self-scans every staged file via the pre-commit hook, so fixtures are
// built at runtime.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const SCANNER = join(REPO_ROOT, 'scripts', 'detect-private.mjs');

const SEP = '/';
const BS = '\\';

// Exact offender shape from the brief (case-insensitive, unanchored).
const HOME_PATH = /(?:^|[/\\])home[/\\](?!pagehaul|root|username|user|example|<)[^/\\]+[/\\]/i;

describe('root public docs carry no unallowlisted /home/<user>/ path', () => {
  for (const name of ['CLAUDE.md', 'AGENTS.md', 'README.md', 'QUICKSTART.md']) {
    it(`${name} has no concrete /home/<user>/ path`, () => {
      const doc = join(REPO_ROOT, name);
      if (!existsSync(doc)) return;
      const lines = readFileSync(doc, 'utf8').split('\n');
      const offenders = [];
      for (let i = 0; i < lines.length; i++) {
        if (HOME_PATH.test(lines[i])) {
          offenders.push(`${name}:${i + 1}: ${lines[i].trim().slice(0, 120)}`);
        }
      }
      assert.deepStrictEqual(
        offenders,
        [],
        `unallowlisted /home/<user>/ path leaked into public ${name}:\n${offenders.join('\n')}`,
      );
    });
  }
});

function makeTempDir() {
  return mkdtempSync(join(os.tmpdir(), 'pagehaul-lup-'));
}

function removeTempDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function writeTempFile(dir, name, content) {
  const path = join(dir, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

function runScanner(args, cwd) {
  const res = spawnSync(process.execPath, [SCANNER, ...args], {
    encoding: 'utf8',
    cwd,
  });
  return { status: res.status, stderr: res.stderr || '' };
}

// Built at runtime: none of these is a /home/<user>-shaped literal in source.
// Covers the home, Users, UNC-root and case-insensitivity families.
function flaggedPaths() {
  return [
    ['', 'home', 'light', 'x'].join(SEP),
    ['', 'Users', 'light', 'x'].join(SEP),
    // End of string with no trailing separator — must still be flagged.
    ['', 'home', 'light'].join(SEP),
    ['', 'Users', 'light'].join(SEP),
    'C:' + BS + 'Users' + BS + 'light' + BS + 'x',
    ['', 'mnt', 'c', 'Users', 'light', 'x'].join(SEP),
    ['', 'HOME', 'LIGHT', 'x'].join(SEP),
    ['', '', 'wsl$', 'Ubuntu', 'home', 'light'].join(BS),
    ['', '', 'wsl.localhost', 'Ubuntu'].join(BS),
  ];
}

// Generic segments and placeholders are allowlisted by the scanner.
function notFlaggedPaths() {
  return [
    ['', 'home', 'pagehaul', ''].join(SEP),
    ['', 'home', 'root', ''].join(SEP),
    ['', 'home', 'username', ''].join(SEP),
    ['', 'home', '<username>', ''].join(SEP),
    '~/projects/pagehaul',
  ];
}

describe('concrete local-user paths are flagged (exit 1)', () => {
  for (const path of flaggedPaths()) {
    it(`flags ${JSON.stringify(path)}`, () => {
      const dir = makeTempDir();
      try {
        const file = writeTempFile(dir, 'leak.txt', path + '\n');
        const res = runScanner([file]);
        assert.equal(res.status, 1, `expected exit 1 for ${path}\n${res.stderr}`);
      } finally {
        removeTempDir(dir);
      }
    });
  }
});

describe('generic / placeholder segments are not flagged (exit 0)', () => {
  for (const path of notFlaggedPaths()) {
    it(`does not flag ${JSON.stringify(path)}`, () => {
      const dir = makeTempDir();
      try {
        const file = writeTempFile(dir, 'clean.txt', path + '\n');
        const res = runScanner([file]);
        assert.equal(res.status, 0, `expected exit 0 for ${path}\n${res.stderr}`);
      } finally {
        removeTempDir(dir);
      }
    });
  }
});

describe('--staged fixture', () => {
  it('staged file with a local-user leak exits 1', () => {
    const dir = makeTempDir();
    try {
      execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe' });
      writeTempFile(dir, 'leak.md', '# note\n' + flaggedPaths()[0] + '\n');
      execFileSync('git', ['add', '--', 'leak.md'], { cwd: dir, stdio: 'pipe' });
      const res = runScanner(['--staged'], dir);
      assert.equal(res.status, 1, `expected --staged exit 1\n${res.stderr}`);
    } finally {
      removeTempDir(dir);
    }
  });

  it('staged clean file exits 0', () => {
    const dir = makeTempDir();
    try {
      execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe' });
      writeTempFile(dir, 'clean.md', '# note\n' + notFlaggedPaths()[0] + '\n');
      execFileSync('git', ['add', '--', 'clean.md'], {
        cwd: dir,
        stdio: 'pipe',
      });
      const res = runScanner(['--staged'], dir);
      assert.equal(res.status, 0, `expected --staged exit 0\n${res.stderr}`);
    } finally {
      removeTempDir(dir);
    }
  });
});
