// SPDX-License-Identifier: MIT
// ─── STRUCTURED LOGGER ────────────────────────────────────────────────────────
// Minimal logger factory: human-readable by default, JSON when JSON_LOG=true.
// The returned log function is callable as log(msg) for backward compat with
// crawl.mjs and browser.mjs logFn parameters.

const _useJson = () => process.env.JSON_LOG === 'true';
const _ts = () => new Date().toISOString();

/**
 * Create a scoped logger.
 * @param {Object} [context] - Extra fields merged into every log line (JSON mode)
 * @param {string} [context.module] - Module name for human-readable prefix
 * @returns {Function & {info: Function, warn: Function, error: Function}}
 */
export function createLogger(context = {}) {
  const mod = context.module || 'app';
  const log = (msg, extra = {}) => {
    if (_useJson()) console.log(JSON.stringify({ level: 'info', ts: _ts(), msg, ...context, ...extra }));
    else console.log(`[${mod}] ${msg}`);
  };
  log.info = log;
  log.warn = (msg, extra = {}) => {
    if (_useJson()) console.warn(JSON.stringify({ level: 'warn', ts: _ts(), msg, ...context, ...extra }));
    else console.warn(`[${mod}] WARN: ${msg}`);
  };
  log.error = (msg, extra = {}) => {
    if (_useJson()) console.error(JSON.stringify({ level: 'error', ts: _ts(), msg, ...context, ...extra }));
    else console.error(`[${mod}] ERROR: ${msg}`);
  };
  return log;
}
