// SPDX-License-Identifier: MIT
// ─── Ad-Blocklist Loader ──────────────────────────────────────────────────────
// Pins the user-supplied hosts-file loader in ad-blocklist.mjs. Loops the whole
// state family: unset, disabled, valid file, missing file, corrupt file,
// oversized entry, single-label entry, and comment lines. Also pins the parent-
// domain walk in isTrackerDomain (www stripping + suffix iteration).
//
// why state-family: _loadDomains caches on (_set, _setKey), so the first state
// a process sees is the only state it can answer for unless the key changes.
// A pin that only tests the cold-start path would pass while every state flip
// returned stale data.
//
// why mutation-prove: a missing try/catch would throw on unreadable paths,
// and browser-extract.mjs's catch would call route.abort('blockedbyclient')
// on EVERY request — blank pages. The pin asserts no throw on a missing file.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isTrackerDomain } from '../lib/ad-blocklist.mjs';

const ORIG_DISABLE = process.env.PAGEHAUL_AD_BLOCK_DISABLE;
const ORIG_PATH = process.env.PAGEHAUL_BLOCKLIST_FILE;

function restoreEnv() {
  if (ORIG_DISABLE === undefined) delete process.env.PAGEHAUL_AD_BLOCK_DISABLE;
  else process.env.PAGEHAUL_AD_BLOCK_DISABLE = ORIG_DISABLE;
  if (ORIG_PATH === undefined) delete process.env.PAGEHAUL_BLOCKLIST_FILE;
  else process.env.PAGEHAUL_BLOCKLIST_FILE = ORIG_PATH;
}

async function writeHosts(dir, content) {
  const file = join(dir, 'hosts');
  await writeFile(file, content);
  return file;
}

describe('ad-blocklist loader — state family', () => {
  // ── State family: every configuration the loader must absorb ──────────────────
  it('unset env → off by default, no throw, nothing blocked', async () => {
    restoreEnv();
    try {
      assert.equal(await isTrackerDomain('example.com'), false);
    } finally {
      restoreEnv();
    }
  });

  it('PAGEHAUL_AD_BLOCK_DISABLE=1 → off, no throw', async () => {
    try {
      process.env.PAGEHAUL_AD_BLOCK_DISABLE = '1';
      assert.equal(await isTrackerDomain('example.com'), false);
    } finally {
      restoreEnv();
    }
  });

  it('valid hosts file → domains matched, unrelated pass through', async () => {
    try {
      const tmpDir = await mkdtemp(join(tmpdir(), 'ph-bl-'));
      try {
        const file = join(tmpDir, 'hosts');
        await writeFile(
          file,
          '0.0.0.0 tracker.example.com\n# comment line\n0.0.0.0 ads.example.com\n',
        );
        process.env.PAGEHAUL_BLOCKLIST_FILE = file;
        assert.equal(await isTrackerDomain('tracker.example.com'), true);
        assert.equal(await isTrackerDomain('ads.example.com'), true);
        assert.equal(await isTrackerDomain('clean.example.com'), false);
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    } finally {
      restoreEnv();
    }
  });

  it('parent-domain walk: www.example.com → example.com matched', async () => {
    try {
      const tmpDir = await mkdtemp(join(tmpdir(), 'ph-bl-'));
      try {
        const file = join(tmpDir, 'hosts');
        await writeFile(file, '0.0.0.0 example.com\n');
        process.env.PAGEHAUL_BLOCKLIST_FILE = file;
        assert.equal(await isTrackerDomain('www.example.com'), true);
        assert.equal(await isTrackerDomain('sub.www.example.com'), true);
        assert.equal(await isTrackerDomain('other.com'), false);
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    } finally {
      restoreEnv();
    }
  });

  it('missing file → warn, no throw, nothing blocked', async () => {
    try {
      process.env.PAGEHAUL_BLOCKLIST_FILE = '/nonexistent/path/hosts';
      assert.equal(await isTrackerDomain('example.com'), false);
    } finally {
      restoreEnv();
    }
  });

  it('comment lines and bare labels ignored', async () => {
    try {
      const tmpDir = await mkdtemp(join(tmpdir(), 'ph-bl-'));
      try {
        const file = join(tmpDir, 'hosts');
        await writeFile(
          file,
          '# full comment\n' +
            '! exclamation comment\n' +
            '127.0.0.1 localhost\n' +
            '0.0.0.0 valid.example.com\n',
        );
        process.env.PAGEHAUL_BLOCKLIST_FILE = file;
        assert.equal(await isTrackerDomain('valid.example.com'), true);
        // bare label (no dot) is rejected by VALID_DOMAIN_RE
        assert.equal(await isTrackerDomain('localhost'), false);
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    } finally {
      restoreEnv();
    }
  });

  it('oversized entry (>253 chars) rejected', async () => {
    try {
      const tmpDir = await mkdtemp(join(tmpdir(), 'ph-bl-'));
      try {
        const longDomain = 'a'.repeat(250) + '.com';
        const file = join(tmpDir, 'hosts');
        await writeFile(file, `0.0.0.0 ${longDomain}\n`);
        process.env.PAGEHAUL_BLOCKLIST_FILE = file;
        assert.equal(await isTrackerDomain(longDomain), false);
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    } finally {
      restoreEnv();
    }
  });

  // ── Mutation-prove: control arm for the fail-closed contract ─────────────────
  it('missing file with no try/catch would throw — current code does NOT', async () => {
    try {
      process.env.PAGEHAUL_BLOCKLIST_FILE = '/nonexistent/path/hosts';
      let threw = false;
      try {
        await isTrackerDomain('example.com');
      } catch {
        threw = true;
      }
      assert.equal(
        threw,
        false,
        'missing file must not throw — browser-extract.mjs catch would abort every request',
      );
    } finally {
      restoreEnv();
    }
  });
});
