// SPDX-License-Identifier: MIT
// ─── PERSISTENT BROWSER SESSIONS ─────────────────────────────────────────────
// Named session directories under ~/.pagehaul/sessions/.
// Persists cookies, localStorage, cache across scrapes.
// SECURITY: session dirs use 0o700 — owner-only access.
// Cleanup: TTL + LRU eviction via sweepSessions (CLI one-shot or server periodic).
// Single-process registry: _activeSessions tracks sessions held by this process
// (e.g. Chromium launchPersistentContext). Cross-process tracking is v1 out of scope.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  PagehaulError,
  SESSION_INVALID_NAME,
  SESSION_SWEEP_DISABLED,
  SESSION_SWEEP_ROOT,
  SESSION_IN_USE,
} from './errors.mjs';
import { redactUrlsInText } from './ssrf.mjs';

// ─── CONSTANTS ───────────────────────────────────────────────────────────────

export const SESSIONS_DIR = path.join(os.homedir(), '.pagehaul', 'sessions');
export const SESSION_NAME_RE = /^[a-zA-Z0-9_-]+$/;

// why: lazy env reads — NOT module-level — so tests can override per-invocation.
// ESM caches module-level values; reading process.env on each call avoids stale cache.
/**
 * Session TTL in milliseconds. PAGEHAUL_SESSION_TTL_HOURS * 3600_000.
 * Default: 24h. Set to 0 to disable age-based sweep (LRU only).
 * Undefined, empty, NaN, or negative → default 24h (a negative TTL is
 * meaningless, not "disabled" — only 0 disables age-based sweep).
 * @returns {number}
 */
export function _getTtlMs() {
  const raw = process.env.PAGEHAUL_SESSION_TTL_HOURS;
  const trimmed = raw == null ? '' : String(raw).trim();
  if (trimmed === '') return 24 * 3_600_000;
  const hours = Number(trimmed);
  const ms = hours * 3_600_000;
  if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(ms)) return 24 * 3_600_000;
  return ms || 0; // normalize -0 to 0 (disabled), same as '0'
}

/**
 * Max sessions before LRU eviction kicks in. PAGEHAUL_SESSION_MAX.
 * Default: 10, minimum 1.
 * Undefined, empty, NaN, or negative → default 10.
 * @returns {number}
 */
export function _getMaxSessions() {
  const raw = process.env.PAGEHAUL_SESSION_MAX;
  const trimmed = raw == null ? '' : String(raw).trim();
  if (trimmed === '') return 10;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return 10;
  return Math.max(1, Math.floor(n));
}

/**
 * Whether sweep is disabled (CLI only). PAGEHAUL_SESSION_SWEEP_DISABLE=1.
 * @returns {boolean}
 */
export function _getSweepDisabled() {
  return process.env.PAGEHAUL_SESSION_SWEEP_DISABLE === '1';
}

/**
 * Whether root user is allowed to run sweep. Reads env lazily per call so tests
 * can override it without re-importing the module (module-level values are ESM-cached).
 * Strict equality only — never truthy coercion, matching _getSweepDisabled().
 * @returns {boolean}
 */
export function _getSweepAllowRoot() {
  return process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT === '1';
}

/**
 * Whether server sweep is enabled (opt-in). PAGEHAUL_SESSION_SWEEP_ENABLE=1.
 * Default OFF to prevent accidental deletion of CLI-held sessions.
 * @returns {boolean}
 */
// why: module-level constants — NOT env-dependent, safe to cache at load time
/** Sweep interval in ms (10 minutes) — used by server periodic sweep. */
export const SESSION_SWEEP_INTERVAL_MS = 10 * 60_000;

/** Whether running as root — set once at module load. */
export const _isRoot = typeof process.getuid === 'function' ? process.getuid() === 0 : false;

/** Whether root user is allowed to run sweep. Set once at module load. */
export const SESSION_SWEEP_ALLOW_ROOT = process.env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT === '1';

// ─── VALIDATION ──────────────────────────────────────────────────────────────

/**
 * Validate session name or throw.
 * @param {string} name
 */
