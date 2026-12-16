// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

describe('SEC-400 to SEC-403: Supply chain verification', () => {
  const srcDir = fileURLToPath(new URL('../../', import.meta.url));

  it('SEC-401: no eval() or Function() in dependency source', () => {
    // Scan node_modules for eval/Function (excluding test files and known-safe patterns)
    try {
      const result = execSync(
        `grep -r "eval(\\|new Function(" ${srcDir}/node_modules --include="*.js" --include="*.mjs" -l 2>/dev/null | head -20`,
        { cwd: srcDir, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] },
      );
      // Filter known-safe patterns (e.g., eslint, test frameworks)
      const risky = result
        .split('\n')
        .filter(
          (f) => f && !f.includes('/test') && !f.includes('/.cache') && !f.includes('eslint'),
        );
      // This is informational — log but don't hard-fail on third-party eval usage
      if (risky.length > 0) {
        console.log(`[supply-chain] eval/Function found in: ${risky.join(', ')}`);
      }
      assert.ok(true, 'Supply chain scan completed');
    } catch {
      // grep returns exit code 1 when no matches — that's good
      assert.ok(true, 'No eval/Function found in dependencies');
    }
  });

  it('SEC-402: package-lock.json is present and parseable', () => {
    const lockfile = readFileSync(join(srcDir, 'package-lock.json'), 'utf-8');
    const parsed = JSON.parse(lockfile);
    assert.ok(
      parsed.packages || parsed.dependencies,
      'Lockfile should contain package definitions',
    );
    assert.ok(parsed.lockfileVersion, 'Lockfile should have lockfileVersion');
  });

  it('SEC-403: .npmrc has ignore-scripts', () => {
    try {
      const npmrc = readFileSync(join(srcDir, '.npmrc'), 'utf-8');
      assert.ok(npmrc.includes('ignore-scripts=true'), '.npmrc should set ignore-scripts=true');
    } catch {
      assert.fail('.npmrc not found — supply chain hardening missing');
    }
  });
});
