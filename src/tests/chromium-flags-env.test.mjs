// SPDX-License-Identifier: MIT
// ─── CHROMIUM_FLAGS must reach the actual launch flags ──────────────────────
// `Dockerfile.full` sets ENV CHROMIUM_FLAGS="--no-sandbox --disable-setuid-sandbox"
// and comments that the flag is mandatory inside a container. Nothing in `src/` read
// that variable, so the value was decorative: the full image — the only variant that
// exists to run Chromium — launched the browser with a sandbox it cannot build. A
// container has no user namespace for it, and the image runs as a non-root USER, so
// the setuid fallback is unavailable. Browser tiers failed inside that image with
// "No usable sandbox", and no test could see it: `container.test.mjs` asserts the
// images BUILD and polls /health from the host, and /health never starts a browser.
//
// WHY A CHILD PROCESS: `_getEffectiveBaseFlags()` memoizes on first call, so a test in
// this process would read whatever the previous test froze. Each case gets a fresh
// interpreter instead — same reason `helpers/module-mock.mjs` derives module surfaces
// out of process.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const LIB = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'lib',
  'browser-launch.mjs',
);

/** Launch flags as computed in a fresh process with exactly these env vars applied. */
function flagsWith(env) {
  const script = `import { _getEffectiveBaseFlags } from ${JSON.stringify(pathToFileURL(LIB).href)};
console.log(JSON.stringify(_getEffectiveBaseFlags()));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 30_000,
  });
  return JSON.parse(out.trim().split('\n').pop());
}

describe('CHROMIUM_FLAGS reaches the launch flags', () => {
  it('container flags declared by the image are applied', () => {
    const flags = flagsWith({ CHROMIUM_FLAGS: '--no-sandbox --disable-setuid-sandbox' });
    assert.ok(flags.includes('--no-sandbox'), `--no-sandbox missing from ${JSON.stringify(flags)}`);
    assert.ok(flags.includes('--disable-setuid-sandbox'));
  });

  it('the variable is not in effect when it is empty', () => {
    const flags = flagsWith({ CHROMIUM_FLAGS: '' });
    assert.ok(
      !flags.includes('--disable-setuid-sandbox'),
      `a flag materialised from an empty variable: ${JSON.stringify(flags)}`,
    );
  });

  it('repeated flags collapse to one', () => {
    const flags = flagsWith({ CHROMIUM_FLAGS: '--no-sandbox --no-sandbox' });
    assert.equal(flags.filter((f) => f === '--no-sandbox').length, 1);
  });
});