export function _validateSessionName(name) {
  if (!name || !SESSION_NAME_RE.test(name)) {
    throw new PagehaulError(
      SESSION_INVALID_NAME,
      `Invalid session name: "${name}" — use alphanumeric, hyphens, underscores only`,
    );
  }
}

// ─── IN-USE REGISTRY ─────────────────────────────────────────────────────────
// _activeSessions tracks sessions currently held by this process (e.g. Chromium
// persistent context). Prevents sweep/clear from deleting active sessions.
// Underscore prefix = convention marker, NOT ESM access control.

/** @type {Set<string>} Active session names (test-accessible via export) */
export const _activeSessions = new Set();

/** @type {Map<string, number>} Active-session refcount (test-accessible via export) */
export const _activeSessionCounts = new Map();

/**
 * Register session as active (held by Chromium or other consumer).
 * Refcounted: a session held by multiple consumers stays active until every
 * consumer has called markSessionInactive.
 * @param {string} name - Session name
 */
export function markSessionActive(name) {
  const n = (_activeSessionCounts.get(name) ?? 0) + 1;
  _activeSessionCounts.set(name, n);
  _activeSessions.add(name);
}

/**
 * Unregister session as active. Idempotent — safe to call even if not active.
 * Decrements the refcount; the session drops out of `_activeSessions` only when
 * the refcount reaches zero.
 * @param {string} name - Session name
 */
export function markSessionInactive(name) {
  const n = (_activeSessionCounts.get(name) ?? 0) - 1;
  if (n <= 0) {
    _activeSessionCounts.delete(name);
    _activeSessions.delete(name);
  } else {
    _activeSessionCounts.set(name, n);
  }
}

/**
 * Check if session is currently active (held by a consumer in this process).
 * @param {string} name - Session name
 * @returns {boolean}
 */
export function isSessionActive(name) {
  return _activeSessions.has(name);
}

// ─── DIRECTORY HELPERS ───────────────────────────────────────────────────────

/**
 * Ensure parent directories (SESSIONS_DIR) exist with 0o700 permissions.
 * Tolerates EPERM on Docker tmpfs (warns, never throws).
 */
export function _ensureParentDirs() {
  try {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true, mode: 0o700 });
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      // why: Docker tmpfs may run with 1777 mode — warn but don't crash.
      // The session dir itself will get 0o700 from getSessionDir.
      console.warn(`[session] cannot ensure parent dir perms: ${redactUrlsInText(err.message)}`);
    } else {
      throw err;
    }
  }
  _tightenDirPerms(SESSIONS_DIR);
}

/**
 * Tighten a PageHaul-owned directory to 0o700 when group/world accessible.
 * mkdirSync(mode) does not tighten pre-existing dirs, so this closes the gap
 * for session dirs created under older umasks or by a previous version.
 * Opens the dir with O_DIRECTORY|O_NOFOLLOW and fstats/fchmods the fd, so a
 * symlink-swap between stat and chmod cannot tighten the wrong inode.
 * Never touches symlinks, non-directories, sticky/shared dirs (e.g. /tmp) or
 * dirs owned by another user (silent skip — avoids EPERM spam on Docker tmpfs
 * where UID 10001 owns root:root 1777 mounts). Clears only group/other bits,
 * preserving owner bits and setuid/setgid/sticky. Warns on unexpected chmod
 * failures (EROFS/EACCES on an owned dir); never crashes.
 * @param {string} dir - PageHaul-owned leaf dir only (SESSIONS_DIR or a session dir)
 * @returns {void}
 */
