// SPDX-License-Identifier: MIT
// Generate docs/ERROR-CODES.md from source — the single source of truth.
//
// why this exists: the doc hand-rolled a 51-row table while errors.mjs carried 79
// codes (17 dead, 2 wired-but-unlisted). A reviewer who spots the 51-vs-79 gap
// discounts every other measured claim in the repo. The table is code-derived
// (ERROR_CODES keys, DEFAULT_SUGGESTIONS, failure-classifier retryability) and must
// never be hand-edited — regenerate instead.
//
// Modes: (default) write, --check (drift detection, exit 1), --diff (show changes)
// Pin: tests/error-codes-doc-drift.test.mjs runs --check in-process.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ERROR_CODES,
  DEFAULT_SUGGESTIONS,
  PagehaulError,
} from "../src/lib/errors.mjs";
import { classifyError } from "../src/lib/failure-classifier.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DOC_PATH = resolve(ROOT, "docs/ERROR-CODES.md");

// Tail prose (Common Flags, Output Formats, Retry Strategy) is human documentation,
// not code-derived — but it lives in the generator so the whole doc is one source
// of truth, matching sync-shipped-docs.mjs. Edit here, not in the doc.
const TAIL = `## Common Flags

### \`--no-check-robots\`

Disables the default-on robots.txt and ai.txt compliance check. When this flag is set, pagehaul will not fetch or respect robots.txt/ai.txt rules for the request.

**Applies to:** CLI, HTTP API, MCP tools

**Error codes that reference this flag:**
- \`ROBOTS_BLOCKED\` — robots.txt/ai.txt disallowed the request
- \`ROBOTS_BODY_TOO_LARGE\` — robots.txt exceeds size limit

**Usage examples:**
- CLI: \`pagehaul scrape https://example.com --no-check-robots\`
- HTTP: \`GET /scrape?url=https://example.com&no-check-robots=true\`
- MCP: \`{ "tool": "scrape", "arguments": { "url": "https://example.com", "no-check-robots": true } }\`

---

## Output Formats

### MCP (JSON-RPC)

\`\`\`json
{
  "content": [{ "text": "SSRF_BLOCKED: URL blocked by SSRF protection. Suggestion: Check the URL or use a proxy" }],
  "isError": true
}
\`\`\`

### HTTP

\`\`\`json
{
  "ok": false,
  "error": {
    "code": "SSRF_BLOCKED",
    "message": "URL blocked by SSRF protection"
  }
}
\`\`\`

### CLI (stderr)

\`\`\`
[SSRF_BLOCKED] URL blocked by SSRF protection. Suggestion: Check the URL or use a proxy
\`\`\`

## Retry Strategy for AI Agents

1. **Check \`code\` first** — not all errors are retriable
2. **Transient codes** (\`DNS_LOOKUP_FAILED\`, \`TIMEOUT_ERROR\`, \`BROWSER_TIMEOUT\`, \`BROWSER_CRASH\`) → safe to retry with the same or a different tier
3. **Input-error codes** (\`INVALID_URL\`, \`INVALID_TIER\`, \`FORMAT_INVALID\`, \`SSRF_BLOCKED\`) → fix the input before retrying
4. **\`BROWSER_TIMEOUT\`/\`BROWSER_CRASH\`** → retry with HTTP tier (ultralight/light)
5. **\`WAF_BLOCKED\`** → try a higher tier or different proxy
6. **\`TIER_EXCEEDED\`** → all tiers failed, page may be inaccessible

## Exit Codes

| Code | Meaning |
|------|---------|
| \`0\`  | Success |
| \`1\`  | General error |
| \`2\`  | Client error (HTTP 4xx, missing URL, unknown subcommand) |
| \`3\`  | Server error (HTTP 5xx) |
`;

function _retriable(code) {
  // classifyError reads _CODE_MAP; unmapped codes fall through to retryable:false.
  return classifyError(new PagehaulError(code, "probe")).retryable
    ? "Yes"
    : "No";
}

function _suggestion(code) {
  return DEFAULT_SUGGESTIONS[code] ?? "—";
}

export function generate() {
  const codes = Object.keys(ERROR_CODES).sort();
  const rows = codes
    .map((c) => `| \`${c}\` | ${_retriable(c)} | ${_suggestion(c)} |`)
    .join("\n");

  return `# pagehaul Error Codes

> Machine-readable error codes for AI agent retry logic. Every \`PagehaulError\` carries a \`code\` field.

## Error Code Reference

\`Retriable\` is derived from \`src/lib/failure-classifier.mjs\` (the per-code retryability map); codes absent from that map default to \`No\`. \`Suggestion\` is quoted verbatim from \`DEFAULT_SUGGESTIONS\` in \`src/lib/errors.mjs\`; \`—\` means no default suggestion exists (the throw site may still set one, or \`fullMessage\` omits the \`Suggestion:\` clause).

| Code | Retriable | Suggestion |
|------|-----------|------------|
${rows}

${TAIL}`;
}

// --- CLI ---

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] ?? "";
  const generated = generate();
  let current = null;
  try {
    current = readFileSync(DOC_PATH, "utf8");
  } catch {
    // doc missing — treat as empty so --check reports drift
  }

  if (mode === "--check") {
    if (current === generated) {
      console.log("ERROR-CODES.md is up to date.");
      process.exit(0);
    }
    console.error(
      "ERROR-CODES.md has drifted from source. Run: node scripts/gen-error-codes.mjs",
    );
    process.exit(1);
  }

  if (mode === "--diff") {
    if (current === generated) {
      console.log("No changes.");
    } else {
      // Minimal line diff — enough to see what moved without a dep.
      const a = (current ?? "").split("\n");
      const b = generated.split("\n");
      const max = Math.max(a.length, b.length);
      for (let i = 0; i < max; i++) {
        if (a[i] !== b[i]) {
          console.log(
            `L${i + 1}:\n  - ${a[i] ?? "(missing)"}\n  + ${b[i] ?? "(missing)"}`,
          );
        }
      }
    }
    process.exit(0);
  }

  writeFileSync(DOC_PATH, generated);
  console.log(`Wrote ${DOC_PATH} (${Object.keys(ERROR_CODES).length} codes).`);
}
