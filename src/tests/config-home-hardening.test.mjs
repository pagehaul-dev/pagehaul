// SPDX-License-Identifier: MIT
// Hardening pins: fail-closed config home resolution (resolveHomeDir).
// Covers: win32-gated USERPROFILE, rejection of NUL / lone surrogate / '~' /
// whitespace-only / empty HOME, no cwd-relative fallback, HOME-as-file, EACCES.
// Env is exercised in isolated child processes so no in-process env seam is hidden.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { resolveHomeDir } from '../lib/config.mjs';

const IS_WIN32 = process.platform === 'win32';
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const CONFIG_MODULE = fileURLToPath(new URL('../lib/config.mjs', import.meta.url));
const none = () => undefined;

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-home-hard-'));
}
function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// Run resolveHomeDir() in an isolated child process with the given env overrides.
// Probes the real process.env -> resolveHomeDir seam without mutating this process.
function resolveHomeDirInChild(envOverrides = {}) {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
    else env[key] = String(value);
  }
  const script =
    'import { resolveHomeDir } from ' +
    JSON.stringify(CONFIG_MODULE) +
    ';process.stdout.write(JSON.stringify(resolveHomeDir()));';
  let out;
  try {
    out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env,
      encoding: 'utf8',
      timeout: 15_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error(`child process failed: ${e.stderr ?? String(e)}`, { cause: e });
  }
  return JSON.parse(out);
}

// Run loadConfig(startDir) in an isolated child process with the given env overrides.
function loadConfigInChild(startDir, envOverrides = {}) {
  const env = { ...process.env, PHARD_START: String(startDir) };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
    else env[key] = String(value);
  }
  const script =
    'import { loadConfig } from ' +
    JSON.stringify(CONFIG_MODULE) +
    ';process.stdout.write(JSON.stringify(loadConfig(process.env.PHARD_START).tier));';
  let out;
  try {
    out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env,
      encoding: 'utf8',
      timeout: 15_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error(`child process failed: ${e.stderr ?? String(e)}`, { cause: e });
  }
  return JSON.parse(out);
}

describe('resolveHomeDir fail-closed hardening', () => {
  it('rejects HOME containing a NUL byte', () => {
    assert.equal(resolveHomeDir({ HOME: '/a\0b' }, none), undefined);
  });

  it('rejects HOME containing a lone UTF-16 surrogate', () => {
    assert.equal(resolveHomeDir({ HOME: '/a\uD800b' }, none), undefined);
  });

  it('rejects literal HOME "~"', () => {
    assert.equal(resolveHomeDir({ HOME: '~' }, none), undefined);
  });

  it('rejects whitespace-only HOME', () => {
    assert.equal(resolveHomeDir({ HOME: '   ' }, none), undefined);
  });

  it('rejects empty HOME', () => {
    assert.equal(resolveHomeDir({ HOME: '' }, none), undefined);
  });

  it('accepts a valid HOME path unchanged (never silently trimmed)', () => {
    const home = '/a valid path/with spaces';
    assert.equal(resolveHomeDir({ HOME: home }, none), home);
  });

  it('HOME takes precedence over USERPROFILE', () => {
    assert.equal(
      resolveHomeDir({ HOME: 'pagehaul-home/a', USERPROFILE: 'pagehaul-tmp/b' }, none),
      'pagehaul-home/a',
    );
  });

  it('USERPROFILE is ignored when not on win32 (WSL WSLENV cannot leak)', () => {
    assert.equal(
      resolveHomeDir({ HOME: undefined, USERPROFILE: '/tmp/b' }, () => '/fb'),
      '/fb',
    );
  });

  const win32It = IS_WIN32 ? it : it.skip;
  win32It('USERPROFILE is used when HOME is unset on win32', () => {
    assert.equal(
      resolveHomeDir({ HOME: undefined, USERPROFILE: 'C:/pagehaul/me' }, none),
      'C:/pagehaul/me',
    );
  });

  it('os.homedir() failure fails closed to undefined', () => {
    assert.equal(
      resolveHomeDir({}, () => {
        throw new Error('boom');
      }),
      undefined,
    );
  });
});

describe('resolveHomeDir child-process isolation (real env vars)', () => {
  it('honors HOME in an isolated child process', () => {
    const home = makeTmpDir();
    try {
      assert.equal(resolveHomeDirInChild({ HOME: home }), home);
    } finally {
      cleanup(home);
    }
  });

  const posixIt = IS_WIN32 ? it.skip : it;
  posixIt('ignores USERPROFILE in an isolated child process on non-win32', () => {
    const home = makeTmpDir();
    try {
      assert.notEqual(
        resolveHomeDirInChild({ HOME: undefined, USERPROFILE: home }),
        home,
        'USERPROFILE must not be adopted on non-win32 platforms',
      );
    } finally {
      cleanup(home);
    }
  });
});

describe('loadConfig fail-closed hardening', () => {
  it('loads config from HOME/.scrape/config.json via isolated child process', () => {
    const home = makeTmpDir();
    const start = makeTmpDir();
    try {
      fs.mkdirSync(path.join(home, '.scrape'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.scrape', 'config.json'),
        JSON.stringify({ tier: 'heavy' }),
      );
      assert.equal(
        loadConfigInChild(start, { HOME: home }),
        'heavy',
        'home config must be loaded when startDir has no scrape.config.json',
      );
    } finally {
      cleanup(home);
      cleanup(start);
    }
  });

  it('does not load cwd-relative .scrape/config.json when home is unset', () => {
    const start = makeTmpDir();
    const home = makeTmpDir(); // exists but holds no .scrape/config.json
    try {
      fs.mkdirSync(path.join(start, '.scrape'), { recursive: true });
      fs.writeFileSync(
        path.join(start, '.scrape', 'config.json'),
        JSON.stringify({ tier: 'heavy' }),
      );
      assert.equal(
        loadConfigInChild(start, { HOME: home }),
        'auto',
        '.scrape/config.json next to startDir is not a cwd-relative fallback',
      );
    } finally {
      cleanup(start);
      cleanup(home);
    }
  });

  it('HOME pointing to a regular file is accepted as a string, not rejected', () => {
    const tmp = makeTmpDir();
    const homeFile = path.join(tmp, 'home-is-a-file');
    fs.writeFileSync(homeFile, 'not a directory');
    try {
      // resolveHomeDir validates string shape only; a file path is a valid
      // non-empty string and is returned unchanged (loadConfig then fails
      // closed on the unreadable home config, covered by the EACCES pin).
      assert.equal(resolveHomeDir({ HOME: homeFile }, none), homeFile);
    } finally {
      cleanup(tmp);
    }
  });

  const eaccesIt = IS_ROOT || IS_WIN32 ? it.skip : it;
  eaccesIt('EACCES on the home config dir throws fail-closed', () => {
    const home = makeTmpDir();
    const start = makeTmpDir();
    fs.mkdirSync(path.join(home, '.scrape'), { recursive: true });
    fs.writeFileSync(path.join(home, '.scrape', 'config.json'), JSON.stringify({ tier: 'heavy' }));
    fs.chmodSync(home, 0o000);
    try {
      assert.throws(
        () => loadConfigInChild(start, { HOME: home }),
        /CONFIG_INVALID/,
        'EACCES must surface as CONFIG_INVALID, not silently degrade',
      );
    } finally {
      fs.chmodSync(home, 0o700);
      cleanup(home);
      cleanup(start);
    }
  });
});