export function _tightenDirPerms(dir) {
  if (process.platform === 'win32' || !fs.constants.O_DIRECTORY || !fs.constants.O_NOFOLLOW) return;
  // Open the directory itself: O_NOFOLLOW rejects symlinks (ELOOP),
  // O_DIRECTORY rejects non-directories (ENOTDIR). fchmod on the fd then
  // touches only this inode — no lstat→chmod path race.
  const oflags =
    fs.constants.O_RDONLY |
    (Number(fs.constants.O_DIRECTORY) || 0) |
    (Number(fs.constants.O_NOFOLLOW) || 0);
  let fd;
  try {
    fd = fs.openSync(dir, oflags);
  } catch (err) {
    // Silent skips: missing, inaccessible, symlink, not a dir, unsupported.
    if (
      err.code === 'ENOENT' ||
      err.code === 'EACCES' ||
      err.code === 'EPERM' ||
      err.code === 'EROFS' ||
      err.code === 'ELOOP' ||
      err.code === 'ENOTDIR' ||
      err.code === 'EISDIR' ||
      err.code === 'ENOTSUP' ||
      err.code === 'EOPNOTSUPP'
    )
      return;
    throw err;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isDirectory()) return;
    // Not owned by us (and not root): not PageHaul-owned — skip silently to
    // avoid EPERM spam on dirs created by another UID.
    if (process.geteuid() !== 0 && st.uid !== process.geteuid()) return;
    // Sticky/shared dirs are never PageHaul-owned — leave untouched.
    if ((st.mode & 0o1000) !== 0) return;
    if ((st.mode & 0o077) === 0) return; // already owner-only
    // Clear group/other only — preserve owner bits and special bits.
    fs.fchmodSync(fd, (st.mode & 0o7700) | 0o0700);
  } catch (err) {
    if (
      err.code === 'EACCES' ||
      err.code === 'EPERM' ||
      err.code === 'EROFS' ||
      err.code === 'ENOENT' ||
      err.code === 'ENOTSUP' ||
      err.code === 'EOPNOTSUPP'
    ) {
      console.warn(`[session] cannot tighten dir perms: ${redactUrlsInText(err.message)}`);
      return;
    }
    throw err;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore close error */
      }
    }
  }
}

// ponytail: lazy init — _ensureParentDirs() runs inside getSessionDir() on first use,
// not at module load. Import-time IO crashes all entry points on read-only FS / ENOSPC.

/**
 * List non-active sessions with metadata, sorted by mtime (newest first).
 * Symlink-safe: uses withFileTypes + isSymbolicLink checks.
 * @param {string} [dir] - Override SESSIONS_DIR (test isolation)
 * @returns {Array<{name: string, dir: string, mtimeMs: number, active: boolean}>}
 */
export function _listRemainingSessions(dir = SESSIONS_DIR) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }

  const sessions = [];
  for (const d of entries) {
    // why: isDirectory() && !isSymbolicLink() — prevents symlink traversal DoS
    if (!d.isDirectory() || d.isSymbolicLink()) continue;
    if (!SESSION_NAME_RE.test(d.name)) continue;

    let stat;
    try {
      stat = fs.lstatSync(path.join(dir, d.name));
    } catch (err) {
      if (err.code === 'ENOENT') continue; // deleted concurrently
      throw err;
    }

    sessions.push({
      name: d.name,
      dir: path.join(dir, d.name),
      mtimeMs: stat.mtimeMs,
      active: _activeSessions.has(d.name),
    });
  }

  // Sort by mtime descending (newest first)
  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return sessions;
}

/**
 * Calculate directory size in bytes. Symlink-safe, depth-bounded (max 3).
 * @param {string} dir - Directory to measure
 * @param {number} [depth=0] - Current recursion depth
 * @returns {number} Size in bytes
 */
export function _dirSize(dir, depth = 0) {
  if (depth > 3) return 0; // prevent deep recursion
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }

  for (const d of entries) {
    // why: skip symlinks — prevents symlink traversal DoS (read target sizes)
    if (d.isSymbolicLink()) continue;

    const fullPath = path.join(dir, d.name);
    if (d.isDirectory()) {
      total += _dirSize(fullPath, depth + 1);
    } else if (d.isFile()) {
      try {
        const stat = fs.lstatSync(fullPath);
        total += stat.size;
      } catch {
        // file deleted concurrently — skip
      }
    }
  }
  return total;
}

// ─── SWEEP ───────────────────────────────────────────────────────────────────

