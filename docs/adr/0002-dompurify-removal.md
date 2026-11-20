# ADR 0002 — DOMPurify removal; cheerio cleanHtml is the HTML XSS layer

**Status:** Accepted (implemented)
**Date:** 2026-11-20
**Scope:** `--format=html` output path (`format.mjs` → `readability-worker.mjs`)

## Context

pagehaul ships HTML output for LLM consumers (`--format=html`). An earlier design used DOMPurify as the XSS sanitization layer. Under `happy-dom` (the runtime pagehaul standardizes on — jsdom was dropped because DOMPurify degradation is broader than `<script>`), DOMPurify cannot strip the core XSS vectors: `<script>` tags survive, `on*` handlers survive (`<img onerror=...>` is kept), and `javascript:` URIs survive (`<a href="javascript:x">` is kept). `onclick` alone is stripped. Measured 2026-10-05 against dompurify 3.4.13 and 3.4.16 (byte-identical): all three vectors pass through.

cheerio `cleanHtml` strips `<script>`, `<style>`, `<noscript>`, `<iframe>`, `<object>`, `<embed>` plus `on*` handlers and `javascript:` URIs — i.e., it is what actually removes those vectors under happy-dom.

## Decision

**Remove DOMPurify entirely (~100 KB bundle saving).** HTML output uses **cheerio `cleanHtml`** as the load-bearing sanitization layer for `--format=html`. DOMPurify is not re-added as defense-in-depth under happy-dom; it was removed because it shipped a false sense of security while adding ~100 KB.

If the runtime ever switches back to jsdom, re-evaluate whether DOMPurify should be re-added as defense-in-depth — that decision is reopened at switch time, not pre-made here.

## Consequences

**Positive:** No ineffective dependency; bundle smaller by ~100 KB; no security theater. The actual stripping vectors are enforced by cheerio, measured against the real runtime.

**Trade-off:** cheerio `cleanHtml` operates after parsing, so the fetcher (SSRF-validated URL) remains the primary trust boundary — sanitization is defense-in-depth for the output consumer, not the fetch boundary. MathML/SVG foreign-content mXSS vectors are stripped in the cheerio post-pass (`cleanHtmlFrom$` + `_preCleanHtml` in `format.mjs`).

**Related gotchas:**
- mXSS MathML/SVG foreign-content elements stripped in cheerio post-pass.
- ANSI escape strip covers CSI/OSC/DCS/APC/PM/SS2/SS3 sequences — terminal link/hyperlink injection via `--format=html` is covered.
- XHR body sanitization strips control chars and ANSI before JSON re-insertion (`--capture-xhr --format=json`).
- Null JSON-LD guard in `extractMetadataFrom$` prevents `TypeError` on `null` parsed content during `--metadata` crawl.

## Related records

- `.vault/reports/2026-08-26-group-b-consolidated.md` — Group B audit (DOMPurify finding executed)
- `format.mjs` — `cleanHtmlFrom$`, `_preCleanHtml`, `_ANSI_REGEX`, `_stripControlChars`
- `src/tests/ad-blocklist.test.mjs` — ad-blocklist pin (blocking off by default, no bundled domain list)
