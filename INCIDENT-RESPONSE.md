# Incident Response Playbook — pagehaul

Companion to `SECURITY.md` (reporting policy: who reports, disclosure timeline) and `docs/INCIDENT-CHECKLIST.md` (P0–P3 quick-reference checklist). This document covers **responding**: what the maintainer does when an incident happens. pagehaul is a single-maintainer OSS project — timelines are "best effort" and reflect that constraint.

## Severity classification

Use `docs/INCIDENT-CHECKLIST.md` for triage:

| Severity | Meaning | First response |
|----------|---------|----------------|
| **P0** | Active exploitation or confirmed data breach | 0–4h containment |
| **P1** | Confirmed vulnerability, no active exploitation | 0–24h patch prep |
| **P2** | Potential vulnerability, needs investigation | 0–72h investigate |
| **P3** | Low-risk / hardening | next release |

> **When in doubt, escalate one level.** A P2 that turns out to be P0 costs a sleepless night; a P0 that turns out to be P2 costs 4 hours. The second is always cheaper.

## First 15 minutes (every incident)

1. **Assume compromise is real** until ruled out — a false positive costs an hour; a false negative costs users.
2. **Document the timestamp** and log everything from now on: `incident-YYYY-MM-DD.md` in the repo root (gitignored).
3. **Preserve evidence before touching anything**: `git log --oneline -20 > evidence/git-log.txt`, copy relevant CI runs, screenshot anomalous output. Do not clean up, force-push, or rotate before the evidence is captured.

## Scenario playbooks

### 1. npm package compromise (malicious code published under pagehaul name)

**Detection**
- `npm audit` or `npm audit signatures` flags a dependency or the pagehaul package itself.
- User reports unexpected behavior after `npm install -g pagehaul@<version>` (e.g., network calls to unknown hosts, credential exfiltration).
- CI `npm audit --audit-level=moderate` (every push) returns new findings on a previously clean version.

**Triage (P0 if exploit confirmed or payload is live in a published version; otherwise P1)**
- Confirm the published tarball contains unexpected code: `npm pack pagehaul@<suspect-version>`, diff against the git tag source, check `scripts/` and `bin/` for added executables.
- Identify affected versions (range from first bad publish to last good).

**Contain (0–4h)**
- `npm unpublish pagehaul@<version>` — allowed within 72h of publish (npm policy). Beyond 72h, deprecate instead: `npm deprecate pagehaul@<version> "compromised; upgrade to <fixed>"`.
- Revoke the npm publish token: `npm token revoke <id>`, regenerate.
- If GitHub Actions publish workflow used the token, rotate repository secrets too.

**Eradicate**
- Find how the publish token was compromised ( leaked CI secret, compromised maintainer machine, token committed to repo).
- Patch the release process: require `--provenance` / Sigstore attestation on publish (already wired in release.yml), add `npm audit signatures` pre-publish gate (already present), consider 2FA on npm account (`npm profile enable 2fa auth-and-writes`).

**Recover**
- Publish fixed version (`<major>.<minor>.<patch>+1`) from clean git tag, with provenance attestation.
- Update GHCR container image if affected (see scenario 7).
- Add regression test / lockfile pin to prevent reintroduction.

