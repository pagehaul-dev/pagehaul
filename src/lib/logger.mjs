// SPDX-License-Identifier: MIT
// ─── STRUCTURED LOGGER ──────────────────────────────────────────────────────
// why: audit gap — all output uses console.error with ad-hoc formatting.
// createLogger returns a callable (msg) => void for backward-compat with
// crawl.mjs log param and browser.mjs triggerShutdown logFn.

export function sanitizeForLog(msg) {
  if (typeof msg !== 'string') return String(msg);
  // eslint-disable-next-line no-control-regex
  return msg.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[\r\n]+/g, ' ');
}

export function createLogger(context = {}) {
  const mod = context.module || 'app';
  const log = (msg, extra = {}) => {
    const safeMsg = sanitizeForLog(msg);
    const extraStr = extra && Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : '';
    console.error(`[${mod}] ${safeMsg}${extraStr}`);
  };
  log.info = log;
  log.warn = (msg, extra = {}) => {
    const safeMsg = sanitizeForLog(msg);
    const extraStr = extra && Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : '';
    console.warn(`[${mod}] WARN: ${safeMsg}${extraStr}`);
  };
  log.error = (msg, extra = {}) => {
    const safeMsg = sanitizeForLog(msg);
    const extraStr = extra && Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : '';
    console.error(`[${mod}] ERROR: ${safeMsg}${extraStr}`);
  };
  return log;
}
