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
- Run tests before every commit: `cd src && npm test` (includes ESLint + Prettier check via CI)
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

## Session State

Maintain `CLAUDE-SESSION.md` in project root per the global `session-template.md` format.
The file is in `.gitignore` — session-local state, never committed to the repo.

### Project-specific recovery steps

On session start or after compaction, read `CLAUDE-SESSION.md` and follow these steps:

1. Read the current plan file (`docs/plans/XX-*.md`) referenced in CLAUDE-SESSION.md for full phase context.
2. Read TODO.md for the section referenced in CLAUDE-SESSION.md — do not re-summarize it.
3. Check `git status` and `git branch --show-current` for uncommitted work.
4. Run `cd src && npm test` to confirm baseline.
5. Run `node src/scrape.mjs https://example.com --tier=ultralight` to confirm a live scrape works.
6. If the session was changing browser-tier code: also test `node src/scrape.mjs https://example.com --tier=balanced`
7. If the session modified `ssrf.mjs`, `format.mjs`, `fetch.mjs`, `serve.mjs`, or proxy code: re-read security findings in CLAUDE.md "Active vulnerabilities" section.
8. Check whether the MCP server or HTTP server was running and needs restarting.

### Active files conventions

Prefix the entry point that drove each change:

- `[CLI]` — changes driven by `scrape.mjs`
- `[HTTP]` — changes driven by `serve.mjs`
- `[MCP]` — changes driven by `mcp.mjs`
- `[shared]` — changes affecting all entry points

Example: `[shared] src/lib/ssrf.mjs — redirect hook SSRF validation`

### Security-reviewed tracking

After editing any file that handles URLs, HTML, or user input, add a `Security Reviewed:` line:

```
Security Reviewed: YES (hash: <commit-hash>)
```

If the line is missing or the hash does not match HEAD, the first recovery step should be a security review.

### When to update

All standard triggers from the global template apply. Additionally:

- After crossing a security boundary (SSRF, DOMPurify, bind address, proxy code)
- After switching between entry points (CLI → HTTP → MCP)
- After a live scrape verification passes or fails
- After spawning an agent that returns research changing a design decision

### Coalesce window

Raise the coalesce threshold to **8 tool calls** for this project. Pagehaul sessions are dense (architecture reading, focused edits, test loops) — the default 5-call window updates too frequently.

### What NOT to write

- Proxy credentials, env var values, API keys, or private IPs in any field
- Raw CLI commands containing credentials — use placeholder notation (`$PROXY_URL`)
- Files that don't exist yet — reference the plan phase instead
- Duplicate TODO.md content — reference sections by number

## Emergency Protocols

> Rules for recovering when implementation goes wrong during plan execution.
> Applies to subagent-driven-development and any multi-task execution.

### Build Fails

1. Do NOT blindly fix — diagnose first
2. Check if the error is pre-existing or introduced by your changes: `git stash && cd src && npm test && git stash pop`
3. If pre-existing → note it, continue with your task
4. If introduced → use `build-error-resolver` agent to fix only what you broke
5. Re-run gate: `cd src && npm test`
6. Never fix unrelated issues during a task — log them for later

### Test Fails

1. Check if the test is wrong or the code is wrong
2. If the test asserts correct behavior → fix the code
3. If the test is outdated/wrong → update the test with documented rationale
4. Never delete a failing test to make the gate pass
5. If the failure is flaky (passes on retry) → quarantine it, don't ignore it

### Subagent Gets Stuck

1. Re-dispatch with more context (exact file contents, interfaces, examples)
2. If still stuck, break into smaller tasks (≤200 words per task spec)
3. If still stuck after 2 attempts, escalate to human — do not force through
4. Never let a subagent "wing it" because it's stuck

### Scope Creep Detected

1. Stop implementing immediately
2. Document what you found (new file, new dependency, unexpected coupling)
3. Ask: "This wasn't in the plan. Should I add it, or defer it?"
4. Continue with the original plan unless directed otherwise
5. Scope creep during execution is the #1 cause of unfinished plans

### Context Loss After Compaction

1. Read `CLAUDE-SESSION.md` for session state
2. Read `.superpowers/sdd/progress.md` for task-level progress
3. Run `git log --oneline` to verify what's been committed
4. Re-run the last completed task's verify command to confirm state
5. Resume at the first incomplete task — do NOT re-dispatch completed tasks
6. If ledger is missing, re-read the plan and re-run all verify commands sequentially — first failure = resume point
