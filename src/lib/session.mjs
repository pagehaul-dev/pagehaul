// SPDX-License-Identifier: MIT
// ─── PERSISTENT BROWSER SESSIONS ─────────────────────────────────────────────
// Named session directories under ~/.pagehaul/sessions/.
// Persists cookies, localStorage, cache across scrapes.
// SECURITY: session dirs use 0o700 — owner-only access.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

const SESSIONS_DIR = path.join(os.homedir(), '.pagehaul', 'sessions');

/**
 * Get session directory path. Creates with 0o700 if missing.
 * @param {string} name - Session name (alphanumeric, hyphens, underscores)
 * @returns {string} Absolute path to session directory
 */
export function getSessionDir(name) {
  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error(
      `Invalid session name: "${name}" — use alphanumeric, hyphens, underscores only`,
    );
  }
  const dir = path.join(SESSIONS_DIR, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * Delete a session directory and all stored state.
 * @param {string} name - Session name
 */
export function clearSession(name) {
  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error(
      `Invalid session name: "${name}" — use alphanumeric, hyphens, underscores only`,
    );
  }
  const dir = path.join(SESSIONS_DIR, name);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
