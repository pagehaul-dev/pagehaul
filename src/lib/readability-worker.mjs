// SPDX-License-Identifier: MIT
// why: offload Readability to worker thread — true 10s timeout kills the thread,
// not just rejects a promise. Event loop stays responsive.
// Pre-cleaning (_preCleanHtml) happens in main thread — cheerio stays there to avoid
// loading a second instance in the worker (~30MB RAM saved).
import { parentPort } from 'node:worker_threads';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Readability } = require('@mozilla/readability');
const { Window } = require('happy-dom');
// ponytail: reuse Window across messages — saves 10-30ms per page
const _sharedWindow = new Window();

parentPort.on('message', ({ html, id }) => {
  try {
    // Use DOMParser.parseFromString — matches format.mjs:90 exactly
    const w = _sharedWindow;
    const doc = new w.DOMParser().parseFromString(html, 'text/html');
    const article = new Readability(doc).parse();
    parentPort.postMessage({ id, article: article || null });
  } catch (err) {
    parentPort.postMessage({ id, article: null, error: { message: err.message, code: err.code } });
  }
});
