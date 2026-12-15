// SPDX-License-Identifier: MIT
// ─── Container build and lifecycle tests ────────────────────────────────────
// Requires a container runtime (Podman or Docker). All tests skip cleanly when
// neither is available (no false failures in CI environments without containers).

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

// why: a present-but-networkless runtime produces a real ETIMEDOUT inside `npm ci`, not a
// product defect. The runtime gate alone cannot see this. Host-side `npm ping` can
// succeed while rootless Podman's container network namespace is blocked (this sandbox),
// so also verify from inside a container with --network=host before running builds.
function registryReachable() {
  try {
    execSync('npm ping --registry https://registry.npmjs.org --fetch-timeout=8000', {
      stdio: 'ignore',
      timeout: 12_000,
    });
  } catch {
    return false;
  }
  // Container-side check: can the runtime reach the npm registry from inside a
  // container with host networking? If not, every container build will ETIMEDOUT.
  try {
    execSync(
      `${runtime} run --rm --network=host node:24-slim npm ping --registry https://registry.npmjs.org --fetch-timeout=8000`,
      { stdio: 'ignore', timeout: 20_000 },
    );
    return true;
  } catch {
    return false;
  }
}

const runtime = detectContainerRuntime();
const forced = process.env.PAGEHAUL_CONTAINER_FORCE === '1';
const skipReason = !runtime
  ? 'No container runtime (podman/docker) available'
  : !forced && !registryReachable()
    ? 'npm registry unreachable — container build requires network (set PAGEHAUL_CONTAINER_FORCE=1 to override)'
    : false;

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// why: podman rejects short image names (pagehaul/test:lite) unless
// unqualified-search-registries is configured. Qualify with localhost/ so
// `podman run` can resolve locally-built images without registries.conf edits.
// docker accepts localhost/ prefix for local tags too, so this is safe for
// both runtimes.
const LITE_TAG = runtime === 'podman' ? 'localhost/pagehaul/test:lite' : 'pagehaul/test:lite';
const FULL_TAG = runtime === 'podman' ? 'localhost/pagehaul/test:full' : 'pagehaul/test:full';
const LITE_CONTAINER = 'pagehaul-test-lite';
const FULL_CONTAINER = 'pagehaul-test-full';
const CONTAINER_PORT = 7717;

// podman build defaults to --layers=true: every RUN/COPY is committed as its own
// image. The rmi -f in after() drops the tag but leaves that whole chain behind
// as dangling images — measured on a dev host: 104 untagged layers, 2.16 GB,
// accumulated over 3 weeks of E2E runs. --layers=false commits the build once, so
// rmi removes everything it created. docker/BuildKit never persists intermediate
// images, so the flag is podman-only (docker build rejects it).
const LAYERS_FLAG = runtime === 'podman' ? '--layers=false' : '';
// why: the sandbox's default bridge network blocks outbound npm registry access
// inside container builds (ETIMEDOUT on npm ci). --network=host lets the build
// use the host's network namespace where npm ci works. Supported by both podman
// and docker build.
const BUILD_NETWORK_FLAG = '--network=host';

// why: the skip is applied per-case rather than on the describe — a suite-level skip reports
// "0 tests / 0 skipped", which reads as a vanished file in CI output.
describe('Container build & lifecycle', () => {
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

  it(
    'CONTAINER-001: lite image builds successfully',
    { skip: skipReason || undefined, timeout: 600_000 },
    () => {
      const result = execSync(
        `${runtime} build ${LAYERS_FLAG} ${BUILD_NETWORK_FLAG} -f Dockerfile.lite -t ${LITE_TAG} . 2>&1`,
        {
          cwd: PROJECT_ROOT,
          encoding: 'utf-8',
        },
      );
      assert.ok(
        result.includes('Successfully') ||
          result.includes('naming to') ||
          result.includes('Complete'),
        'Lite image should build successfully',
      );
    },
  );

  it(
    'CONTAINER-002: full image builds successfully',
    { skip: skipReason || undefined, timeout: 900_000 },
    () => {
      const result = execSync(
        `${runtime} build ${LAYERS_FLAG} ${BUILD_NETWORK_FLAG} -f Dockerfile.full -t ${FULL_TAG} . 2>&1`,
        {
          cwd: PROJECT_ROOT,
          encoding: 'utf-8',
        },
      );
      assert.ok(
        result.includes('Successfully') ||
          result.includes('naming to') ||
          result.includes('Complete'),
        'Full image should build successfully',
      );
    },
  );

  it(
    'CONTAINER-004: container health check returns 200',
    { skip: skipReason || undefined, timeout: 120_000 },
    () => {
      execSync(
        `${runtime} run -d --name ${LITE_CONTAINER} --network=host -e PAGEHAUL_HOST=0.0.0.0 ${LITE_TAG}`,
        { stdio: 'pipe' },
      );

      try {
        let health = null;
        const deadline = Date.now() + 60_000; // 60s — rootless Podman containers need more startup time
        let lastErr = null;

        // Retry loop: poll /health instead of a hardcoded sleep
        // --network=host means the container shares the host network, so
        // curl hits 7717 directly (no port mapping).
        while (Date.now() < deadline) {
          try {
            const result = execSync(`curl -sf http://127.0.0.1:${CONTAINER_PORT}/health`, {
              encoding: 'utf-8',
              timeout: 10_000,
            });
            health = JSON.parse(result);
            break;
          } catch (err) {
            lastErr = err;
          }
          execSync('sleep 2', { stdio: 'pipe' });
        }

        assert.ok(
          health !== null,
          `Server should become reachable within 60s (last err: ${lastErr?.message || 'none'})`,
        );
        assert.equal(health.ok, true, 'Health check should return ok: true');
      } finally {
        execSync(`${runtime} rm -f ${LITE_CONTAINER}`, { stdio: 'pipe' });
      }
    },
  );
});
