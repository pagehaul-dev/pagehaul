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
      // SEC-AUDIT: validate config values against allowed ranges (GAP-6)
      if (parsed.tier && !VALID_TIERS.includes(parsed.tier)) {
        console.warn(
          `[config] WARNING: invalid tier '${sanitizeForLog(parsed.tier)}' in config — ignoring`,
        );
        delete parsed.tier; // fall back to default
      }
      if (parsed.proxy) {
        try {
          new URL(parsed.proxy);
        } catch {
          console.warn(
            `[config] WARNING: invalid proxy URL '${sanitizeForLog(parsed.proxy)}' in config — ignoring`,
          );
          delete parsed.proxy;
        }
        // SEC: SSRF validation — reject proxy IP literals resolving to blocked IPs.
        // Skip localhost (user explicitly wants a local proxy).
        if (parsed.proxy) {
          try {
            const hostname = new URL(parsed.proxy).hostname;
            if (!/^(localhost|127\.0\.0\.1|::1)$/i.test(hostname)) {
              // Strip IPv6 brackets: [::1] -> ::1, [2001:db8::1] -> 2001:db8::1.
              const host = hostname.replace(/^\[(.+)\]$/, '$1');
              // IP literals can be validated synchronously — no DNS needed.
              const family = net.isIP(host);
              if (family && isBlocked(host, family)) {
                console.warn(
                  `[config] Proxy URL '${sanitizeForLog(parsed.proxy)}' resolves to blocked IP, ignoring proxy`,
                );
                delete parsed.proxy;
              }
              // Non-IP hostnames are validated asynchronously at fetch time via
              // assertProxyUrlSafe() (scrape.mjs, crawl.mjs, cli-scrape.mjs).
              // dns.lookupSync does not exist on Node 24/25, so we intentionally
              // skip sync DNS here — unresolvable hostnames are caught at fetch time.
            }
          } catch {
            // new URL() already succeeded above; defensive only.
          }
        }
      }
      // SEC: validate concurrency (positive integer, capped at 32)
      if (parsed.concurrency != null) {
        const c = Number(parsed.concurrency);
        parsed.concurrency =
          Number.isFinite(c) && c >= 1 && c <= 32 ? Math.floor(c) : DEFAULTS.concurrency;
      }
      // SEC: validate tierCap (null or valid tier name)
      if (parsed.tierCap != null && !TIER_ORDER.includes(parsed.tierCap)) {
        delete parsed.tierCap;
      }
      // SEC: validate browser (must be enum value or absolute path string if set)
      if (parsed.browser != null) {
        const b = String(parsed.browser);
        if (!BROWSER_ENUM.includes(b) && !b.startsWith('/')) {
          console.warn(
            `[config] WARNING: browser '${sanitizeForLog(b)}' is not a known browser or absolute path — ignoring`,
          );
          parsed.browser = DEFAULTS.browser;
        } else {
          parsed.browser = b;
        }
      }
      // SEC-AUDIT: a config file that parses but is not an OBJECT silently
      // downgrades to defaults below — `[]` and `"string"` spread into DEFAULTS
      // unchallenged, and the operator believes they configured something they
      // did not. Fail closed: a missing file is normal, a broken file is not.
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new PagehaulError(
          CONFIG_INVALID,
          `${candidate} is not a JSON object — got ${describe(parsed)}`,
        );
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
