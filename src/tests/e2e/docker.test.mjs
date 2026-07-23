// SPDX-License-Identifier: MIT
// ─── Docker build and lifecycle tests ─────────────────────────────────────────
// Requires Docker to be installed and running. All tests skip cleanly when
// Docker is unavailable (no false failures in CI environments without Docker).

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const hasDocker = (() => {
  try {
    execSync('docker info', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
})();

const PROJECT_ROOT = new URL('../../../', import.meta.url).pathname;
const LITE_TAG = 'pagehaul/test:lite';
const FULL_TAG = 'pagehaul/test:full';
const LITE_CONTAINER = 'pagehaul-test-lite';
const FULL_CONTAINER = 'pagehaul-test-full';
const HOST_PORT = 19880;
const CONTAINER_PORT = 7717;
const LITE_BUILD_TIMEOUT = 120_000;
const FULL_BUILD_TIMEOUT = 300_000;

describe('Docker build & lifecycle', { skip: !hasDocker && 'Docker not available' }, () => {
  after(() => {
    for (const name of [LITE_CONTAINER, FULL_CONTAINER]) {
      try {
        execSync(`docker rm -f ${name} 2>/dev/null`, { stdio: 'pipe' });
      } catch {
        /* container may not exist */
      }
    }
    for (const tag of [LITE_TAG, FULL_TAG]) {
      try {
        execSync(`docker rmi -f ${tag} 2>/dev/null`, { stdio: 'pipe' });
      } catch {
        /* image may not exist */
      }
    }
  });

  it('DOCKER-001: lite image builds successfully', () => {
    const result = execSync(`docker build -f Dockerfile.lite -t ${LITE_TAG} . 2>&1`, {
      cwd: PROJECT_ROOT,
      encoding: 'utf-8',
      timeout: LITE_BUILD_TIMEOUT,
    });
    assert.ok(
      result.includes('Successfully') || result.includes('naming to'),
      'Lite image should build successfully',
    );
  });

  it('DOCKER-002: full image builds successfully', () => {
    const result = execSync(`docker build -f Dockerfile.full -t ${FULL_TAG} . 2>&1`, {
      cwd: PROJECT_ROOT,
      encoding: 'utf-8',
      timeout: FULL_BUILD_TIMEOUT,
    });
    assert.ok(
      result.includes('Successfully') || result.includes('naming to'),
      'Full image should build successfully',
    );
  });

  it('DOCKER-004: container health check returns 200', () => {
    execSync(
      `docker run -d --name ${LITE_CONTAINER} -p ${HOST_PORT}:${CONTAINER_PORT} -e PAGEHAUL_HOST=0.0.0.0 ${LITE_TAG}`,
      { timeout: 30000 },
    );

    try {
      let health = null;
      const deadline = Date.now() + 20_000;
      let lastErr = null;

      // Retry loop: poll /health instead of a hardcoded sleep
      while (Date.now() < deadline) {
        try {
          const result = execSync(`curl -s http://127.0.0.1:${HOST_PORT}/health`, {
            encoding: 'utf-8',
            timeout: 5000,
          });
          health = JSON.parse(result);
          break;
        } catch (err) {
          lastErr = err;
        }
        execSync('sleep 0.5', { stdio: 'pipe' });
      }

      assert.ok(
        health !== null,
        `Server should become reachable within 20s (last err: ${lastErr?.message || 'none'})`,
      );
      assert.equal(health.ok, true, 'Health check should return ok: true');
    } finally {
      execSync(`docker rm -f ${LITE_CONTAINER}`, { stdio: 'pipe' });
    }
  });
});
