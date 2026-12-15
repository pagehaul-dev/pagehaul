// SPDX-License-Identifier: MIT
// ─── The packed tarball, installed into an empty directory, must work ────────
// Regression: two of the three launch-blocking defects were packaging-boundary
// failures that every dev-tree test passed through. `init` climbed three
// `dirname` levels and landed on `node_modules/` once packed
// (`init-packed-layout.test.mjs` pins that one). The lite Docker image inherits
// distroless `ENTRYPOINT ["/nodejs/bin/node"]`, so a documented `node src/...`
// invocation became `node node src/...`.
//
// Both classes share one root cause: the dev tree is not the shipped artifact,
// and no test asserted the shipped artifact's surface. This one does.
//
// WHAT MAKES THIS NON-VACUOUS: every assertion below runs against files
// extracted from a real `npm pack` tarball into a fresh directory, and case 1
// additionally asserts that the module it imported resolved INSIDE that
// directory. Without that path check, all of the rest could pass against the
// dev tree and the file would assert nothing about what npm ships.
//
// WHY IT DOES NOT RUN `npm install`: that fetches 8 runtime deps from the
// registry and turns a unit test into a network test. The tarball is extracted
// over a symlink to the already-installed `src/node_modules` instead — real
// artifact, no dependency fetch. Same shape as `init-packed-layout.test.mjs`;
// copied rather than imported, because importing a test file RUNS its tests.
//
// CAUTION — `src/package.json` declares `prepare: git config core.hooksPath
// .githooks` (`:57` in the current file). It is inert only because
// `src/.npmrc:1` sets `ignore-scripts=true`. If that ever flips, each run of
// this file rewrites `.git/config`.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK_TIMEOUT = 180_000;
const PROBE_TIMEOUT = 30_000;

/** Files `files[]` declares that are not imported by any probe — presence only. */
const DECLARED_DOCS = [
  'NOTICE',
  'THIRD_PARTY_LICENSES.md',
  'SECURITY.md',
  'QUICKSTART.md',
  'SKILL.md',
  'CHANGELOG.md',
];

/** @type {{tmp: string, pkgRoot: string, proj: string}} */
const room = {};

before(() => {
  // why a plain message: on a fresh clone with no install the symlink step
  // throws an opaque ENOENT, and `npm test` on a bare clone must say why.
  assert.ok(
    fs.existsSync(path.join(SRC, 'node_modules')),
    'src/node_modules is missing — run `npm ci` in src/ first',
  );

  room.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cleanroom-'));
  execFileSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['pack', '--pack-destination', room.tmp],
    {
      cwd: SRC,
      stdio: 'pipe',
      timeout: PACK_TIMEOUT,
      shell: process.platform === 'win32',
    },
  );
  const tgz = fs.readdirSync(room.tmp).find((f) => f.endsWith('.tgz'));
  assert.ok(tgz, 'npm pack produced no tarball');

  room.proj = path.join(room.tmp, 'proj');
  room.pkgRoot = path.join(room.proj, 'node_modules', 'pagehaul');
  fs.mkdirSync(room.pkgRoot, { recursive: true });
  execFileSync(
    'tar',
    ['-xzf', path.join(room.tmp, tgz), '-C', room.pkgRoot, '--strip-components=1'],
    {
      stdio: 'pipe',
      timeout: PROBE_TIMEOUT,
    },
  );
  // dependency resolution without a network fetch — see the header
  fs.symlinkSync(path.join(SRC, 'node_modules'), path.join(room.pkgRoot, 'node_modules'), 'dir');
});

after(() => {
  // why force: an assert above may have thrown, and a RED run that leaks a full
  // dependency tree into tmp on every attempt makes the next failure unreadable.
  if (room.tmp) fs.rmSync(room.tmp, { recursive: true, force: true });
});

/**
 * Run an ESM payload with the extracted package as the resolution root.
 * argv form, never a shell string, so quoting cannot differ per platform.
 * @param {string} payload
 * @returns {{ status: number|null, stdout: string, stderr: string }}
 */
function probe(payload) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', payload], {
    cwd: room.proj,
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

