// SPDX-License-Identifier: MIT
// ─── STRUCTURED LOGGER ──────────────────────────────────────────────────────
// why: audit gap — all output uses console.error with ad-hoc formatting.
// createLogger returns a callable (msg) => void for backward-compat with
// crawl.mjs log param and browser.mjs triggerShutdown logFn.

// VULN-9 FIX: comprehensive control char + ANSI strip matching cli-utils.mjs and format.mjs
// eslint-disable-next-line no-control-regex
const _LOG_SANITIZE_RE = /[\x00-\x1f\x7f-\x9f]/g;
// ANSI escape sequences: CSI, OSC, DCS, PM, APC, ST, and single-byte ESC @-Z
// Order matters: sequence introducers (CSI, OSC, DCS, PM, APC) MUST come before
// the single-byte pattern, otherwise ESC ], ESC \, ESC ^, ESC _, ESC P are
// incorrectly matched as single-byte controls and their parameters leak through.
// eslint-disable-next-line no-control-regex
export const _ANSI_RE =
  /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|P.*?(?:\x1b\\|\x07)|\^.*?(?:\x1b\\|\x07)|_.*?(?:\x1b\\|\x07)|[\x40-\x5a])/g;

export function sanitizeForLog(msg) {
  if (typeof msg !== 'string') return String(msg);
  return msg
    .replace(_ANSI_RE, '')
    .replace(_LOG_SANITIZE_RE, ' ')
    .replace(/[\r\n]+/g, ' ');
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