/**
 * Sweep sessions: TTL expiration then LRU eviction.
 * Fully synchronous — bounded by tmpfs ceiling in Docker (~100ms for 50-100 sessions).
 *
 * @param {Object} [opts]
 * @param {(msg: string) => void} [opts.log] - Logger (default: console.warn)
 * @param {string} [opts.dir] - Override SESSIONS_DIR (test isolation)
 * @param {boolean} [opts.dryRun] - Return candidates without deleting
 * @returns {{ swept: number, kept: number, errors: number, candidates?: string[] }}
 * @throws {Error} On precondition failures (root guard, sweep disabled)
 */
export function sweepSessions(opts = {}) {
  const { log = console.warn, dir = SESSIONS_DIR, dryRun = false } = opts;

  // Precondition checks — throw on failure (consistent error contract)
  if (_getSweepDisabled())
    throw new PagehaulError(SESSION_SWEEP_DISABLED, 'Session sweep is disabled');
  if (_isRoot && !_getSweepAllowRoot())
    throw new PagehaulError(SESSION_SWEEP_ROOT, 'Session sweep not allowed as root');

  // ENOENT-safe readdir
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { swept: 0, kept: 0, errors: 0 };
    throw err;
  }

  // Filter: directories only (no symlinks), valid session names
  const allValid = entries
    .filter((d) => d.isDirectory() && !d.isSymbolicLink())
    .filter((d) => SESSION_NAME_RE.test(d.name))
    .map((d) => ({
      name: d.name,
      dir: path.join(dir, d.name),
      mtimeMs: 0,
      active: _activeSessions.has(d.name),
    }));

  // Stat all sessions (ENOENT-safe) and cache mtimeMs for Phase 2 sort
  const sessions = [];
  for (const s of allValid) {
    let stat;
    try {
      stat = fs.lstatSync(s.dir);
    } catch (err) {
      if (err.code === 'ENOENT') continue; // dir deleted concurrently — skip
      throw err;
    }
    s.mtimeMs = stat.mtimeMs;
    sessions.push(s);
  }

  // Phase 1: TTL expiration — remove sessions older than _getTtlMs()
  // M1: skip active sessions — aligns with markSessionActive contract in CLAUDE.md
  const ttlMs = _getTtlMs();
  const ttlCandidates = [];
  const remaining = [];
  for (const s of sessions) {
    const ageMs = Date.now() - s.mtimeMs;
    if (s.active) {
      remaining.push(s); // active sessions are never swept
    } else if (ttlMs > 0 && ageMs > ttlMs) {
      ttlCandidates.push(s.name);
    } else {
      remaining.push(s);
    }
  }

  // Phase 2: LRU eviction — if total valid sessions > MAX, evict oldest NON-ACTIVE
  // Active sessions count toward MAX (prevent unbounded growth) but are never evicted
  const max = _getMaxSessions();
  const lruCandidates = [];
  if (remaining.length > max) {
    // why: compute against post-TTL count so LRU only evicts when truly over capacity
    const evictable = remaining.filter((s) => !s.active); // only non-active can be evicted
    evictable.sort((a, b) => a.mtimeMs - b.mtimeMs); // oldest first, no syscalls
    const need = remaining.length - max; // how many to evict
    const toEvict = evictable.slice(0, need);
    lruCandidates.push(...toEvict.map((e) => e.name));
  }

  const allCandidates = [...ttlCandidates, ...lruCandidates];

  // Dry-run: return candidates without deleting
  if (dryRun) {
    log(`[session] dry-run: ${allCandidates.length} candidates`);
    return {
      swept: 0,
      kept: sessions.length - allCandidates.length,
      errors: 0,
      candidates: allCandidates,
    };
  }

  // Execute deletion
  let errors = 0;
  for (const name of allCandidates) {
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      log(`[session] swept: ${name}`);
    } catch {
      errors++;
    }
  }

  return {
    swept: allCandidates.length - errors,
    kept: remaining.length - lruCandidates.length,
    errors,
  };
}

// ─── LIST ────────────────────────────────────────────────────────────────────

/**
 * Format age from milliseconds to human-readable string.
 * @param {number} ageMs - Age in milliseconds
 * @returns {string} e.g. "5m", "3h", "2d"
 */
