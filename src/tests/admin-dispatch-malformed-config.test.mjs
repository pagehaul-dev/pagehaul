// SPDX-License-Identifier: MIT
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// why this whole family: `loadConfig()` ran at the top of main(), ahead of the
// ADMIN_SUBCOMMANDS dispatch. Task 29 made it throw on a malformed config, which
// turned that into SIX dead subcommands at once. The pin drives the real CLI as
// a child process so the assertions are about process behaviour, not internals.
// The family rule applies: pinning `doctor` alone would leave `init` — the
// command an operator reaches for when config is broken — locked out too.
//
// NOT a defect, checked and cleared: `process.exit(0)` after the handler does
// NOT truncate piped output. Measured byte-for-byte against a `return` variant
// across doctor/session-list/init/completion — identical stdout and stderr bytes
// on both. An earlier claim that it did was a harness bug (see runCli below).

const CLI = fileURLToPath(new URL('../scrape.mjs', import.meta.url));

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-admin-'));
  // malformed: valid JSON, wrong shape → loadConfig throws CONFIG_INVALID
  fs.writeFileSync(path.join(dir, 'scrape.config.json'), '[]');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * Run the real CLI with PIPED stdio.
 * why spawnSync and not execFileSync: the first version of this pin used
 * execFileSync and read stderr ONLY on throw. `log()` (lib/cli-utils.mjs:15)
 * writes to stderr by design so stdout stays clean for `--format=json` piping,
 * and doctor's ❌ rows use console.error — so the harness silently dropped
 * every row it existed to check, and I nearly "fixed" a non-existent truncation
 * bug in scrape.mjs on the strength of it. spawnSync returns both streams
 * regardless of exit status.
 */
function runCli(args, { timeout = 45_000 } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    input: '',
    encoding: 'utf8',
    timeout,
  });
  return {
    ok: r.status === 0,
    code: r.status,
    out: r.stdout ?? '',
    err: r.stderr ?? '',
  };
}

const FATAL_ON_CONFIG = /Fatal: Error \[CONFIG_INVALID\]/;

// Subcommands that must RUN on a malformed config. `signals` proves the
// handler executed AND that its output survived the pipe.
const FAMILY = [
  { args: ['doctor'], signals: [/Config: parse error/, /SSRF module/] },
  { args: ['session-list'], signals: [/no sessions found|\[session\]/i] },
  { args: ['init'], signals: [/already exists|Delete it first/i] },
  { args: ['completion', 'bash'], signals: [/complete|_pagehaul|:/] },
  { args: ['config', '--path'], signals: [/scrape\.config\.json/] },
  { args: ['config', '--raw'], signals: [/\[\]/] },
];

describe('a malformed config does not lock out the admin subcommands', () => {
  for (const { args, signals } of FAMILY) {
    it(`\`pagehaul ${args.join(' ')}\` runs despite a malformed config`, () => {
      const r = runCli(args);
      const text = `${r.out}\n${r.err}`;
      assert.doesNotMatch(
        text,
        FATAL_ON_CONFIG,
        `pagehaul ${args.join(' ')} died on the config instead of running:\n${text}`,
      );
      for (const s of signals) {
        assert.match(
          text,
          s,
          `pagehaul ${args.join(' ')} produced no ${s} through a pipe:\n${text}`,
        );
      }
    });
  }
});

describe('`pagehaul config` needs the resolved config, and says so when it cannot', () => {
  // The plain listing genuinely needs loadConfig() — there is nothing to print
  // without it. So it stays fail-closed. What it must NOT do is hide behind a
  // raw stack: `--path` and `--raw` now work on the same broken file, so an
  // operator has a way forward and the fatal must point at it.
  it('fails closed with a coded, actionable error — not a stack', () => {
    const r = runCli(['config']);
    const text = `${r.out}\n${r.err}`;
    assert.match(text, /CONFIG_INVALID/, `no error code:\n${text}`);
    assert.match(text, /scrape\.config\.json/, `no filename:\n${text}`);
    assert.match(text, /Suggestion:/, `no suggestion:\n${text}`);
    assert.doesNotMatch(
      text,
      /at loadConfig|at Object\.<anonymous>|config\.mjs:\d+/,
      `crashed:\n${text}`,
    );
    assert.equal(r.code, 1, `expected exit 1 on an unusable config:\n${text}`);
  });

  // FAMILY: `--path` and `--raw` read the file, not the resolved config, so
  // they are the operator's way forward when the above fires.
  for (const args of [
    ['config', '--path'],
    ['config', '--raw'],
  ]) {
    it(`\`pagehaul ${args.join(' ')}\` gives the operator a way forward`, () => {
      const r = runCli(args);
      const text = `${r.out}\n${r.err}`;
      assert.doesNotMatch(text, FATAL_ON_CONFIG, `${args.join(' ')} is locked out:\n${text}`);
      assert.equal(r.code, 0, `${args.join(' ')} exited ${r.code}:\n${text}`);
    });
  }
});

