// SPDX-License-Identifier: MIT
// Regression pins: cross-platform home-dir resolution for config loading
// and the scrape-help heading dedupe. Compliance-neutral filename.

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { resolveHomeDir, loadConfig } from '../lib/config.mjs';
import { printSubcommandHelp } from '../lib/args.mjs';

const EMPTY_DIR = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-home-'));

describe('resolveHomeDir (config home resolution)', () => {
  let origHome;
  let origUserProfile;

  beforeEach(() => {
    origHome = process.env.HOME;
    origUserProfile = process.env.USERPROFILE;
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (origUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = origUserProfile;
  });

  const userProfileIt = process.platform === 'win32' ? it : it.skip;
  userProfileIt('loads from USERPROFILE when HOME is unset (Windows cmd/PowerShell)', () => {
    delete process.env.HOME;
    const tmp = EMPTY_DIR();
    process.env.USERPROFILE = tmp;
    fs.mkdirSync(path.join(tmp, '.scrape'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.scrape', 'config.json'), JSON.stringify({ tier: 'heavy' }));

    assert.equal(resolveHomeDir(), tmp);
    assert.equal(
      loadConfig(path.join(os.tmpdir(), 'no-config-here')).tier,
      'heavy',
      'config loaded from USERPROFILE',
    );
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('HOME wins when both HOME and USERPROFILE are set', () => {
    const tmpA = EMPTY_DIR();
    const tmpB = EMPTY_DIR();
    process.env.HOME = tmpA;
    process.env.USERPROFILE = tmpB;
    fs.mkdirSync(path.join(tmpA, '.scrape'), { recursive: true });
    fs.mkdirSync(path.join(tmpB, '.scrape'), { recursive: true });
    fs.writeFileSync(path.join(tmpA, '.scrape', 'config.json'), JSON.stringify({ tier: 'heavy' }));
    fs.writeFileSync(
      path.join(tmpB, '.scrape', 'config.json'),
      JSON.stringify({ tier: 'ultralight' }),
    );

    assert.equal(resolveHomeDir(), tmpA);
    assert.equal(
      loadConfig(path.join(os.tmpdir(), 'no-config-here')).tier,
      'heavy',
      'HOME wins over USERPROFILE',
    );

    fs.rmSync(tmpA, { recursive: true, force: true });
    fs.rmSync(tmpB, { recursive: true, force: true });
  });

  it('returns undefined when nothing resolves (never cwd-relative)', () => {
    delete process.env.HOME;
    delete process.env.USERPROFILE;
    assert.equal(
      resolveHomeDir({}, () => undefined),
      undefined,
    );
  });

  it('treats whitespace-only HOME/USERPROFILE as unset', () => {
    process.env.HOME = '   ';
    process.env.USERPROFILE = '   ';
    assert.equal(resolveHomeDir(), undefined);
  });

  it('loadConfig does not fall back to cwd-relative .scrape/config.json', () => {
    delete process.env.HOME;
    delete process.env.USERPROFILE;
    const cwd = EMPTY_DIR();
    fs.mkdirSync(path.join(cwd, '.scrape'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.scrape', 'config.json'), JSON.stringify({ tier: 'heavy' }));

    const cfg = loadConfig(cwd);
    assert.equal(cfg.tier, 'auto', 'defaults returned, cwd .scrape/config.json not loaded');

    fs.rmSync(cwd, { recursive: true, force: true });
  });
});

describe('printSubcommandHelp scrape (heading dedupe)', () => {
  it('renders "Advanced:" exactly once', () => {
    // printSubcommandHelp writes via console.log — capture it (matches surface-cli-flags.test.mjs)
    const origLog = console.log;
    let output = '';
    console.log = (...args) => {
      output += args.join(' ') + '\n';
    };
    try {
      printSubcommandHelp('scrape');
    } finally {
      console.log = origLog;
    }
    const matches = output.match(/Advanced:/g);
    assert.equal(matches.length, 1, 'Advanced: heading must appear exactly once');
  });
});