describe('T12 — the packed tarball runs from a clean install', () => {
  it('resolves `pagehaul` inside the extracted package', () => {
    // why both assertions: the count pins a shrinking public surface, but only
    // the resolved path proves this file is testing the TARBALL and not the
    // dev tree. A green count alone could come from `src/` via self-reference.
    const r = probe(
      'const m = await import("pagehaul");' +
        'console.log(JSON.stringify({ count: Object.keys(m).length, resolved: import.meta.resolve("pagehaul") }));',
    );
    assert.equal(r.status, 0, `import('pagehaul') failed in the packed layout:\n${r.stderr}`);
    const { count, resolved } = JSON.parse(r.stdout.trim());
    assert.ok(count >= 41, `packed entry exports ${count} names, expected >= 41`);
    // fs.realpathSync resolves macOS /var -> /private/var symlinks; pathToFileURL
    // normalizes Windows backslashes into forward slashes inside file:// URLs.
    const pkgRootUrl = pathToFileURL(fs.realpathSync(room.pkgRoot)).href;
    assert.ok(
      resolved.startsWith(pkgRootUrl),
      `pagehaul resolved to ${resolved}, which is OUTSIDE the extracted package (${room.pkgRoot})`,
    );
  });

  it('refuses a deep path import through the exports map', () => {
    // why "status !== 0 && message" rather than "it threw": spawnSync reports a
    // non-zero exit as a return value, not an exception. This is a shipped
    // contract pin — Node enforces it by self-reference in the dev tree too, so
    // it proves nothing about tarball contents on its own.
    const r = probe('await import("pagehaul/src/lib/scrape.mjs");');
    assert.notEqual(r.status, 0, 'a deep import through the exports map was allowed');
    assert.match(r.stderr, /ERR_PACKAGE_PATH_NOT_EXPORTED/);
  });

  it('ships every `bin` target the manifest declares, and they run', () => {
    // why follow the manifest rather than hardcode two paths: following the map
    // catches a bin target that `files[]` does not ship. Hardcoding catches a
    // typo but not that coupling.
    const manifest = JSON.parse(fs.readFileSync(path.join(room.pkgRoot, 'package.json'), 'utf8'));
    for (const [name, target] of Object.entries(manifest.bin)) {
      assert.ok(
        fs.existsSync(path.join(room.pkgRoot, target)),
        `bin "${name}" points at ${target}, which is not in the tarball`,
      );
    }

    // why run it: existsSync also passes on a file with a syntax error or a
    // missing import, and a broken bin is exactly the defect class this file
    // exists for. Invoked through process.execPath, not the bin shim, so this
    // tests the entry file that ships rather than npm's .cmd wrapper.
    const cli = spawnSync(process.execPath, [path.join(room.pkgRoot, 'scrape.mjs'), '--version'], {
      cwd: room.proj,
      encoding: 'utf8',
      timeout: PROBE_TIMEOUT,
    });
    assert.equal(cli.status, 0, `packed CLI exited ${cli.status}:\n${cli.stderr}`);
    assert.match(cli.stdout, /^pagehaul v\d+\.\d+\.\d+/m);

    // why a JSON-RPC round trip: it is the only proof the MCP entry point is
    // loadable by a real client, which is the interface the package advertises.
    const mcp = spawnSync(process.execPath, [path.join(room.pkgRoot, 'lib', 'mcp.mjs')], {
      cwd: room.proj,
      encoding: 'utf8',
      timeout: PROBE_TIMEOUT,
      input: `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2026-07-28',
          capabilities: {},
          clientInfo: { name: 'cleanroom-probe', version: '1' },
        },
      })}\n`,
    });
    assert.ok(
      /"result"/.test(mcp.stdout ?? ''),
      `packed MCP entry returned no result:\n${mcp.stdout}${mcp.stderr}`,
    );
  });

  it('ships the declared docs and nothing from the source tree', () => {
    for (const name of DECLARED_DOCS) {
      assert.ok(
        fs.existsSync(path.join(room.pkgRoot, name)),
        `${name} is declared in files[] but is absent from the extracted tree`,
      );
    }
    // why: `files[]` lists `lib/` and four top-level scripts. If a bare `src/`
    // directory ever appears, the packing config regressed — the tarball would
    // nest the package inside itself.
    assert.ok(
      !fs.existsSync(path.join(room.pkgRoot, 'src')),
      'the extracted package contains a src/ directory — files[] regressed',
    );
  });

  it('ships only README MCP blocks a client will accept', () => {
    // why parse rather than count: a regex or fence count cannot tell a valid
    // client config from a plausible-looking fragment. The earlier draft
    // counted fences and would have stayed green through any malformed edit.
    const readme = fs.readFileSync(path.join(room.pkgRoot, 'README.md'), 'utf8');
    const blocks = [...readme.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
    assert.ok(blocks.length > 0, 'the shipped README has no ```json blocks — this pin is vacuous');
    for (const body of blocks) {
      const parsed = JSON.parse(body);
      assert.ok(
        Object.hasOwn(parsed, 'mcpServers'),
        `a shipped README json block is not a client config (no mcpServers):\n${body}`,
      );
    }
  });
});
