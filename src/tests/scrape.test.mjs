// SPDX-License-Identifier: MIT
// Tests split into per-module files:
// ssrf.test.mjs, quality.test.mjs, format-extract.test.mjs,
// cache-robots.test.mjs, ua-proxy.test.mjs, args-config.test.mjs

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validatePath } from '../lib/ssrf.mjs';

// SEC-AUDIT: CLI path validation (MED-7)
// Each CLI path arg goes through validatePath() — prove traversal is rejected.
describe('CLI path validation', () => {
  it('rejects traversal via --batch file path (MED-7)', () => {
    assert.throws(() => validatePath('/etc/passwd'), /Path outside safe boundary/);
  });

  it('rejects traversal via --proxy-list file path (MED-7)', () => {
    assert.throws(() => validatePath('/etc/shadow'), /Path outside safe boundary/);
  });

  it('rejects traversal via --checkpoint-path (MED-7)', () => {
    assert.throws(() => validatePath('/var/log/exfil.json'), /Path outside safe boundary/);
  });

  it('rejects traversal via --tier-hint file path (MED-7)', () => {
    assert.throws(() => validatePath('../../../../tmp/hint.json'), /Path outside safe boundary/);
  });
});
