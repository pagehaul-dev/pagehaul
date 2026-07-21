// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadConfig } from '../lib/config.mjs';

describe('config validation', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cfg-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects invalid tier values — falls back to default auto (GAP-6)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ tier: 'bogus-tier' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.tier, 'auto', 'invalid tier should fall back to default "auto"');
  });

  it('accepts valid tier values', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ tier: 'light' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.tier, 'light', 'valid tier should be preserved');
  });

  it('validates proxy URL format — rejects non-URL proxy (GAP-6)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ proxy: 'not-a-url' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.proxy, null, 'invalid proxy should fall back to default null');
  });

  it('accepts valid proxy URL', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ proxy: 'http://proxy:8080' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.proxy, 'http://proxy:8080', 'valid proxy should be preserved');
  });
});
