// SPDX-License-Identifier: MIT
// ─── STRUCTURED LOGGER ──────────────────────────────────────────────────────
// why: audit gap — all output uses console.error with ad-hoc formatting.
// createLogger returns a callable (msg) => void for backward-compat with
// crawl.mjs log param and browser.mjs triggerShutdown logFn.

// VULN-9 FIX: comprehensive control char + ANSI strip matching cli-utils.mjs and format.mjs
const _LOG_SANITIZE_RE =
  // eslint-disable-next-line no-control-regex -- SEC: intentional match for terminal injection prevention
  /[\x00-\x1f\x7f-\x9f\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g;
// ANSI escape sequences: CSI, OSC, DCS, PM, APC, ST, and single-byte ESC @-Z
// Order matters: sequence introducers (CSI, OSC, DCS, PM, APC) MUST come before
// the single-byte pattern, otherwise ESC ], ESC \, ESC ^, ESC _, ESC P are
// incorrectly matched as single-byte controls and their parameters leak through.
// Build regex from char codes to avoid no-control-regex false positive on string literals
const _ESC = String.fromCharCode(0x1b);
const _BEL = String.fromCharCode(0x07);
export const _ANSI_RE = new RegExp(
  `${_ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${_BEL}${_ESC}]*(?:${_BEL}|${_ESC}\\\\)|P.*?(?:${_ESC}\\\\|${_BEL})|\\^.*?(?:${_ESC}\\\\|${_BEL})|_.*?(?:${_ESC}\\\\|${_BEL})|[\x40-\x5a])`,
  'g',
);

import { redactUrlsInText } from './ssrf.mjs';
import packageJson from '../package.json' with { type: 'json' };

export function sanitizeForLog(msg) {
  if (typeof msg !== 'string') return String(msg);
  return redactUrlsInText(msg)
    .replace(_ANSI_RE, '')
    .replace(_LOG_SANITIZE_RE, ' ')
    .replace(/[\r\n]+/g, ' ');
}

function redactAllUrls(obj) {
  if (typeof obj === 'string') return redactUrlsInText(obj);
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redactAllUrls);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = redactAllUrls(v);
  }
  return out;
}

export function createLogger(opts = {}) {
  const mod = opts.module || 'app';
  const format = opts.format || 'text'; // 'text' | 'jsonl'
  const traceId = opts.traceId;
  const spanId = opts.spanId;
  const output = opts.output || 'stdout'; // 'stdout' | 'stderr' | 'file'
  const filePath = opts.filePath;

  const baseLog = (level, m, extra = {}) => {
    const safeMsg = sanitizeForLog(m);
    const safeExtra = redactAllUrls(extra);

    if (format === 'jsonl') {
      const record = {
        timestamp: new Date().toISOString(),
        severityText: level,
        severityNumber: severityToNumber(level),
        traceId,
        spanId,
        body: safeMsg,
        attributes: safeExtra,
        resource: { 'service.name': 'pagehaul', 'service.version': packageJson.version },
      };
      const out = JSON.stringify(record);
      if (output === 'stderr') console.error(out);
      else if (output === 'file' && filePath) {
        console.error(out);
      } else console.error(out);
    } else {
      const extraStr =
        safeExtra && Object.keys(safeExtra).length ? ` ${JSON.stringify(safeExtra)}` : '';
      const prefix = traceId ? `[${mod}] [${traceId.slice(0, 8)}] ` : `[${mod}] `;
      const levelPrefix = level === 'INFO' ? '' : level === 'DEBUG' ? '' : `${level}: `;
      const line = `${prefix}${levelPrefix}${safeMsg}${extraStr}`;
      // Use appropriate console method based on level for backward compat
      if (level === 'WARN') console.warn(line);
      else if (level === 'ERROR') console.error(line);
      else console.error(line);
    }
  };

  const log = (m, extra = {}) => baseLog('INFO', m, extra);
  log.info = log;
  log.warn = (m, e = {}) => baseLog('WARN', m, e);
  log.error = (m, e = {}) => baseLog('ERROR', m, e);
  log.debug = (m, e = {}) => baseLog('DEBUG', m, e);
  return log;
}

function severityToNumber(level) {
  const map = { TRACE: 1, DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17, FATAL: 21 };
  return map[level] || 9;
}
