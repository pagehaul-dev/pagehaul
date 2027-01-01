// SPDX-License-Identifier: MIT
// ─── CONFIG FILE SUPPORT ─────────────────────────────────────────────────────
// Loads scrape.config.json from project dir or ~/.scrape/config.json.
// CLI flags always override config file values.
// Why: every customization previously required editing scrape.mjs source code.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as net from 'node:net';
import { homedir } from 'node:os';
import { TIER_ORDER, VALID_TIERS } from './constants.mjs';
import { isBlocked, redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, CONFIG_INVALID } from './errors.mjs';
import { sanitizeForLog } from './logger.mjs';
import { redactProxy } from './proxy.mjs';

const BROWSER_ENUM = ['auto', 'chromium', 'chrome', 'firefox', 'edge'];

/** Name the shape that failed, so the operator knows what to delete. */
function describe(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'an array';
  return `a ${typeof v}`;
}

// ponytail: export DEFAULTS — required by config subcommand handler in scrape.mjs
export const DEFAULTS = {
  tier: 'auto',
  format: 'markdown',
  timeout: null,
  waitUntil: null,
  proxy: null,
  concurrency: 1,
  tierCap: null,
  noCache: false,
  noRateLimit: false,
  verbose: false,
  quiet: false,
  headers: [],
  browser: 'auto',
};

// A home value that is empty, whitespace-only, a NUL byte, a literal '~', or
// holds a lone UTF-16 surrogate is not a usable directory. Rejecting these
// fail-closed keeps callers from building cwd-relative or bogus config paths.
// Valid non-empty names are returned unchanged — never silently trimmed.
function isValidHome(value) {
  if (typeof value !== 'string') return false;
  if (!value.trim()) return false; // empty / whitespace-only
  if (value.includes('\0')) return false; // NUL byte
  if (value === '~') return false; // literal tilde (not shell-expanded)
  if (!value.isWellFormed()) return false; // lone UTF-16 surrogate (Node 24+)
  return true;
}

/**
 * Resolve the user's home directory for config loading, cross-platform.
 * Order: HOME (POSIX), USERPROFILE (Windows cmd/PowerShell when HOME is unset,
 * gated to process.platform === 'win32' so WSL WSLENV cannot leak into POSIX),
 * then os.homedir() fallback. Returns `undefined` (never `''`) when nothing
 * resolves, so callers never build a cwd-relative path.
 * @param {Object} env - environment to read (defaults to process.env)
 * @param {Function} fallback - homedir() resolver
 * @returns {string|undefined}
 */
export function resolveHomeDir(env = process.env, fallback = homedir) {
  const home =
    (isValidHome(env.HOME) ? env.HOME : undefined) ||
    (process.platform === 'win32' && isValidHome(env.USERPROFILE) ? env.USERPROFILE : undefined) ||
    (() => {
      try {
        const h = fallback();
        return isValidHome(h) ? h : undefined;
      } catch {
        return undefined;
      }
    })();
  return home || undefined;
}

/**
 * Load config from file, merged with defaults.
 * Search order: scrape.config.json in cwd, then ~/.scrape/config.json
 * (only when a home directory resolves — never cwd-relative).
 * Returns a plain object — no validation beyond what JSON.parse provides.
 */
