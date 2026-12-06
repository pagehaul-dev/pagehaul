// SPDX-License-Identifier: MIT
/**
 * first-push-gate.mjs — one-time first-push guardrail gate.
 *
 * Usage: node scripts/first-push-gate.mjs [--check] [--no-tty]
 *
 * --check   marker-only exit: 0 when .git/guardrail-seen exists, 1 otherwise.
 * --no-tty  skip the /dev/tty prompt; warn + proceed (CI / non-interactive).
 *
 * On the first push (marker absent) the gate prints what it does NOT catch and
 * asks the operator to type the remote name from /dev/tty — never stdin, which
 * carries the ref list. With no tty, or after 30s, it falls back to warn +
 * proceed, then touches .git/guardrail-seen so later pushes pass silently.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  open as openProm,
  openSync,
  closeSync,
  existsSync,
  writeSync,
} from "node:fs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MARKER = join(REPO_ROOT, ".git", "guardrail-seen");
const TTY_TIMEOUT_MS = 30_000;
const TIMEOUT = {};

const GUARD_LIMITS = [
  "secrets already in tracked history — the pushed-blobs scan cannot reach them",
  "private content committed after this push, before the next one",
  "real-valued local config (.env, secrets/) — never scanned by this gate",
  "anything outside the pushed refs — worktree, stash, untracked files",
  "code logic errors — this gate covers private content, not correctness",
];

function markerSeen() {
  return existsSync(MARKER);
}

function touchMarker() {
  let fd;
  try {
    fd = openSync(MARKER, "wx");
  } catch {
    // marker already exists — that is the pass state; nothing to do
    return;
  }
  closeSync(fd);
}

function printLimits() {
  writeSync(
    process.stderr.fd,
    "first-push gate — this guard does NOT catch:\n",
  );
  for (const limit of GUARD_LIMITS) {
    writeSync(process.stderr.fd, `  ${limit}\n`);
  }
}

// Read one line from the controlling terminal, racing a 30s timeout.
// Resolves to null on timeout or when there is no tty at all.
async function readRemoteName() {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, TTY_TIMEOUT_MS, TIMEOUT);
    timer.unref();
  });
  let fd;
  try {
    fd = await openProm("/dev/tty", "r");
  } catch {
    // no controlling terminal → warn + proceed path below
    return null;
  }
  try {
    const buf = Buffer.alloc(256);
    const settled = await Promise.race([
      fd.read(buf, 0, buf.length, null),
      timeout,
    ]);
    clearTimeout(timer);
    if (settled === TIMEOUT) return null;
    return buf.subarray(0, settled.bytesRead).toString("utf8").trim();
  } finally {
    try {
      await fd.close();
    } catch {
      // fd already unusable — nothing to do
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes("--check");
  const noTty = args.includes("--no-tty");

  if (checkOnly) {
    process.exit(markerSeen() ? 0 : 1);
  }

  if (markerSeen()) {
    // gate already passed once — silent
    process.exit(0);
  }

  printLimits();

  if (noTty) {
    writeSync(
      process.stderr.fd,
      "  no tty: warn + proceed (CI / non-interactive)\n",
    );
  } else {
    process.stderr.write("  Type the remote name to confirm (30s timeout): ");
    const remote = await readRemoteName();
    if (remote === null) {
      writeSync(
        process.stderr.fd,
        "  tty timed out: warn + proceed (non-interactive/CI)\n",
      );
    } else {
      writeSync(process.stderr.fd, `  confirmed remote: ${remote}\n`);
    }
  }

  touchMarker();
  process.exit(0);
}

main().catch((err) => {
  writeSync(process.stderr.fd, `first-push-gate: ${err.message}\n`);
  process.exit(1);
});
