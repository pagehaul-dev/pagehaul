// SPDX-License-Identifier: MIT
// Surface contract: post-PATH-A config surface (FL-36b/c)
// why: pins the exact config surface — DEFAULTS exact set, example-file parity,
// unknown-key forward-compat, project-over-HOME shadowing, relative-browser degrade,
// malformed-JSON CONFIG_INVALID

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, loadConfig } from '../lib/config.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';

const __dirname = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ROOT = join(__dirname, '..');

describe('Surface: config (post-PATH-A)', () => {
  let tmpHome;
  let origHome;

  beforeEach(() => {
    tmpHome = join(tmpdir(), `pagehaul-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(tmpHome, { recursive: true });
    origHome = process.env.HOME;
    process.env.HOME = tmpHome;
  });

  afterEach(() => {
    process.env.HOME = origHome;
    try {
      rmSync(tmpHome, { recursive: true, force: true });
    } catch {
      /* ignore cleanup failure */
    }
  });

  // ---- Exact-set pins ----

  it('DEFAULTS is exactly the ratified 13-key set', () => {
    const expected = [
      'browser',
      'concurrency',
      'format',
      'headers',
      'noCache',
      'noRateLimit',
      'proxy',
      'quiet',
      'tier',
      'tierCap',
      'timeout',
      'verbose',
      'waitUntil',
    ];
    assert.deepEqual(Object.keys(DEFAULTS).sort(), expected);
  });

  it('example-file parity — scrape.config.json.example matches DEFAULTS keys', () => {
    const examplePath = join(ROOT, 'scrape.config.json.example');
    const example = JSON.parse(readFileSync(examplePath, 'utf8'));
    const exampleKeys = Object.keys(example).sort();
    const defaultsKeys = Object.keys(DEFAULTS).sort();
    assert.deepEqual(exampleKeys, defaultsKeys, 'Example file must have exact DEFAULTS keys');
  });

  // ---- Forward-compat ----

  it('unknown config keys are preserved (forward-compat)', () => {
    const testDir = join(tmpHome, 'config-unknown');
    mkdirSync(testDir, { recursive: true });
    writeFileSync(
      join(testDir, 'scrape.config.json'),
      JSON.stringify({
        tier: 'light',
        futureKey: 'futureValue',
      }),
    );
    const cfg = loadConfig(testDir);
    assert.equal(cfg.tier, 'light');
    assert.equal(cfg.futureKey, 'futureValue', 'Unknown keys must pass through');
  });

  // ---- Project-over-HOME shadowing ----

  it('project config shadows HOME config (no merge)', () => {
    const projectDir = join(tmpHome, 'project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'scrape.config.json'), JSON.stringify({ tier: 'light' }));
    const homeDir = join(tmpHome, '.scrape');
    mkdirSync(homeDir, { recursive: true });
    writeFileSync(join(homeDir, 'config.json'), JSON.stringify({ tier: 'heavy', format: 'json' }));

    const cfg = loadConfig(projectDir);
    assert.equal(cfg.tier, 'light', 'Project config wins');
    // Project config shadows HOME entirely — format falls back to DEFAULTS since project doesn't set it
    assert.equal(cfg.format, 'markdown', 'Format falls back to default, not HOME config');
  });

  it('HOME config used when no project config', () => {
    const homeDir = join(tmpHome, '.scrape');
    mkdirSync(homeDir, { recursive: true });
    writeFileSync(
      join(homeDir, 'config.json'),
      JSON.stringify({ tier: 'balanced', format: 'html' }),
    );

    const cfg = loadConfig(tmpHome); // no project config
    assert.equal(cfg.tier, 'balanced');
    assert.equal(cfg.format, 'html');
  });

  // ---- Relative-browser degrade ----

  it('relative browser value degrades to auto', () => {
    const testDir = join(tmpHome, 'browser-rel');
    mkdirSync(testDir, { recursive: true });
    // Use an invalid browser value (not in enum, not absolute path) to test degradation
    writeFileSync(join(testDir, 'scrape.config.json'), JSON.stringify({ browser: 'my-browser' }));
    const cfg = loadConfig(testDir);
    assert.equal(cfg.browser, 'auto', 'Invalid browser value degrades to auto');
  });

  // ---- Malformed JSON ----

  it('malformed JSON throws CONFIG_INVALID', () => {
    const testDir = join(tmpHome, 'bad-json');
    mkdirSync(testDir, { recursive: true });
    writeFileSync(join(testDir, 'scrape.config.json'), '{ not valid json }');
    assert.throws(() => loadConfig(testDir), {
      code: 'CONFIG_INVALID',
    });
  });
});