function _formatAge(ageMs) {
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

/**
 * Format bytes to human-readable size.
 * @param {number} bytes
 * @returns {string} e.g. "12KB", "1.5MB"
 */
function _formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * List sessions with metadata.
 * @param {Object} [opts]
 * @param {boolean} [opts.all] - Include active sessions (default: false)
 * @param {string} [opts.dir] - Override SESSIONS_DIR (test isolation)
 * @returns {Array<{name: string, age: string, size: string, sizeBytes: number, active: boolean}>}
 */
export function listSessions(opts = {}) {
  const { all = false, dir = SESSIONS_DIR } = opts;

  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }

  const now = Date.now();
  const result = [];

  for (const d of entries) {
    if (!d.isDirectory() || d.isSymbolicLink()) continue;
    if (!SESSION_NAME_RE.test(d.name)) continue;

    const sessionDir = path.join(dir, d.name);
    let stat;
    try {
      stat = fs.lstatSync(sessionDir);
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }

    const active = _activeSessions.has(d.name);
    if (active && !all) continue; // filter out active unless --all

    const sizeBytes = _dirSize(sessionDir);
    result.push({
      name: d.name,
      age: _formatAge(now - stat.mtimeMs),
      size: _formatSize(sizeBytes),
      sizeBytes,
      active,
    });
  }

  return result;
}

// ─── SESSION DIRECTORY ───────────────────────────────────────────────────────

/**
 * Get session directory path. Creates with 0o700 if missing.
 * Includes creation-time cap: evicts oldest non-active sessions synchronously
 * when count >= MAX before creating a new one. Prevents ENOSPC floods that
 * periodic sweep can't catch (runaway loop fills tmpfs before sweep fires).
 * @param {string} name - Session name (alphanumeric, hyphens, underscores)
 * @returns {string} Absolute path to session directory
 */
export function getSessionDir(name) {
  _ensureParentDirs(); // lazy init — created on first use, not at module load
  _validateSessionName(name);
  const dir = path.join(SESSIONS_DIR, name);

  // Creation-time cap: evict if at or over limit
  const maxSessions = _getMaxSessions();
  try {
    const entries = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true });
    const validSessions = entries.filter(
      (d) =>
        d.isDirectory() &&
        !d.isSymbolicLink() &&
        SESSION_NAME_RE.test(d.name) &&
        d.name !== name && // why: never evict the session being accessed
        !_activeSessions.has(d.name),
    );

    if (validSessions.length >= maxSessions) {
      // why: stat + sort for LRU eviction — pick oldest non-active to remove
      const withMtime = validSessions
        .map((d) => {
          try {
            const st = fs.lstatSync(path.join(SESSIONS_DIR, d.name));
            return { name: d.name, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      // oldest first
      withMtime.sort((a, b) => a.mtimeMs - b.mtimeMs);

      // evict until below cap
      const toEvict = withMtime.slice(0, withMtime.length - maxSessions + 1);
      for (const victim of toEvict) {
        try {
          fs.rmSync(path.join(SESSIONS_DIR, victim.name), {
            recursive: true,
            force: true,
          });
        } catch {
          // per-item failure — skip, don't prevent new session creation
        }
      }
    }
  } catch (err) {
    if (err.code === 'ENOENT') {
      // SESSIONS_DIR doesn't exist yet — mkdirSync below will create it
    } else {
      throw err;
    }
  }

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  _tightenDirPerms(dir);
  return dir;
}

// ─── CLEAR ───────────────────────────────────────────────────────────────────

/**
 * Delete a session directory and all stored state.
 * Throws if session is currently active (held by Chromium or other consumer).
 * @param {string} name - Session name
 * @throws {Error} If session is active or name is invalid
 */
export function clearSession(name) {
  _validateSessionName(name);
  if (_activeSessions.has(name)) {
    throw new PagehaulError(
      SESSION_IN_USE,
      `Cannot clear active session: "${name}" — session is in use`,
    );
  }
  const dir = path.join(SESSIONS_DIR, name);
  // why: rmSync force:true absorbs ENOENT atomically — replaces existsSync→rmSync TOCTOU race
  fs.rmSync(dir, { recursive: true, force: true });
}
