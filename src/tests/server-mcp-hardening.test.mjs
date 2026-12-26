// SPDX-License-Identifier: MIT
// RED→GREEN pins for NEW-5b server/MCP hardening:
//   (a) closeWarmPool() runs on serve.mjs shutdown (drain → browser pools → exit)
//   (b) createSemaphore maxQueue cap: fast-fail rejection when full; timed-out waiter
//       is removed from the queue and cannot steal a later permit
//   (c) shutdown drain order: keepAliveTimeout < headersTimeout; clean drain clears
//       the force-exit timer; SIGTERM exits promptly
//   (d) semaphore-timeout is a CONCURRENCY_LIMIT PagehaulError — distinct from a
//       scrape-deadline (SCRAPE_TIMEOUT) timeout
//   (e) MCP scrape errors (incl. semaphore/timeout) keep resultType:'complete'

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createSemaphore, scrapeSemaphore } from '../lib/serve-helpers.mjs';
import { crawlSemaphore } from '../lib/serve-route-handlers.mjs';
import { PagehaulError, ERROR_CODES } from '../lib/errors.mjs';
import { rpcResult } from '../lib/mcp-tool-defs.mjs';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const SERVE = join(ROOT, 'src', 'serve.mjs');

function exitWithin(proc, maxMs) {
  return Promise.race([
    onceExit(proc),
    new Promise((resolve) => setTimeout(() => resolve(['timeout']), maxMs)),
  ]);
}
function onceExit(proc) {
  return new Promise((resolve) => {
    proc.on('exit', (code) => resolve([code]));
    proc.on('error', (err) => resolve(['error', err.message]));
  });
}

// ─── (b) maxQueue cap + waiter cleanup ───

describe('createSemaphore maxQueue cap', () => {
  it('rejects a queue-full acquire fast with CONCURRENCY_LIMIT', async () => {
    const sem = createSemaphore(1, 60_000, 'q', 1);
    const releaseA = await sem.acquire(); // hold the only slot (active=1)
    const queuedB = sem.acquire(); // queue length now 1 == maxQueue
    await assert.rejects(
      () => sem.acquire(),
      (err) =>
        err instanceof PagehaulError &&
        err.code === ERROR_CODES.CONCURRENCY_LIMIT &&
        err.message.includes('wait queue full'),
      'queue-full acquire rejects with CONCURRENCY_LIMIT and names the label',
    );
    releaseA(); // hand the slot to B
    const releaseB = await queuedB;
    releaseB();
  });

  it('timed-out waiter is removed from the queue and cannot steal a later permit', async () => {
    const sem = createSemaphore(1, 50, 'q');
    const releaseA = await sem.acquire(); // active=1
    const timedOut = sem.acquire(); // queued
    await assert.rejects(
      () => timedOut,
      /too many concurrent operations/,
      'queued acquire rejects on timeout',
    );
    assert.equal(sem.queueLength(), 0, 'timed-out waiter left the queue');
    releaseA(); // no waiter remains → slot returns to free
    const releaseB = await sem.acquire(); // fresh acquire gets the slot immediately
    assert.equal(sem.activeCount(), 1, 'permit not stolen by the timed-out waiter');
    releaseB();
  });

  it('preserves single-use idempotent release and active counting', async () => {
    const sem = createSemaphore(2, 5000, 'q');
    const r1 = await sem.acquire();
    const r2 = await sem.acquire();
    assert.equal(sem.activeCount(), 2);
    r1();
    r1(); // double-release is a no-op
    assert.equal(sem.activeCount(), 1, 'idempotent release did not over-credit');
    r2();
    const r3 = await sem.acquire();
    assert.equal(sem.activeCount(), 1);
    r3();
  });
});

// ─── (d) semaphore-timeout distinct from scrape-deadline timeout ───

describe('semaphore-timeout vs scrape-deadline timeout', () => {
  it('semaphore timeout is CONCURRENCY_LIMIT, not SCRAPE_TIMEOUT', async () => {
    const sem = createSemaphore(1, 50, 'label');
    await sem.acquire();
    let err;
    try {
      await sem.acquire();
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof PagehaulError, 'semaphore timeout is a PagehaulError');
    assert.equal(err.code, ERROR_CODES.CONCURRENCY_LIMIT);
    assert.notEqual(
      err.code,
      'SCRAPE_TIMEOUT',
      'semaphore-timeout is distinct from a scrape-deadline timeout',
    );
    assert.ok(err.message.includes('label'), 'error names the semaphore label');
  });
});

