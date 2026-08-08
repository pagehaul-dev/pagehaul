// SPDX-License-Identifier: MIT
// ─── Container build and lifecycle tests ────────────────────────────────────
// Requires a container runtime (Podman or Docker). All tests skip cleanly when
// neither is available (no false failures in CI environments without containers).

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

// Detect available container runtime (podman > docker > skip)
function detectContainerRuntime() {
  try {
    execSync('podman info', { stdio: 'ignore' });
    return 'podman';
  } catch {
    try {
      execSync('docker info', { stdio: 'ignore' });
      return 'docker';
    } catch {
      return null;
    }
  }
}

const runtime = detectContainerRuntime();
const skipReason = runtime ? false : 'No container runtime (podman/docker) available';

const PROJECT_ROOT = new URL('../../../', import.meta.url).pathname;
const LITE_TAG = 'pagehaul/test:lite';
const FULL_TAG = 'pagehaul/test:full';
const LITE_CONTAINER = 'pagehaul-test-lite';
const FULL_CONTAINER = 'pagehaul-test-full';
const HOST_PORT = 19880;
const CONTAINER_PORT = 7717;
const LITE_BUILD_TIMEOUT = 120_000;
const FULL_BUILD_TIMEOUT = 300_000;

describe('Container build & lifecycle', { skip: skipReason || undefined }, () => {
  after(() => {
    for (const name of [LITE_CONTAINER, FULL_CONTAINER]) {
      try {
        execSync(`${runtime} rm -f ${name} 2>/dev/null`, { stdio: 'pipe' });
      } catch {
        /* container may not exist */
      }
    }
    for (const tag of [LITE_TAG, FULL_TAG]) {
      try {
        execSync(`${runtime} rmi -f ${tag} 2>/dev/null`, { stdio: 'pipe' });
      } catch {
        /* image may not exist */
      }
    }
  });

  it('CONTAINER-001: lite image builds successfully', { skip: skipReason || undefined }, () => {
    const result = execSync(`${runtime} build -f Dockerfile.lite -t ${LITE_TAG} . 2>&1`, {
      cwd: PROJECT_ROOT,
      encoding: 'utf-8',
      timeout: LITE_BUILD_TIMEOUT,
    });
    assert.ok(
      result.includes('Successfully') || result.includes('naming to'),
      'Lite image should build successfully',
    );
  });

  it('CONTAINER-002: full image builds successfully', { skip: skipReason || undefined }, () => {
    const result = execSync(`${runtime} build -f Dockerfile.full -t ${FULL_TAG} . 2>&1`, {
      cwd: PROJECT_ROOT,
      encoding: 'utf-8',
      timeout: FULL_BUILD_TIMEOUT,
    });
    assert.ok(
      result.includes('Successfully') || result.includes('naming to'),
      'Full image should build successfully',
    );
  });

  it('CONTAINER-004: container health check returns 200', { skip: skipReason || undefined }, () => {
    execSync(
      `${runtime} run -d --name ${LITE_CONTAINER} -p ${HOST_PORT}:${CONTAINER_PORT} -e PAGEHAUL_HOST=0.0.0.0 ${LITE_TAG}`,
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
      execSync(`${runtime} rm -f ${LITE_CONTAINER}`, { stdio: 'pipe' });
    }
  });
});
