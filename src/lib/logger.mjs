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
  // why: non-strings (Error, number, object) previously returned String(msg)
  // untouched, skipping URL redaction + ANSI/control stripping — an Error's
  // message or a stringified object could carry a credential-bearing URL or
  // escape sequences into logs. Coerce then run the identical pipeline; the
  // string path is unchanged, so string output is byte-identical.
  const str = typeof msg === 'string' ? msg : String(msg);
  return redactUrlsInText(str)
    .replace(_ANSI_RE, '')
    .replace(_LOG_SANITIZE_RE, ' ')
    .replace(/[\r\n]+/g, ' ');
}

function redactAllUrls(obj, seen = new WeakSet()) {
  if (typeof obj === 'string') return redactUrlsInText(obj);
  if (obj === null || typeof obj !== 'object') return obj;
  // why: Error message/stack/cause are own but NON-enumerable, so the generic
  // object branch would serialize an Error as {} — losing the redacted error
  // from log extras. Serialize it explicitly: redacted name/message/stack,
  // recursive cause, plus own enumerable custom fields.
  if (obj instanceof Error) {
    if (seen.has(obj)) return '[Circular]';
    seen.add(obj);
    const out = {
      name: redactUrlsInText(obj.name),
      message: redactUrlsInText(obj.message),
      stack: redactUrlsInText(obj.stack || ''),
    };
    if (obj.cause !== undefined) out.cause = redactAllUrls(obj.cause, seen);
    // why: own enumerable custom fields survive; skip the ones set above.
    for (const k of Object.keys(obj)) {
      if (k === 'name' || k === 'message' || k === 'stack' || k === 'cause') continue;
      out[k] = redactAllUrls(obj[k], seen);
    }
    seen.delete(obj);
    return out;
  }
  if (seen.has(obj)) return '[Circular]';
  seen.add(obj);
  let out;
  if (Array.isArray(obj)) {
    out = obj.map((v) => redactAllUrls(v, seen));
  } else {
    out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = redactAllUrls(v, seen);
    }
  }
  // why: delete on exit so shared DAG refs (same object, not a cycle) still
  // serialize normally instead of being misreported as circular.
  seen.delete(obj);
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
