// SPDX-License-Identifier: MIT
// Regression pins for PR4 watch & scheduling (INC-04, INC-21):
//   - hash key incorporates format/selector/tenantId (no cross-tenant/scoping collision)
//   - saveHash writes to a unique temp file per call (no concurrent-write corruption)
//   - watchLoop installs one-time signal handlers (no duplicate listener accumulation)
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { saveHash, watchLoop } from '../lib/watch.mjs';

const SRC_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

describe('PR4 watch pins (INC-04, INC-21)', () => {
  let dir;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pagehaul-watch-pin-'));
    process.env.PAGEHAUL_WATCH_HASH_DIR = dir;
  });
  afterEach(async () => {
    delete process.env.PAGEHAUL_WATCH_HASH_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('hash key differentiates format/selector/tenantId, overwriting same key (INC-04)', async () => {
    const url = 'https://example.com/page';
    const base = { format: 'markdown', selector: '.a', tenantId: 't1' };
    await saveHash(url, 'h1', 'c1', base);
    await saveHash(url, 'h2', 'c2', { ...base, selector: '.b' }); // different selector -> different file
    await saveHash(url, 'h3', 'c3', { ...base, tenantId: 't2' }); // different tenant -> different file
    await saveHash(url, 'h4', 'c4', { ...base, format: 'json' }); // different format -> different file
    await saveHash(url, 'h5', 'c5', base); // same key as base -> overwrite, no new file

    const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
    assert.equal(
      files.length,
      4,
      `expected 4 distinct hash files, got ${files.length}: ${files.join(', ')}`,
    );

    const pairs = await Promise.all(
      files.map((f) => readFile(join(dir, f), 'utf8').then(JSON.parse)),
    );
    const hashes = new Set(pairs.map((p) => p.hash));
    assert.equal(hashes.size, 4);
    assert.ok(hashes.has('h5'), 'same-key overwrite kept the latest content');
    assert.ok(!hashes.has('h1'), 'same-key overwrite replaced rather than duplicated');
  });

  it('concurrent saveHash writes do not corrupt the target (INC-04 tmp race)', async () => {
    const url = 'https://example.com/page';
    const base = { format: 'markdown', selector: '.a', tenantId: 't1' };
    await Promise.all([
      saveHash(url, 'h-a', 'content-a'.repeat(40), base),
      saveHash(url, 'h-b', 'content-b'.repeat(40), base),
      saveHash(url, 'h-c', 'content-c'.repeat(40), base),
    ]);
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'));
    assert.equal(files.length, 1, 'exactly one target file, no stray .tmp');
    const parsed = JSON.parse(await readFile(join(dir, files[0]), 'utf8'));
    assert.ok(
      ['h-a', 'h-b', 'h-c'].includes(parsed.hash),
      'final content is one of the concurrent writes',
    );
  });

  it('saveHash creates dir with 0o700 and temp file with 0o600 (PR-E2)', async () => {
    if (process.platform === 'win32') return; // NTFS has no POSIX permission bits
    const url = 'https://example.com/page';
    await saveHash(url, 'h1', 'content');
    const stat = await import('node:fs/promises').then((fs) => fs.stat(dir));
    assert.equal(
      stat.mode & 0o777,
      0o700,
      `hash dir must be 0o700, got ${(stat.mode & 0o777).toString(8)}`,
    );
    const files = await readdir(dir);
    const jsonFile = files.find((f) => f.endsWith('.json'));
    assert.ok(jsonFile, 'a .json hash file must exist');
    const fileStat = await import('node:fs/promises').then((fs) => fs.stat(join(dir, jsonFile)));
    assert.equal(
      fileStat.mode & 0o777,
      0o600,
      `hash file must be 0o600, got ${(fileStat.mode & 0o777).toString(8)}`,
    );
  });

  it('inFlight guard: overlapping check() calls do not run concurrently (PR-E2)', async () => {
    const { createServer } = await import('node:http');
    const prevBypass = process.env.PAGEHAUL_SSRF_BYPASS;
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    const html = '<html><body><h1>Hello</h1><p>watch content</p></body></html>';
    let active = 0;
    let maxActive = 0;
    let totalCalls = 0;
    const ac = new AbortController();
    // ~30ms response delay + 10ms interval: without the guard the interval
    // fires while check() is in flight and a second request overlaps.
    // Count only the watched path — one check also fetches /robots.txt and
    // /ai.txt concurrently, which is not check-vs-check overlap.
    const server = createServer((req, res) => {
      if (req.url !== '/') {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      active++;
      maxActive = Math.max(maxActive, active);
      totalCalls++;
      req.on('error', () => {});
      res.on('error', () => {});
      setTimeout(() => {
        active--;
        try {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(html);
        } catch {
          /* client aborted — ignore */
        }
        if (totalCalls >= 2) setImmediate(() => ac.abort());
      }, 30);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    let safety;
    try {
      const loopDone = watchLoop(`http://127.0.0.1:${port}/`, {
        interval: 10,
        tier: 'light',
        signal: ac.signal,
      });
      await Promise.race([
        loopDone,
        new Promise((_, reject) => {
          safety = setTimeout(() => {
            ac.abort();
            reject(new Error('watchLoop inFlight test hit safety timeout'));
          }, 5000);
        }),
      ]);
      assert.equal(maxActive, 1, `overlapping checks detected: maxActive=${maxActive}`);
      assert.ok(totalCalls >= 2, `expected >=2 calls, got ${totalCalls}`);
    } finally {
      clearTimeout(safety);
      await new Promise((resolve) => server.close(resolve));
      if (prevBypass === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
      else process.env.PAGEHAUL_SSRF_BYPASS = prevBypass;
    }
  });

  it('watchLoop honors an externally-aborted AbortSignal (PR-E2)', async () => {
    const watchPath = 'file://' + join(SRC_DIR, 'lib/watch.mjs');
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
          import { watchLoop } from ${JSON.stringify(watchPath)};
          // AbortController/AbortSignal are globals in Node >= 15 — no 'node:abort-controller' builtin
          const ac = new AbortController();
          ac.abort(); // already aborted
          await watchLoop('http://127.0.0.1:1/', { interval: 50, signal: ac.signal });
          console.log('ABORTED_CLEAN_EXIT');
          process.exit(0);
        `,
      ],
      { cwd: SRC_DIR, encoding: 'utf8' },
    );
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const { code } = await new Promise((resolve) => {
      child.on('exit', (c) => resolve({ code: c }));
      setTimeout(() => child.kill('SIGKILL'), 10000);
    });
    assert.equal(code, 0, `child exited cleanly, code=${code}, stderr: ${stderr}`);
    assert.match(
      stdout,
      /ABORTED_CLEAN_EXIT/,
      'watchLoop must return immediately on aborted signal',
    );
  });

  it('repeated watchLoop calls do not accumulate signal listeners (INC-04 / INC-21)', async () => {
    const watchPath = 'file://' + join(SRC_DIR, 'lib/watch.mjs');
    // Windows: SIGTERM kills immediately (TerminateProcess, no graceful handling),
    // SIGHUP is unsupported. Only SIGINT (via CTRL+C) can be handled gracefully.
    const isWindows = process.platform === 'win32';
    const signals = isWindows ? ['SIGINT'] : ['SIGINT', 'SIGTERM', 'SIGHUP'];
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
          import { watchLoop } from ${JSON.stringify(watchPath)};
          const report = (label) => {
            console.log(
              JSON.stringify({
                label,
                sigint: process.listenerCount('SIGINT'),
                sigterm: process.listenerCount('SIGTERM'),
                sighup: process.listenerCount('SIGHUP'),
              }),
            );
          };
          const signals = ${JSON.stringify(signals)};
          const isWindows = process.platform === 'win32';
          // Schedule all signals upfront so they fire while watchLoop is
          // waiting — placing setTimeout after watchLoop would deadlock.
          // On Windows, process.kill(pid, 'SIGINT') calls TerminateProcess and
          // exits with code=1 without delivering the signal to JS listeners,
          // so use process.emit(sig) to trigger the registered handler directly.
          for (let i = 0; i < signals.length; i++) {
            setTimeout(() => {
              if (isWindows) {
                process.emit(signals[i]);
              } else {
                process.kill(process.pid, signals[i]);
              }
            }, 150 + i * 800);
          }
          (async () => {
            for (const sig of signals) {
              await watchLoop('http://127.0.0.1:1/', { interval: 100000 });
              report('after-' + sig);
            }
            process.exit(0);
          })();
        `,
      ],
      { cwd: SRC_DIR, encoding: 'utf8' },
    );
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const { code, signal } = await new Promise((resolve) => {
      child.on('exit', (c, s) => resolve({ code: c, signal: s }));
      setTimeout(() => child.kill('SIGKILL'), 15000);
    });
    assert.equal(
      code,
      0,
      `child exited cleanly after watchLoop + signal cycles, got code=${code} signal=${signal}. stderr: ${stderr}`,
    );
    const reports = stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    assert.equal(
      reports.length,
      signals.length,
      `expected ${signals.length} cleanup reports. stderr: ${stderr}`,
    );
    for (const r of reports) {
      assert.equal(r.sigint, 0, `SIGINT listeners not cleared: ${JSON.stringify(r)}`);
      assert.equal(r.sigterm, 0, `SIGTERM listeners not cleared: ${JSON.stringify(r)}`);
      assert.equal(r.sighup, 0, `SIGHUP listeners not cleared: ${JSON.stringify(r)}`);
    }
  });
});