**Notify**
- Publish `SECURITY.md` advisory as soon as possible after triage (best effort — single maintainer).
- File a private GitHub Security Advisory (https://github.com/pagehaul-dev/pagehaul/security/advisories/new).
- GitHub Security Advisories is the inbound channel; outbound notices go via GitHub advisories + release notes.
- Coordinated 90-day disclosure policy applies to externally reported issues.

**Post-mortem**
- Document: timestamp, affected versions, entry vector, how it was detected, time-to-contain.
- Add to the "lessons learned" section below.
- Post-mortem within 1 week (P0) / 2 weeks (P1).

---

### 2. Critical SSRF bypass discovered (attacker can reach internal services)

**Detection**
- Security researcher reports via GitHub Security Advisories (private disclosure only — no public PoC, no GitHub issue for security reports).
- Internal audit finds a code path where `validateUrl` is bypassed (e.g., new page-level `route()` using `route.continue()` instead of `route.fallback()` — see `browser.mjs` gotcha), CDP endpoint accepts userinfo, or `--proxy-server` launch flag added to `launchFlags` (Firefox ignores it → proxy bypass).
- `redactUrl`/`redactUrlsInText` missing on an error sink (raw URL with query string/userinfo logged).

**Triage (P0 — SSRF reaches internal metadata services or private IPs; P1 if only theoretical/no confirmed exploit path)**

**Contain (0–4h)**
- If an exploitable version is published: `npm deprecate` affected versions + publish patch immediately (no 72h unpublish window needed if older than 72h — deprecate is the path).
- Document the bypass so users can avoid the affected tier/flag (e.g., disable `--tier=ultralight` if impit is the vector).
- Add `PAGEHAUL_SSRF_BYPASS` check reminder: bypass only allowed with unset `NODE_ENV`; blocked in production/custom `NODE_ENV`.

**Eradicate**
- Fix in `src/lib/ssrf.mjs` (`validateUrl` + `validateFinalUrl`), `src/lib/browser.mjs` (`_setupSsrfRoute` ends in `route.fallback()` never `continue()`), `src/lib/cdp.mjs` (userinfo rejection), `src/lib/fetch.mjs` (ProxyAgent reuse, no per-request agent).
- Every new page-level route must end in `fallback()`, never `continue()`.
- Re-verify all error sinks use `redactUrlsInText(err.message)` — the raw URL embedded after the em dash in transport errors must be redacted.

**Recover**
- Patch release via npm + GHCR.
- Add regression test: plant the bug shape, confirm the test goes RED before fix and GREEN after (mutation-proven pin, per the redaction-scan lesson).

**Notify**
- Private GitHub Security Advisory; `SECURITY.md` advisory; reporter acknowledgment as soon as possible (best effort).
- 90-day coordinated disclosure from report date.

**Post-mortem**
- Which layer failed (context-level vs page-level route, sink detection, bypass env placement).
- Add the bypass shape to the redaction scan's failure shapes so the pin catches regressions.

---

### 3. Secret/credential exposure in release artifact

**Detection**
- Pre-commit/pre-push hook (`detect-private.mjs`, 3-layer scanner) blocks a commit — secret found in staged content.
- Post-publish: secret found in a published tarball (`npm pack` + grep), or in docker image layers.
- User reports seeing a key/token in logs or error output.

**Triage (P0 if a real credential reached a published artifact or public log; P1 if caught pre-publish by the hook)**

**Contain (0–4h)**
- Treat the exposed credential as compromised: rotate immediately (PAGEHAUL_API_KEY via `openssl rand -hex 32` → update env; npm token revoke + regenerate; GitHub PAT revoke in Settings → Developer settings).
- `npm unpublish` (within 72h) or `npm deprecate` the affected version.
- If GHCR image contains the secret: push fixed image, deprecate old tags.

**Eradicate**
- Remove the secret from history (`git filter-repo` or BFG) — do NOT just `git revert`; the secret remains in git objects.
- Re-add the `detect-private.mjs` hook gate it bypassed (force-add via `git add -f` skips the pre-commit hook; pre-push scans committed blobs — verify pre-push ran).
- Audit all log/error paths: no `err.message` with raw URLs (`redactUrlsInText`), no proxy credentials in logs (proxy credentials stripped via `redactUrl()`).

**Recover**
- Publish clean version; rebuild GHCR images from clean source.
- Re-emit provenance attestation for the clean publish.

**Notify**
- If user data may have been exposed: notify affected users within 24h (P0).
- `SECURITY.md` advisory + private GitHub Security Advisory.

**Post-mortem**
- Which layer let the secret through (hook bypassed, `git add -f`, pre-push not run, secret in an uncommitted dev file).
- Rotate any credential that touched the artifact.

---

### 4. Critical CVE in a runtime dependency (impit, patchright-core, cheerio, undici, happy-dom)

**Detection**
- `npm audit --audit-level=moderate` (every push in CI) returns a critical/high finding.
- Public CVE advisory names one of pagehaul's 8 runtime deps (see `src/package.json`): impit (exact-pin 0.14.3 — exec'd at runtime, compromise = full process RCE), patchright-core (1.61.1), happy-dom (20.14.0 — RCE CVEs fixed Sep 2026), undici (7.29.1 — 16 HIGH CVEs fixed Sep 2026), cheerio, @mozilla/readability, turndown.

