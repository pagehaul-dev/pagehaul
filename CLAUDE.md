Read AGENTS.md in this directory for project context.

## Git Workflow — MANDATORY

This project uses git for version control. Claude manages git operations for this project.

### Session Startup
- Every session: verify git repo exists (`git rev-parse --is-inside-work-tree`). If not, `git init` + initial commit before any work.
- Check `git status` at session start to understand current state.

### Branching
- **`main`** = stable, deployable. Never commit untested code directly.
- **Feature branches**: `feat/<name>`, `fix/<name>`, `refactor/<name>` — one concern per branch.
- Branch off `main`, merge back via commit (no rebase on shared branches).
- Delete merged branches to keep the repo clean.

### Commits
- Conventional commits: `type: description` (feat, fix, refactor, docs, test, chore, perf, ci).
- One logical change per commit. No "everything at once" commits after a debugging session.
- Run tests before every commit: `cd src && node --experimental-test-module-mocks --test tests/*.mjs`
- No secrets, no `.env`, no credentials in commits. Gitleaks runs automatically.

### Workflow
1. Create branch: `git checkout -b feat/<name>`
2. Work in small commits
3. Run tests
4. Commit with clear message
5. When ready: merge to `main` (or create PR if remote exists)

### Rules
- Never `git push --force` on `main`.
- Never commit `node_modules/`, `.env`, or build artifacts.
- `.gitignore` is the source of truth for excluded files.
- If `.gitignore` is missing an exclusion, add it — don't work around it.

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
