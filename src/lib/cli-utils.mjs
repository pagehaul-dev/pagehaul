// SPDX-License-Identifier: MIT
// ─── CLI LOGGING UTILITIES ──────────────────────────────────────────────────
// Shared by scrape.mjs and cli-commands.mjs — lightweight, no deps beyond errors.mjs

import { PagehaulError } from './errors.mjs';
import { redactUrlsInText } from './ssrf.mjs';

let _quiet = false;
let _verbose = false;

/**
 * Log a message to stderr (suppressed under --quiet).
 * @param {string} msg
 */
export function log(msg) {
  if (!_quiet) console.error(msg);
}

/**
 * Log a verbose message to stderr (shown only under --verbose, suppressed under --quiet).
 * @param {string} msg
 */
export function logVerbose(msg) {
  if (_verbose && !_quiet) console.error(msg);
}

/**
 * Log an error message to stderr (always shown, even under --quiet).
 * @param {string} msg
 */
export function logError(msg) {
  console.error(msg);
}

/**
 * Check if quiet mode is active (used by command handlers for WAF warnings etc.).
 * @returns {boolean}
 */
export function isQuiet() {
  return _quiet;
}

/**
 * Set verbosity level for log output.
 * @param {Object} [opts] - Verbosity options
 * @param {boolean} [opts.quiet=false] - Suppress all stderr except errors
 * @param {boolean} [opts.verbose=false] - Show detailed tier selection and timing info
 */
export function setVerbosity({ quiet = false, verbose = false } = {}) {
  _quiet = quiet;
  _verbose = verbose;
}

// SEC: strip control characters (ANSI escapes, newlines, null bytes) from error messages
// to prevent terminal injection from adversarial upstream servers
// ESC (0x1b) is in this range, so stripping it neutralizes every ANSI escape sequence
export function sanitizeControlChars(str) {
  // Covers controls (\x00-\x1f, \x7f-\x9f) plus zero-width + bidi override
  // code points (\u200B-\u200D ZWS-ZWNJ-ZWJ-\u200E\u200F LRM-RLM, \u2028\u2029 LS/PS,
  // \u202A-\u202E LRE-RLO, \u2066-\u2069 LRI-RLI-FSI-PDI, \uFEFF BOM)
  // that attackers inject via upstream content for terminal/bidi injection.
  return str.replace(
    // eslint-disable-next-line no-control-regex -- SEC: intentional match for terminal injection prevention
    /[\x00-\x1f\x7f-\x9f\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g,
    ' ',
  );
}

/**
 * Format an error for CLI display with error code when applicable.
 * @param {Error} err
 * @returns {string}
 */
export function formatCliError(err) {
  // SEC: this is the terminal sink for EVERY CLI error (8 call sites: cli-handlers
  // scrape/crawl/batch/fatal, scrape.mjs fatal/unhandled/uncaught/observability).
  // Redact here rather than at each caller —
  // a transport error (Playwright page.goto, undici fetch) embeds the full request URL,
  // query string and userinfo included, and the caller's own redactUrl() never touches
  // the message that gets appended after the em dash.
  const msg = sanitizeControlChars(redactUrlsInText(err.message || 'unknown error'));
  if (err instanceof PagehaulError) {
    let result = `Error [${err.code}]: ${msg}`;
    if (err.suggestion) result += `. Suggestion: ${err.suggestion}`;
    return result;
  }
  return `Error: ${msg}`;
}
