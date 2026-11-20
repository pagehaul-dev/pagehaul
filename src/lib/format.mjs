// SPDX-License-Identifier: MIT
// ─── Format Barrel ──────────────────────────────────────────────────────────────
// Public API re-exported from format-pipeline.mjs (extraction pipeline +
// formatters, ~400 lines) and format-workers.mjs (Readability worker thread).
//
// Original format.mjs was 849 lines with two responsibilities (content pipeline
// + worker dispatch). Split under the 800-line soft ceiling with zero API change:
//
//   format.mjs (barrel, this file) ← format-pipeline ← format-workers ← ssrf
//   format.mjs (barrel) ← format-workers ← ssrf
//   Neither leaf imports this barrel — acyclic graph.
//
// format-pipeline.mjs imports _dispatchWorkerImpl from format-workers.mjs as a
// live binding, so _setWorkerDispatchForTest stubs (tests) take effect through it.

export {
  extractReadable,
  htmlToMarkdown,
  cleanHtml,
  extractMetadata,
  extractTables,
  formatOutput,
} from './format-pipeline.mjs';

export {
  _getWorker,
  _dispatchWorker,
  _dispatchWorkerImpl,
  _setWorkerDispatchForTest,
} from './format-workers.mjs';