**Triage**
- P0 if the CVE is exploitable through pagehaul's attack surface (e.g., happy-dom VM escape via scraped HTML; undici HTTP smuggling via attacker-controlled responses).
- P1 if the dep is affected but pagehaul's usage isn't (e.g., a CVE in a code path pagehaul doesn't call).

**Contain (0–24h)**
- Document which versions are affected and whether pagehaul's usage is vulnerable.
- For exact-pinned deps (impit, patchright-core, happy-dom): pin is already exact — no silent drift; upgrade is a deliberate decision.

**Eradicate**
- `npm update <pkg>` in `src/`, review the diff, run `npm audit` again.
- For happy-dom/undici: verify the upgrade doesn't break the cheerio-cleanHtml sanitizer contract (DOMPurify removed; cheerio is the load-bearing XSS layer under happy-dom).
- Re-run full test suite (~2,520 tests, 80%+ coverage gate).

**Recover**
- Publish patch release; update lockfile; commit lockfile diff.
- Rebuild GHCR images.

**Notify**
- `SECURITY.md` advisory; release notes naming the dep and fixed version.
- If the CVE was externally reported: 90-day coordinated disclosure, acknowledgment as soon as possible (best effort).

**Post-mortem**
- Why the dep wasn't already at the fixed version; add `npm outdated` review to the release checklist.

---

### 5. GitHub repository compromise (push to main, tag manipulation)

**Detection**
- Unexpected commits/tags on `main` or release branches.
- GitHub security email about a new SSH key or OAuth app added to the account/repo.
- PR or push from an unknown actor.

**Triage (P0 — repository integrity is the trust root for every publish)**

**Contain (0–4h)**
- Revoke the attacker's access: remove unknown SSH keys, OAuth apps, and personal access tokens (Settings → Developer settings → Revoke).
- Protect branches: require PR reviews on `main`, disable force-push, enable require signed commits if not already.
- Revert unauthorized commits/tags; force-push only after confirming the actor is removed (coordinate with GitHub support if needed).

**Eradicate**
- Audit all repository secrets (GitHub Secrets, npm token, GHCR token) — rotate all of them.
- Review CI workflows for injected steps (workflow file changes by the actor).
- Confirm no release was made from compromised state; if one was, follow scenario 1.

**Recover**
- Restore `main` and tags to the last known-good commit.
- Re-verify the provenance/SLSA chain: published packages must match git tags.

**Notify**
- GitHub Support (repo compromise): report via GitHub support portal.
- `SECURITY.md` advisory if releases or users were affected.

**Post-mortem**
- How the actor gained access (PAT compromise, password reuse, missing 2FA).
- Enforce 2FA on the maintainer account; consider GitHub Advanced Security.

---

### 6. DNS hijack of the project domain / installer URL

**Detection**
- Users report installing a different package or being served a different site from the project domain.
- DNS records for pagehaul domain point to unexpected IPs; TLS certificate errors for the domain.

**Triage (P1 — affects users downloading the installer, not the npm package itself, which is integrity-verified by npm)**

**Contain**
- Contact the domain registrar to reclaim/lock the domain.
- Lower TTLs before any change; use DNSSEC if available.

**Eradicate**
- Restore correct DNS records; verify TLS certificate is issued to pagehaul.
- Re-point any installer/scripts to the correct host.

**Recover**
- Publish a notice; verify `npm install pagehaul` still returns the integrity-verified package (npm registry checksums + signatures are the trust anchor, independent of the domain).

**Notify**
- Notice via GitHub release notes / README if users were directed to a look-alike.

**Post-mortem**
- Registrar security (2FA, registry lock).

---

### 7. Docker image CVE (published image has critical vulnerability)

**Detection**
- GHCR Dependabot or image scanner flags the published container image.
- Base image digest CVE announced (container images are pinned to SHA256 digests, not mutable tags — see SECURITY.md "Container image pinning").

**Triage (P1 if the image is reachable/exploitable; P2 otherwise)**

**Contain**
- Deprecate the affected GHCR tag; stop new pulls from it.

**Eradicate**
- Rebuild from a patched base image digest; push new image; update any deployment docs referencing the digest.

**Recover**
- GHCR image auto-rotates tokens; no manual token rotation needed for GHCR itself.

**Notify**
- Release notes naming the fixed image tag.

---

## Contact list

| Purpose | Contact / method |
|---------|------------------|
| Vulnerability reporting (inbound) | GitHub Security Advisories (https://github.com/pagehaul-dev/pagehaul/security/advisories/new) — private disclosure only; do not post PoCs publicly or open GitHub issues for security reports |
| GitHub Security Advisory (outbound) | https://github.com/pagehaul-dev/pagehaul/security/advisories/new |
| GitHub Support (repo compromise) | GitHub support portal |
| npm support (package takeover / unpublish) | npm support via npmjs.com |
| Chromium security (browser vulnerability) | Chromium project security team (upstream — pagehaul does not ship Chromium, uses system-installed browser) |
| Runtime dependency maintainers | impit (single maintainer — monitor via `npm audit`), patchright-core, happy-dom, undici, cheerio (file via each project's advisory channel) |

## Response timeline (best effort, single maintainer)

- Acknowledge incoming report: as soon as possible (best effort, single maintainer).
- Publish `SECURITY.md` advisory: as soon as possible after triage (best effort).
- Patch release: P0 immediately after containment; P1 within 1 week; P2 within 2 weeks; P3 next release.
- Post-mortem: within 1 week (P0) / 2 weeks (P1).
- Coordinated disclosure: 90 days from report date for externally reported issues.

## Disclosure policy (from SECURITY.md)

- Private disclosure only: report via [GitHub Security Advisories](https://github.com/pagehaul-dev/pagehaul/security/advisories/new).
- Do NOT post exploitable PoCs publicly or open a GitHub issue for security reports.
- Coordinated 90-day disclosure.

## Maintenance & testing

- Review this playbook quarterly: verify every command still exists (`npm unpublish` policy, token revoke paths, advisory URLs), every contact is current, and referenced files (`SECURITY.md`, `docs/INCIDENT-CHECKLIST.md`, `scripts/detect-private.mjs`) are still present.
- Run one tabletop drill per year: pick a scenario, walk the steps against the real tooling, note where the playbook lies.
- After every real incident or drill, update this file the same week — a playbook that was wrong once and not fixed is worse than none.

## Quick Reference — Threat Scenarios

| Domain | # | Scenario | Severity | First Action |
|--------|---|----------|----------|-------------|
| Supply Chain | 1 | npm package compromise | P0 | `npm unpublish` + rotate NPM_TOKEN |
| Supply Chain | 2 | Dependency CVE | P1 | `npm audit` + patch |
| Supply Chain | 3 | Retroactive dependency compromise | P0 | `npm audit signatures` + rebuild |
| Supply Chain | 4 | GitHub Action supply chain | P1 | Pin action SHA + audit workflow |
| Network / SSRF | 5 | SSRF bypass | P0 | Stop server + patch ssrf.mjs |
| Network / SSRF | 6 | Proxy fallback IP leak | P1 | Disable proxy + audit fallback path |
| Network / SSRF | 7 | DNS hijack of installer | P1 | Verify installer hashes + rotate |
| Data / Secrets | 8 | Secret in published package | P0 | `npm unpublish` + rotate secret |
| Data / Secrets | 9 | Cookie jar cross-user leakage | P1 | `PAGEHAUL_COOKIE_JAR_ENABLE=0` + patch |
| Data / Secrets | 10 | Session tampering | P3 | Verify session isolation |
| Runtime / Infrastructure | 11 | Docker base image compromise | P1 | Rebuild with pinned digest |
| Runtime / Infrastructure | 12 | Chromium 0-day | P1 | Update patchright + rebuild |
| Runtime / Infrastructure | 13 | Session exhaustion DoS | P2 | Tune PAGEHAUL_SESSION_MAX |
| Runtime / Infrastructure | 14 | Readability worker OOM | P2 | Check 10s timeout + memory limits |
| AI-Specific | 15 | MCP prompt injection via content | P0 | Audit content framing + nonce-delimited output |
| AI-Specific | 16 | Installer hash verification non-blocking | P0 | Fix to abort on hash mismatch |

## Secret Rotation

Rotate within 24h of P0 breach detection.

### PAGEHAUL_API_KEY

```bash
# Generate new key
openssl rand -hex 32
# Update env var (no restart needed for new requests)
export PAGEHAUL_API_KEY=<new-key>
# Update any .env files, Docker configs, MCP client configs
```

### npm Publish Token

```bash
npm token revoke <token-id>
# Generate new at https://www.npmjs.com/settings/tokens
```

### GitHub PAT

```
Settings → Developer settings → Personal access tokens → Revoke
Generate new with repo + workflow scopes
```

### GHCR Token

Automatically rotated by GitHub — no manual action needed.
Verify: `podman login ghcr.io` with new token after PAT rotation.

## Realistic Timelines (Solo Maintainer)

| Phase | P0 | P1 | P2 | P3 |
|-------|----|----|----|----|
| Contain | 4h | 24h | 72h | Next release |
| Eradicate | 24-48h | 2-5 days | 1-2 weeks | Backlog |
| Patch release | 48-72h | 1 week | 2 weeks | Next minor |
| Post-mortem | 1 week | 2 weeks | Optional | Skip |

## Escalation

- **P0 with active data exfil:** Consider publishing emergency advisory immediately, even before patch
- **P0 supply chain:** Contact npm support for unpublish extension beyond 72h
- **Dependency CVE with no fix:** Fork + patch, or document workaround in SECURITY.md

## Related

- `SECURITY.md` — threat model, mitigations, dependency security checks (`npm audit`, `npm outdated` before releases).
- `docs/INCIDENT-CHECKLIST.md` — P0–P3 quick-reference checklist + secret rotation quick reference (PAGEHAUL_API_KEY via `openssl rand -hex 32`; npm token revoke + regenerate; GitHub PAT revoke in Settings → Developer settings).