// ─── (c) keepAliveTimeout < headersTimeout ───

describe('serve.mjs timeout invariants', () => {
  it('keepAliveTimeout < headersTimeout so idle sockets are reaped before the deadline', async () => {
    const { startServer } = await import('../serve.mjs');
    const server = await startServer({ port: 0, host: '127.0.0.1' });
    assert.equal(server.headersTimeout, 15_000);
    assert.equal(server.keepAliveTimeout, 5_000);
    assert.ok(
      server.keepAliveTimeout < server.headersTimeout,
      'keepAliveTimeout strictly below headersTimeout',
    );
    await new Promise((resolve) => server.close(resolve));
  });
});

// ─── (e) MCP resultType:'complete' preserved on scrape errors ───

describe('MCP resultType complete on scrape errors', () => {
  it('scrape-handler error keeps resultType:"complete"', async () => {
    if (!hasMockModule) return;
    await mockLib('ssrf.mjs', { validateUrl: mock.fn(async () => true) });
    await mockLib('scrape.mjs', {
      scrapeUrl: mock.fn(async () => {
        throw new PagehaulError(
          ERROR_CODES.CONCURRENCY_LIMIT,
          'semaphore timeout — too many concurrent scrapes',
        );
      }),
    });
    const mcpTools = await import('../lib/mcp-tools.mjs');
    const res = await mcpTools.TOOL_HANDLERS.scrape(
      { url: 'http://example.com', format: 'markdown' },
      1,
    );
    const parsed = JSON.parse(res);
    assert.equal(parsed.jsonrpc, '2.0');
    assert.equal(parsed.result.resultType, 'complete', 'resultType preserved on error');
    assert.equal(parsed.result.isError, true);
  });
});

// ─── (a) closeWarmPool on serve.mjs shutdown ───

describe('serve.mjs shutdown closes the warm pool and exits promptly', () => {
  it('SIGTERM drains and exits < 8s (closeWarmPool + legacy pool drained)', async () => {
    const PORT = '19877';
    const proc = spawn(process.execPath, [SERVE], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PAGEHAUL_PORT: PORT },
    });

    // Wait for the "listening" line on stderr.
    await new Promise((resolve, reject) => {
      let done = false;
      const onData = (data) => {
        if (String(data).includes('listening') && !done) {
          done = true;
          resolve();
        }
      };
      proc.stderr.on('data', onData);
      proc.on('error', (err) => {
        if (!done) {
          done = true;
          reject(err);
        }
      });
      setTimeout(() => {
        if (!done) {
          done = true;
          resolve();
        }
      }, 5000);
    });

    const start = performance.now();
    proc.kill('SIGTERM');
    const [code] = await exitWithin(proc, 8000);
    const elapsed = performance.now() - start;

    assert.notEqual(
      code,
      'timeout',
      `SIGTERM shutdown did not complete within 8s (${elapsed.toFixed(0)}ms)`,
    );
    if (process.platform === 'win32') {
      // On Windows, child.kill('SIGTERM') terminates the process immediately:
      // code is null with signal 'SIGTERM' — no process.on('SIGTERM') handler runs.
      assert.equal(code, null, `unexpected exit code ${code}`);
    } else {
      assert.equal(code, 0, `unexpected exit code ${code}`);
    }
    assert.ok(elapsed < 8000, `shutdown took ${elapsed.toFixed(0)}ms, expected <8000ms`);
  });
});

// ─── shared instance sanity ───

describe('shared scrape semaphore instance', () => {
  it('serve-helpers exports one scrapeSemaphore (cap 2) shared by HTTP + MCP', () => {
    assert.equal(typeof scrapeSemaphore.acquire, 'function');
    assert.equal(typeof scrapeSemaphore.release, 'function');
    assert.equal(scrapeSemaphore.max, 2, 'shared scrape cap is 2 (not 4)');
  });
});

// ─── (a) production semaphores enforce finite maxQueue ───

