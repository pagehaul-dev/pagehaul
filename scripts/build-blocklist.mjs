#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Fetches curated ad/tracker hosts lists and writes src/lib/ad-blocklist.json
//
// Sources and their terms are recorded verbatim in SOURCES below. The terms are
// what each upstream states about itself; this file asserts no licence grant of
// its own, and the two are NOT interchangeable — see the note on SOURCES.
// Usage: node scripts/build-blocklist.mjs

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Sources ────────────────────────────────────────────────────────────────
// `license` records what each upstream states about its own terms. It is NOT a
// grant this project can rely on: one source states none at all, the other is
// non-commercial. That is why src/lib/ad-blocklist.json is not vendored into the
// package (T26, 5a6b346) — pagehaul matches a user-supplied hosts file instead.
// Do not "correct" these labels to a permissive SPDX id; that is the defect this
// file was fixed for (Task 36).
const SOURCES = [
  {
    name: "Peter Lowe's List",
    url: "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts",
    license: "NONE STATED — no licence grant on any upstream page",
  },
  {
    name: "Dan Pollock's hosts",
    url: "https://someonewhocares.org/hosts/hosts",
    license:
      "NON-COMMERCIAL ONLY, attribution required (CC-BY 3.0, restricted)",
  },
];

// SEC: validation regex — only lowercase alphanumeric + hyphens + dots
// Prevents code injection from malformed hosts file entries
const VALID_DOMAIN_RE =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
// SEC: max lengths per RFC 1035 — prevents adversarial upstream injecting huge entries
const MAX_DOMAIN_LEN = 253;
const MAX_LABEL_LEN = 63;

// Reserved domains that should never be blocked
const RESERVED = new Set([
  "localhost",
  "broadcasthost",
  "ip6-localhost",
  "ip6-loopback",
  "local",
  "invalid",
  "gateway.vpn",
  "gateway",
]);

/**
 * Parse a hosts file: strip comments, loopback IPs, reserved words, validate domains.
 * @param {string} raw - Raw hosts file content
 * @returns {string[]} Validated domain names
 */
function parseHosts(raw) {
  const domains = [];
  const lines = raw.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    // skip comments and empty lines
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("!"))
      continue;

    // strip loopback IPs and whitespace
    const cleaned = trimmed
      .replace(/^127\.0\.0\.1\s+/, "")
      .replace(/^0\.0\.0\.0\s+/, "")
      .replace(/^255\.255\.255\.255\s+/, "")
      .replace(/\s+#.*$/, "") // inline comments
      .trim();

    if (!cleaned) continue;

    // handle multiple domains per line (space-separated after IP)
    const parts = cleaned.split(/\s+/);
    for (const part of parts) {
      const domain = part.toLowerCase();
      if (!domain || RESERVED.has(domain)) continue;
      if (!VALID_DOMAIN_RE.test(domain)) continue;
      // SEC: enforce RFC 1035 length limits — reject adversarial entries
      if (domain.length > MAX_DOMAIN_LEN) continue;
      if (domain.split(".").some((l) => l.length > MAX_LABEL_LEN)) continue;
      // SEC: require ≥2 labels to filter prose words ('a', 'the', 'ad') that cause false positives
      if (!domain.includes(".")) continue;
      domains.push(domain);
    }
  }
  return domains;
}

/**
 * Fetch a URL with timeout and error handling.
 * @param {string} url
 * @param {number} [timeoutMs=15000]
 * @returns {Promise<string>}
 */
async function fetchUrl(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "pagehaul-blocklist-builder/1.0" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
  const allDomains = new Set();

  for (const source of SOURCES) {
    try {
      const raw = await fetchUrl(source.url);
      const parsed = parseHosts(raw);
      for (const d of parsed) allDomains.add(d);
      console.error(
        `[blocklist] ${source.name}: ${parsed.length} domains (license: ${source.license})`,
      );
    } catch (err) {
      console.error(
        `[blocklist] WARN: ${source.name} fetch failed: ${err.message} — skipping`,
      );
    }
  }

  if (allDomains.size === 0) {
    console.error("[blocklist] ERROR: no domains fetched — aborting");
    process.exit(1);
  }

  // generate sorted array for deterministic output
  const sorted = [...allDomains].sort();

  // Emit JSON ONLY. The ad-blocklist module is HAND-MAINTAINED (T26, 5a6b346):
  // it matches a user-supplied hosts file and ships no vendored dataset.
  //
  // This block used to regenerate that module from a template. Re-running the
  // script therefore silently reverted three later commits at once — it
  // resurrected the dead inline-Set domain export (55607cb), re-inlined the
  // 3-5s sync Set parse at import (9942ce3), and emitted a matcher with no
  // PAGEHAUL_BLOCKLIST_FILE support, i.e. the whole of T26. DO NOT re-add it.
  // The shas above are the authoritative record of what was removed.
  //
  // Known gap, tracked not fixed: nothing imports ad-blocklist.json today — the
  // loader reads PAGEHAUL_BLOCKLIST_FILE. The write is kept because the plan
  // specifies it as this script's remaining product (Task 36); see FU-36-1.
  const jsonPath = join(__dirname, "..", "src", "lib", "ad-blocklist.json");
  writeFileSync(jsonPath, JSON.stringify(sorted), "utf8");
  console.error(
    `[blocklist] wrote ${sorted.length} domains to src/lib/ad-blocklist.json`,
  );
}

main();