export function loadConfig(startDir = process.cwd()) {
  const home = resolveHomeDir();
  const candidates = [
    path.join(startDir, 'scrape.config.json'),
    ...(home ? [path.join(home, '.scrape', 'config.json')] : []),
  ];

  for (const candidate of candidates) {
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      // ponytail: JSON reviver strips prototype-polluting keys — defense-in-depth.
      // The spread is safe, but Object.assign or future refactors may not be.
      const parsed = JSON.parse(raw, (k, v) =>
        ['__proto__', 'constructor', 'prototype'].includes(k) ? undefined : v,
      );
      // Fail closed: a config file that parses but is not an OBJECT (null,
      // array, string, number, boolean) must never be merged over DEFAULTS —
      // the operator would believe they configured something they did not.
      // This guard runs BEFORE any field access so `null` cannot throw a
      // TypeError on `parsed.tier` (the old message: "Cannot read properties
      // of null"). A missing file (ENOENT) is still normal and returns DEFAULTS.
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new PagehaulError(
          CONFIG_INVALID,
          `${candidate} is not a JSON object — got ${describe(parsed)}`,
        );
      }
      // SEC-AUDIT: validate config values against allowed ranges (GAP-6)
      if (parsed.tier != null) {
        if (typeof parsed.tier !== 'string' || !parsed.tier || !VALID_TIERS.includes(parsed.tier)) {
          console.warn(
            `[config] WARNING: invalid tier '${sanitizeForLog(parsed.tier)}' in config — ignoring`,
          );
          delete parsed.tier; // fall back to default
        }
      }
      // SEC: validate proxy — scheme allowlist + SSRF block, fail closed.
      // Loopback IPv6 brackets are stripped before the exemption test so [::1]
      // is treated like ::1 (config-only exemption; fetch-time SSRF still
      // applies via assertProxyUrlSafe in ssrf.mjs, intentionally untouched).
      if (parsed.proxy != null) {
        if (typeof parsed.proxy !== 'string' || !parsed.proxy.trim()) {
          console.warn(`[config] WARNING: proxy must be a non-empty URL string — ignoring`);
          delete parsed.proxy;
        } else {
          const proxyUrl = parsed.proxy.trim();
          // Scheme allowlist: http:, https:, socks4:, socks5: (proxy.mjs:28).
          // Only applied when a scheme is present — scheme-less values fail
          // new URL() below as 'invalid proxy URL' (the existing warning
          // contract). Without the scheme-presence gate, 'ftp://evil' would
          // parse and slip through as a non-IP hostname.
          if (
            /^[a-z][a-z0-9+.-]*:/i.test(proxyUrl) &&
            !/^(https?|socks[45]):\/\//i.test(proxyUrl)
          ) {
            console.warn(`[config] WARNING: proxy scheme not allowed — ignoring`);
            delete parsed.proxy;
          } else {
            let url;
            try {
              url = new URL(proxyUrl);
            } catch {
              // Never echo a malformed proxy URL — it may hold credentials.
              console.warn(
                `[config] WARNING: invalid proxy URL '${redactProxy(proxyUrl)}' in config — ignoring`,
              );
              delete parsed.proxy;
            }
            if (url) {
              parsed.proxy = proxyUrl;
              const hostname = url.hostname.replace(/^\[(.+)\]$/, '$1');
              if (!/^(localhost|127\.0\.0\.1|::1)$/i.test(hostname)) {
                const family = net.isIP(hostname);
                if (family && isBlocked(hostname, family)) {
                  console.warn(
                    `[config] Proxy URL '${sanitizeForLog(redactProxy(proxyUrl))}' resolves to blocked IP, ignoring proxy`,
                  );
                  delete parsed.proxy;
                }
                // Non-IP hostnames are validated asynchronously at fetch time via
                // assertProxyUrlSafe() (scrape.mjs, crawl.mjs, cli-scrape.mjs).
                // dns.lookupSync does not exist on Node 24/25, so we intentionally
                // skip sync DNS here — unresolvable hostnames are caught at fetch time.
              }
            }
          }
        }
      }
      // SEC: validate concurrency (finite integer in [1, 32]; no coercion).
      if (parsed.concurrency != null) {
        const c = parsed.concurrency;
        if (
          typeof c !== 'number' ||
          !Number.isFinite(c) ||
          !Number.isInteger(c) ||
          c < 1 ||
          c > 32
        ) {
          console.warn(
            `[config] WARNING: invalid concurrency '${sanitizeForLog(c)}' in config — ignoring`,
          );
          parsed.concurrency = DEFAULTS.concurrency;
        }
      }
      // SEC: validate headers — array of strings, each without CR/LF/NUL (header injection)
      if (parsed.headers !== undefined) {
        if (!Array.isArray(parsed.headers)) {
          console.warn(`[config] WARNING: headers must be an array — ignoring`);
          parsed.headers = [...DEFAULTS.headers];
        } else {
          const filtered = [];
          let dropped = 0;
          for (const h of parsed.headers) {
            if (typeof h === 'string' && !/[\r\n\0]/.test(h)) {
              filtered.push(h);
            } else {
              dropped++;
            }
          }
          if (dropped > 0) {
            console.warn(
              `[config] WARNING: dropped ${dropped} header(s) containing CR/LF/NUL — ignoring`,
            );
          }
          parsed.headers = filtered;
        }
      }

      // SEC: validate tierCap (null or valid tier name)
      if (parsed.tierCap != null) {
        if (typeof parsed.tierCap !== 'string' || !TIER_ORDER.includes(parsed.tierCap)) {
          console.warn(
            `[config] WARNING: invalid tierCap '${sanitizeForLog(parsed.tierCap)}' in config — ignoring`,
          );
          parsed.tierCap = DEFAULTS.tierCap;
        }
      }
      // SEC: validate browser (must be enum value, absolute path, or default)
      if (parsed.browser != null) {
        const b = parsed.browser;
        const ok =
          typeof b === 'string' &&
          !b.includes('\0') &&
          (BROWSER_ENUM.includes(b) || path.isAbsolute(b));
        if (!ok) {
          console.warn(
            `[config] WARNING: browser '${sanitizeForLog(b)}' is not a known browser or absolute path — ignoring`,
          );
          parsed.browser = DEFAULTS.browser;
        }
      }
      // SEC: delete prototype-polluting keys before merge (belt and suspenders —
      // the JSON reviver already strips them, but Object.assign or future refactors
      // may not).
      for (const key of ['__proto__', 'constructor', 'prototype']) {
        if (Object.hasOwn(parsed, key)) delete parsed[key];
      }
      return { ...DEFAULTS, ...parsed };
    } catch (err) {
      // ENOENT = file doesn't exist (normal) → fall through to the next
      // candidate. Everything else is a broken file: surface it instead of
      // warning and quietly returning DEFAULTS.
      if (err.code === 'ENOENT') continue;
      if (err instanceof PagehaulError) throw err;
      throw new PagehaulError(
        CONFIG_INVALID,
        `failed to parse ${candidate}: ${redactUrlsInText(err.message)}`,
        { cause: err },
      );
    }
  }

  return { ...DEFAULTS };
}
