// SPDX-License-Identifier: MIT
// ─── STRUCTURED LOGGER ──────────────────────────────────────────────────────
// why: audit gap — all output uses console.error with ad-hoc formatting.
// createLogger returns a callable (msg) => void for backward-compat with
// crawl.mjs log param and browser.mjs triggerShutdown logFn.

const _useJson = () => process.env.JSON_LOG === 'true';
const _ts = () => new Date().toISOString();

export function createLogger(context = {}) {
  const mod = context.module || 'app';
  const log = (msg, extra = {}) => {
    if (_useJson())
      console.log(JSON.stringify({ level: 'info', ts: _ts(), msg, ...context, ...extra }));
    else console.log(`[${mod}] ${msg}`);
  };
  log.info = log;
  log.warn = (msg, extra = {}) => {
    if (_useJson())
      console.warn(JSON.stringify({ level: 'warn', ts: _ts(), msg, ...context, ...extra }));
    else console.warn(`[${mod}] WARN: ${msg}`);
  };
  log.error = (msg, extra = {}) => {
    if (_useJson())
      console.error(JSON.stringify({ level: 'error', ts: _ts(), msg, ...context, ...extra }));
    else console.error(`[${mod}] ERROR: ${msg}`);
  };
  return log;
}