describe('admin output survives a pipe', () => {
  // CONTROL: a VALID config must not be what makes these subcommands work.
  // Without it, every arm above could pass with the config ignored entirely.
  for (const { args, signals } of FAMILY.filter(
    // `doctor`: signal is config-STATE-dependent — "Config: parse error" only
    // holds for a broken file; a valid config must show the opposite row,
    // asserted on its own below.
    // `config --raw`: prints the file verbatim, so its `[]` signal is
    // fixture-specific and cannot hold for a healthy config. Its valid-config
    // behaviour is covered by the plain `config` arm.
    (f) => f.args[0] !== 'doctor' && !(f.args[0] === 'config' && f.args[1] === '--raw'),
  )) {
    it(`CONTROL: \`pagehaul ${args.join(' ')}\` also runs on a valid config`, () => {
      fs.writeFileSync(path.join(dir, 'scrape.config.json'), '{"tier":"light"}');
      const r = runCli(args);
      const text = `${r.out}\n${r.err}`;
      assert.doesNotMatch(text, FATAL_ON_CONFIG, `valid config was rejected:\n${text}`);
      for (const s of signals) {
        assert.match(text, s, `valid config produced no ${s}:\n${text}`);
      }
    });
  }

  it('CONTROL: a valid config makes doctor report the OPPOSITE row', () => {
    fs.writeFileSync(path.join(dir, 'scrape.config.json'), '{"tier":"light"}');
    const r = runCli(['doctor']);
    const text = `${r.out}\n${r.err}`;
    assert.match(text, /Config: parsed OK/, `doctor lost its Config row through a pipe:\n${text}`);
    assert.doesNotMatch(
      text,
      /Config: parse error/,
      `a valid config reported a parse error:\n${text}`,
    );
  });
});

describe('doctor reports failures in its exit code', () => {
  // A malformed config is the one check failure that can be forced
  // deterministically from outside the process, so it carries the exit-code
  // contract. Before this, runDoctor counted failures, printed them, and
  // exited 0 — `pagehaul doctor && deploy` went green on a broken install.
  it('exits non-zero when a check fails', () => {
    const r = runCli(['doctor']);
    const text = `${r.out}\n${r.err}`;
    assert.match(text, /Config: parse error/, `the failing row is missing:\n${text}`);
    assert.match(text, /1 failure\(s\)/, `no failure summary:\n${text}`);
    assert.equal(r.code, 1, `doctor exited ${r.code} with a failing check:\n${text}`);
  });

  it('CONTROL: exits 0 when nothing fails', () => {
    fs.writeFileSync(path.join(dir, 'scrape.config.json'), '{"tier":"light"}');
    const r = runCli(['doctor']);
    const text = `${r.out}\n${r.err}`;
    assert.doesNotMatch(text, /failure\(s\)/, `a healthy system reported failures:\n${text}`);
    assert.equal(r.code, 0, `doctor exited ${r.code} on a healthy system:\n${text}`);
  });
});

describe('the scrape-path merge is unaffected by moving loadConfig', () => {
  // The move put `const config = loadConfig()` between parseArgs and the
  // { ...config, ...cli } spread. CLI must still win over the config file.
  it('CONTROL: config values still reach the scrape path', () => {
    fs.writeFileSync(path.join(dir, 'scrape.config.json'), '{"tier":"light"}');
    const r = runCli(['https://example.invalid/']);
    const text = `${r.out}\n${r.err}`;
    assert.doesNotMatch(text, /Invalid tier/, `a valid tier was rejected:\n${text}`);
    // .invalid never resolves: a fetch/DNS failure proves the config was READ,
    // a config error would prove it was skipped.
    assert.match(
      text,
      /DNS|ENOTFOUND|TIMEOUT|Failed|fetch/i,
      `unexpected output with a valid config:\n${text}`,
    );
  });

  it('CONTROL: CLI flags still win over the config file', () => {
    // The config asks for a format that does not exist; the CLI supplies a real
    // one. With `cli` last in the spread the bad value never reaches the merge
    // and the run proceeds to the fetch. With precedence inverted the CLI value
    // is discarded and the merge rejects the bad one.
    // NOTE: an earlier version used a VALID-but-different config format
    // ("html") and asserted only "no Invalid format error". That passes under
    // BOTH precedences — it survived a `{ ...cli, ...config }` mutation. The
    // assertion has to discriminate, not merely avoid complaining.
    fs.writeFileSync(path.join(dir, 'scrape.config.json'), '{"format":"not-a-real-format"}');
    const r = runCli(['https://example.invalid/', '--format=json']);
    const text = `${r.out}\n${r.err}`;
    assert.doesNotMatch(
      text,
      /Invalid format/i,
      `the config file's format beat the CLI flag — precedence is inverted:\n${text}`,
    );
    // and the CLI value really was used — it got as far as resolving the host
    assert.match(
      text,
      /DNS|ENOTFOUND|TIMEOUT|Failed|fetch/i,
      `the CLI flag did not reach the scrape path:\n${text}`,
    );
  });
});
