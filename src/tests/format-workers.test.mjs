// SPDX-License-Identifier: MIT
// ─── format-workers dispatch lifecycle pins ──────────────────────────────────
// Mocks node:worker_threads BEFORE importing format.mjs so the Readability
// Worker is a controllable fake. Timers fire deterministically — no real thread,
// no 10s waits. Pins the _failPending contract: one ref per dispatch, one
// unref when nothing is in flight (boolean ref/unref), terminal handlers fail only the owner's pending
// entries, and a crashed worker is replaced.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockExternal } from './helpers/module-mock.mjs';

if (hasMockModule) {
  let threadCounter = 0;

  await mockExternal('node:worker_threads', {
    Worker: class FakeWorker {
      constructor() {
        this.threadId = ++threadCounter;
        this._handlers = {};
        this.on = mock.fn((event, handler) => {
          this._handlers[event] = handler;
        });
        this.ref = mock.fn();
        this.unref = mock.fn();
        this.postMessage = mock.fn(() => undefined);
        this.terminate = mock.fn(() => Promise.resolve());
      }
      _emit(event, arg) {
        const h = this._handlers[event];
        if (h) h(arg);
      }
    },
  });

  const { _getWorker, _dispatchWorker } = await import('../lib/format.mjs');

  const HTML =
    '<!doctype html><html><body><article><p>Lifecycle fixture content.</p></article></body></html>';

  const guarded = (p) =>
    Promise.race([
      p,
      new Promise((_, rej) =>
        setTimeout(() => rej(new Error('pending entry never settled')), 5_000),
      ),
    ]);

  describe('format-workers dispatch lifecycle (fake worker thread)', () => {
    it('rejects every pending entry when the worker times out, not just one id', async () => {
      const p1 = _dispatchWorker(HTML, 'https://example.invalid/a', 50);
      const p2 = _dispatchWorker(HTML, 'https://example.invalid/b', 50);
      await assert.rejects(guarded(p1), /Readability worker timeout/);
      await assert.rejects(guarded(p2), /Readability worker timeout/);
    });

    it('takes one ref per dispatch and one unref when the last in-flight settles', async () => {
      const worker = _getWorker();
      worker.ref.mock.resetCalls();
      worker.unref.mock.resetCalls();
      const p1 = _dispatchWorker(HTML, 'https://example.invalid/c', 50);
      const p2 = _dispatchWorker(HTML, 'https://example.invalid/d', 50);
      assert.equal(worker.ref.mock.callCount(), 2, 'one ref per dispatch');
      assert.equal(
        worker.unref.mock.callCount(),
        0,
        'no unref while another request is still in flight',
      );
      await assert.rejects(guarded(p1), /Readability worker timeout/);
      await assert.rejects(guarded(p2), /Readability worker timeout/);
      assert.equal(
        worker.unref.mock.callCount(),
        1,
        'one unref after _pending is cleared (boolean ref/unref, not a counter)',
      );
    });

    it('an erroring worker rejects its pending entry and is replaced', async () => {
      const worker1 = _getWorker();
      const p = _dispatchWorker(HTML, 'https://example.invalid/e', 60_000);
      worker1._emit('error', new Error('worker boom'));
      await assert.rejects(p, /worker boom/);
      const worker2 = _getWorker();
      assert.notStrictEqual(worker2, worker1, 'crash recovery must create a new worker');
    });
  });
}
