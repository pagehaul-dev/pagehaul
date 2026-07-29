// SPDX-License-Identifier: MIT
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(__dirname, '..', 'scrape.mjs');

describe('pagehaul init', () => {
  let tmpDir;
  let origCwd;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-init-test-'));
    origCwd = process.cwd();
  });

  afterEach(() => {
    process.chdir(origCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function runInit() {
    try {
      const stdout = execFileSync(process.execPath, [CLI, 'init'], {
        encoding: 'utf8',
        timeout: 30000,
        cwd: tmpDir,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return { stdout, stderr: '', exitCode: 0 };
    } catch (err) {
      return { stdout: err.stdout || '', stderr: err.stderr || '', exitCode: err.status || 1 };
    }
  }

  test('init creates scrape.config.json', () => {
    const result = runInit();
    assert.equal(result.exitCode, 0);
    const configPath = path.join(tmpDir, 'scrape.config.json');
    assert.ok(fs.existsSync(configPath), 'scrape.config.json should be created');
    const content = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(content.tier, 'auto');
    assert.equal(content.format, 'markdown');
  });

  test('init output contains setup guidance', () => {
    const result = runInit();
    assert.match(result.stdout, /Key settings/);
    assert.match(result.stdout, /tier/);
    assert.match(result.stdout, /format/);
  });

  test('init refuses when file already exists', () => {
    fs.writeFileSync(path.join(tmpDir, 'scrape.config.json'), '{}');
    const result = runInit();
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /already exists/);
  });
});
