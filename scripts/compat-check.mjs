#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Runs the compat test suite via test-runner.mjs.
// Exit 0 = all pass, Exit 1 = failures.
// Usage: node scripts/compat-check.mjs

import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");

try {
  const output = execFileSync(
    "node",
    ["scripts/test-runner.mjs", "tests/compat/*.test.mjs"],
    { cwd: SRC, encoding: "utf8", timeout: 120_000 },
  );
  console.log(output);
  process.exit(0);
} catch (err) {
  console.error(err.stdout || err.message);
  process.exit(1);
}
