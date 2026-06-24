Read AGENTS.md in this directory for project context.

## Security — NON-NEGOTIABLE

This project is public and handles arbitrary URLs from untrusted sources.
Security is not optional, not deferred, not "nice to have" — it is a launch blocker.

### Active vulnerabilities (from round-2 research)
- **SSRF via hostname regex**: `validateUrl()` in `src/lib/ssrf.mjs` never resolves DNS.
  CVE-2026-43929 (CVSS 8.2) demonstrates the exact bypass. OWASP May 2025 mandates
  DNS resolution before IP comparison. **Fix: net.BlockList (Node.js built-in) + dns.lookup().**
- **XSS in HTML output**: `cleanHtml()` strips `<script>` but not `on*` event handlers,
  `javascript:` URIs, DOM clobbering, or mXSS. **Fix: DOMPurify (0 deps, cure53).**
- **Server 0.0.0.0 bind with no auth**: Any LAN host can OOM the device. **Fix: default 127.0.0.1.**

### Security rules
- All URL validation goes through `src/lib/ssrf.mjs`. Never skip SSRF checks.
- Never write `process.env` secrets to files, logs, or error output.
- HTML output MUST be sanitized through DOMPurify (post-fix). Never trust raw HTML.
- Proxy credentials must never appear in logs or error messages.
- Every new function handling URLs, HTML, or user input gets a security review before merge.
- No `eval()`, `Function()`, or dynamic code execution — this is a hard boundary.
