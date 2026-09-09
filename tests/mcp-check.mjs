#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// JSONL validator for MCP regression tests.
// Modes: find:<line>:<text>, errorcode:<line>:<code>, toolerr:<line>, hostile, ssrf:<line>
import { readFileSync } from "node:fs";

const [, , file, mode] = process.argv;
if (!file || !mode) {
  console.error("usage: mcp-check.mjs <file.jsonl> <mode[:args]>");
  process.exit(1);
}

const lines = readFileSync(file, "utf8")
  .split("\n")
  .filter((l) => l.trim());

const parsed = lines.map((l) => {
  try {
    return JSON.parse(l);
  } catch {
    return null;
  }
});

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

if (mode.startsWith("find:")) {
  const [, lineStr, text] = mode.split(":");
  const idx = Number(lineStr) - 1;
  const obj = parsed[idx];
  if (!obj) fail(`line ${lineStr} missing`);
  const s = JSON.stringify(obj);
  if (!s.includes(text)) fail(`line ${lineStr} missing text "${text}"`);
} else if (mode.startsWith("errorcode:")) {
  const [, lineStr, code] = mode.split(":");
  const idx = Number(lineStr) - 1;
  const obj = parsed[idx];
  if (!obj) fail(`line ${lineStr} missing`);
  if (!obj.error) fail(`line ${lineStr} missing error object`);
  if (Number(obj.error.code) !== Number(code))
    fail(`line ${lineStr} error code ${obj.error.code} !== expected ${code}`);
} else if (mode.startsWith("toolerr:")) {
  const idx = Number(mode.split(":")[1]) - 1;
  const obj = parsed[idx];
  if (!obj) fail(`line ${idx + 1} missing`);
  if (!obj.error) fail(`line ${idx + 1} missing error object (toolerr)`);
} else if (mode === "hostile") {
  for (let i = 0; i < parsed.length; i++) {
    const obj = parsed[i];
    if (obj === null) continue; // 'null' input → MCP returns nothing or error line
    if (typeof obj !== "object") fail(`line ${i + 1} not a JSON object`);
  }
} else if (mode.startsWith("ssrf:")) {
  const idx = Number(mode.split(":")[1]) - 1;
  const obj = parsed[idx];
  if (!obj) fail(`line ${idx + 1} missing`);
  const s = JSON.stringify(obj).toLowerCase();
  if (!s.includes("blocked") && !s.includes("ssrf") && !s.includes("error"))
    fail(`line ${idx + 1} not blocked (no ssrf/blocked/error in response)`);
} else {
  fail(`unknown mode: ${mode}`);
}

console.log("ok");
