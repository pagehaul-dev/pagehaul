#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// JSONL validator for MCP regression tests.
// Modes: tools:<line>, find:<line>:<text>, errorcode:<line>:<code>, toolerr:<line>,
//        hostile, ssrf:<line>, ok:<line>:<substr>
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

if (mode.startsWith("tools:")) {
  // why: phase3's tools/list test needs the exact 6-tool roster asserted from
  // the installed bin — an inline node -e validator (the v2 approach) died with
  // the /tmp helper and produced 8 spurious fail-product rows.
  const idx = Number(mode.split(":")[1]) - 1;
  const obj = parsed[idx];
  if (!obj) fail(`line ${idx + 1} missing`);
  const tools = obj?.result?.tools || [];
  const names = tools
    .map((t) => t.name)
    .sort()
    .join(",");
  console.log(`tools=${names}`);
  if (tools.length !== 6)
    fail(`line ${idx + 1}: ${tools.length} tools, expected 6`);
} else if (mode.startsWith("find:")) {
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
} else if (mode.startsWith("ok:")) {
  // why: tool-call happy paths (scrape/map/extract) previously used the dead
  // /tmp helper; ok:<line>:<substr> asserts result content on that line.
  const [, lineStr, ...rest] = mode.split(":");
  const substr = rest.join(":");
  const idx = Number(lineStr) - 1;
  const obj = parsed[idx];
  if (!obj) fail(`line ${lineStr} missing`);
  const s = JSON.stringify(obj);
  if (!s.includes(substr))
    fail(`line ${lineStr} missing text "${substr}" (ok mode)`);
} else {
  fail(`unknown mode: ${mode}`);
}

console.log("ok");