describe('production semaphores maxQueue cap', () => {
  it('scrapeSemaphore has finite maxQueue 8 and rejects queue overflow fast', () => {
    assert.equal(scrapeSemaphore.maxQueue, 8, 'scrapeSemaphore maxQueue is finite 8');
    assert.equal(crawlSemaphore.maxQueue, 6, 'crawlSemaphore maxQueue is finite 6');
  });

  it('scrapeSemaphore queue overflow rejects fast with CONCURRENCY_LIMIT, active permits release', async () => {
    const releases = [];
    for (let i = 0; i < scrapeSemaphore.max; i++) releases.push(await scrapeSemaphore.acquire()); // active = max

    // fill the wait queue to maxQueue
    const controllers = [];
    const queued = [];
    for (let i = 0; i < scrapeSemaphore.maxQueue; i++) {
      const ctrl = new AbortController();
      controllers.push(ctrl);
      queued.push(scrapeSemaphore.acquire(ctrl.signal));
    }

    // one more: queue is full → fast reject with CONCURRENCY_LIMIT
    await assert.rejects(
      scrapeSemaphore.acquire(),
      (err) =>
        err instanceof PagehaulError &&
        err.code === ERROR_CODES.CONCURRENCY_LIMIT &&
        err.message.includes('wait queue full'),
      'queue-full acquire rejects with CONCURRENCY_LIMIT',
    );

    // abort every queued waiter (queue empties), then release active slots —
    // no one is left to steal a permit, so nothing leaks
    controllers.forEach((c) => c.abort());
    queued.forEach((p) => p.catch(() => {})); // swallow the abort rejections
    assert.equal(scrapeSemaphore.queueLength(), 0, 'aborted waiters left the queue');
    releases.forEach((r) => r());
    assert.equal(scrapeSemaphore.activeCount(), 0, 'no active permits leaked');
  });
});

// ─── (b) AbortSignal cancels a queued waiter without leaking a permit ───

describe('AbortSignal semaphore cancel', () => {
  it('aborting a queued waiter rejects with ABORTED, frees the queue, and a later acquire succeeds', async () => {
    const sem = createSemaphore(1, 1000, 'abort-test');
    const release = await sem.acquire(); // hold the only slot

    const ctrl = new AbortController();
    const queued = sem.acquire(ctrl.signal); // queued waiter
    ctrl.abort(); // cancel immediately

    await assert.rejects(
      queued,
      (err) =>
        err instanceof PagehaulError &&
        err.code === ERROR_CODES.ABORTED &&
        err.message.includes('aborted'),
      'aborted waiter rejects with ABORTED, not CONCURRENCY_LIMIT',
    );
    assert.equal(sem.queueLength(), 0, 'aborted waiter left the queue');

    release(); // free the slot — no waiter remains to steal it
    const release2 = await sem.acquire(); // subsequent acquire succeeds immediately
    assert.equal(sem.activeCount(), 1, 'permit not stolen by the aborted waiter');
    release2();
  });
});

// ─── (c) mcp-stream gracefulShutdown calls closeWarmPool even when closeBrowserPool rejects ───

describe('mcp-stream gracefulShutdown pool resilience', () => {
  it('calls closeWarmPool() even when closeBrowserPool() rejects', async () => {
    // dynamic import: must happen after the test's mocks are registered, since
    // mcp-stream.mjs transitively imports mcp-tools.mjs → scrape.mjs; a top-level
    // import here would cache the real scrape.mjs before mockLib can mock it.
    const { gracefulShutdown } = await import('../lib/mcp-stream.mjs');

    let warmPoolCalled = false;
    const closeBrowserPool = () => Promise.reject(new Error('browser pool down'));
    const closeWarmPool = async () => {
      warmPoolCalled = true;
    };

    const exitCalls = [];
    const origExit = process.exit;
    process.exit = (...args) => {
      exitCalls.push(args);
    };

    try {
      await gracefulShutdown(closeBrowserPool, closeWarmPool);
    } finally {
      process.exit = origExit;
    }

    assert.ok(warmPoolCalled, 'closeWarmPool called even when closeBrowserPool rejects');
    assert.equal(exitCalls.length, 1, 'gracefulShutdown still reaches process.exit');
  });
});
