// SPDX-License-Identifier: MIT
// ─── Readability Worker Thread ──────────────────────────────────────────────────
// Readability blocks the event loop for up to 10s on large pages. Worker thread
// enables true timeout enforcement — killing the thread, not just rejecting a promise.
// _preCleanHtml stays in main thread (cheerio ~30MB, fast ~5ms). Worker handles only
// the slow Readability parse + happy-dom DOM construction.
//
// Imports leaf modules only (ssrf.mjs). format-pipeline.mjs imports _dispatchWorkerImpl
// from here as a live binding so _setWorkerDispatchForTest stubs take effect.
//   tier-decision/format(barrel) ← format-workers ← ssrf
//   format-pipeline ← format-workers

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const __dirname = dirname(fileURLToPath(import.meta.url));

import { redactUrlsInText } from './ssrf.mjs';

let _worker = null;
const _pending = new Map(); // id → { resolve, reject, timer }
let _nextId = 0;

// Reject every pending entry owned by `worker` (clearTimeout each), then drop the
// reference. A newer worker that replaced this one keeps its own pending entries.
function _failPending(worker, reason) {
  if (_worker !== worker) return;
  for (const { reject, timer } of _pending.values()) {
    clearTimeout(timer);
    reject(reason);
  }
  _pending.clear();
  // worker.ref()/unref() is a boolean, not a counter: only unref once nothing
  // is in flight, else an in-flight request's worker could be released.
  if (_pending.size === 0) worker.unref();
  _worker = null;
}

function _getWorker() {
  if (_worker && _worker.threadId > 0) return _worker;
  // local `worker` is in scope for the handlers' identity checks below
  const worker = new Worker(join(__dirname, 'readability-worker.mjs'), {
    // why not execArgv: `--max-old-space-size` is REJECTED in a worker's execArgv on
    // Node >= 24 (ERR_WORKER_INVALID_EXEC_ARGV). The throw is SYNCHRONOUS, so it
    // escaped _dispatchWorker's Promise entirely and landed in the bare catch in
    // extractReadable — every page >= 50KB silently took the cheerio fallback, the
    // 10s timeout below became unreachable, and the event loop blocked instead.
    // resourceLimits is the supported equivalent and costs the same 128MB cap.
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  _worker = worker;
  _worker.unref(); // don't keep event loop alive after tests/CLI exit
  _worker.on('message', ({ id, article, error }) => {
    const p = _pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    _pending.delete(id);
    // worker.ref()/unref() is a boolean, not a counter: only unref once no
    // request is still in flight (size === 0), else the worker can be released
    // while another request is still pending.
    if (_pending.size === 0) worker.unref();
    if (error) {
      const err = new Error(error.message);
      if (error.code) err.code = error.code;
      p.reject(err);
    } else p.resolve(article);
  });
  _worker.on('error', (err) => {
    console.error('[pagehaul] Readability worker crashed:', redactUrlsInText(err?.message || err));
    _failPending(worker, err);
  });
  _worker.on('exit', () => {
    _failPending(worker, new Error('Readability worker exited'));
  });
  return _worker;
}

function _dispatchWorker(html, url, timeoutMs = 10_000) {
  const worker = _getWorker();
  const id = _nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const p = _pending.get(id);
      if (!p) return; // settled between tick and handler — nothing to do
      clearTimeout(p.timer);
      // Kill the stuck worker: every pending request on it fails, not just this id.
      worker.terminate().catch(() => {});
      _failPending(worker, new Error('Readability worker timeout'));
    }, timeoutMs);
    _pending.set(id, { resolve, reject, timer });
    worker.ref(); // an in-flight request keeps the worker and process alive
    worker.postMessage({ html, url, id });
  });
}

// Test seam — the fallback is ONLY reachable when the worker throws, so it cannot be
// exercised through the public API. Mirrors the `_fetch = globalThis.fetch` seam in llm-client.mjs.
// Exported as a live binding so format-pipeline.mjs sees _setWorkerDispatchForTest stubs.
let _dispatchWorkerImpl = _dispatchWorker;
// `?? _dispatchWorker` makes `_setWorkerDispatchForTest(undefined)` a restore, so a test's
// `finally` cannot leave the module dispatching through a stale stub.
export function _setWorkerDispatchForTest(fn) {
  _dispatchWorkerImpl = fn ?? _dispatchWorker;
}

export { _getWorker, _dispatchWorker, _dispatchWorkerImpl };
