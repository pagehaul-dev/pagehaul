# Incident Response Playbook — pagehaul

> **Scope:** All security incidents affecting pagehaul — the npm package, the GitHub
> repository, Docker images, and self-hosted server deployments.
>
> **Maintainer reality:** One person, no SOC, no 24/7 on-call. This playbook is
> designed for that: clear decision points, concrete commands, and honest timelines
> that account for sleep.
>
> **Supersedes:** `docs/incident-checklist.md` (quick-reference card — keep it
> printed, but follow this document for procedures).
>
> **Related:** [SECURITY.md](SECURITY.md) (threat model, reporting, mitigations)

---

## Table of Contents

1. [Severity Framework](#1-severity-framework)
2. [General Response Protocol](#2-general-response-protocol)
3. [Scenario Playbooks](#3-scenario-playbooks)
   - [A. npm Package Compromise](#a-npm-package-compromise)
   - [B. Critical SSRF Bypass](#b-critical-ssrf-bypass)
   - [C. Secret Exposure](#c-secret-exposure)
   - [D. Critical CVE in Chromium/patchright-core](#d-critical-cve-in-chromiumpatchright-core)
   - [E. Repository Compromise](#e-repository-compromise-github-account)
   - [F. DNS Hijack](#f-dns-hijack)
   - [G. Docker Container CVE](#g-docker-container-cve)
4. [Contact Directory](#4-contact-directory)
5. [Communication Templates](#5-communication-templates)
6. [Post-Mortem Template](#6-post-mortem-template)
7. [Maintenance & Testing](#7-maintenance--testing)

---

## 1. Severity Framework

Severity determines response speed. For a solo maintainer, the question is: **does this need me awake at 3am, or can it wait until morning?**

| Severity | Criteria | Response Window | Examples |
|----------|----------|-----------------|----------|
| **P0 — Critical** | Active exploitation, user systems at risk, or supply chain compromised | **Immediate** (wake up, drop everything) | npm package contains malware, repo pushed with malicious commits, active SSRF bypass being exploited |
| **P1 — High** | Confirmed vulnerability with no active exploitation, or secret exposed | **Within 4 hours** (business hours, or morning if nighttime) | SSRF bypass discovered locally, API key in git history, critical Chromium CVE published |
| **P2 — Medium** | Potential vulnerability needing investigation, or lower-impact confirmed issue | **Within 24 hours** | Suspicious dependency behavior, non-critical CVE in Docker base image, unusual CI failure |
| **P3 — Low** | Hardening, theoretical risk, or cosmetic security issue | **Next release cycle** | Advisory-only CVE, defense-in-depth improvement, documentation gap |

### Decision Rule

> **When in doubt, escalate one level.** P2 that turns out to be P0 costs you a
> sleepless night. P0 that turns out to be P2 costs you 4 hours. The second is
> always cheaper.

---

## 2. General Response Protocol

Every incident follows these phases. Scenario-specific playbooks below expand each.

### Phase 0: Stop the Bleeding (0–15 min)

1. **Assume compromise is real.** GitHub guidance: "If you can't quickly rule out the signal as a false positive, assume it's real."
2. **Document the timestamp.** Open a text file and log everything from now on: `incident-YYYY-MM-DD.md` in the repo root (gitignored).
3. **Preserve evidence before touching anything:**
   - `git log --oneline -20 > evidence/git-log.txt`
   - `git diff HEAD > evidence/uncommitted-changes.txt`
   - `npm audit > evidence/npm-audit.txt 2>&1`
   - `npm ls --all > evidence/npm-tree.txt 2>&1`
   - If server is running: `journalctl -u pagehaul --since "1 hour ago" > evidence/server-logs.txt` (or redirect stdout/stderr)
   - If Docker: `docker logs pagehaul > evidence/docker-logs.txt 2>&1`
   - Screenshot or export any CI/CD anomalies
4. **Decide containment action** (see scenario playbooks). When uncertain, the safest default is to take the affected service offline and rotate the most likely compromised credential.

### Phase 1: Contain (15 min – 2 hours)

- Isolate the affected system (stop server, unpublish package, revoke tokens)
- Block the attack vector (revert commits, pin dependency, update SSRF rules)
- Rotate all credentials that *could* have been exposed (don't wait to confirm — rotation is cheap, compromise is not)

### Phase 2: Eradicate (2–24 hours)

- Remove the root cause (patch the code, update the dependency, fix the bypass)
- Verify the fix (run full test suite, manual verification, SSRF tests)
- Scan for persistence (check for backdoors, suspicious commits, new webhooks)

### Phase 3: Recover (24–72 hours)

- Restore service with the fix in place
- Publish patched version
- Monitor for re-exploitation (check npm download anomalies, GitHub audit log)
- Verify SSRF protections with test URLs

### Phase 4: Notify (within 48 hours of discovery)

- Publish GitHub Security Advisory (private, then coordinated disclosure)
- Update SECURITY.md with the advisory
- Notify any known downstream consumers (if applicable)
- 90-day coordinated disclosure timeline per SECURITY.md

### Phase 5: Post-Mortem (within 1 week)

- Write post-mortem using the template in [Section 6](#6-post-mortem-template)
- Track action items as GitHub issues
- Update this playbook if the incident revealed a gap

---

## 3. Scenario Playbooks

### A. npm Package Compromise

**What:** A dependency (impit, patchright-core, cheerio, etc.) publishes a version containing malicious code — typically in a `postinstall` script or obfuscated payload.

**Why it matters:** pagehaul uses `npm ci --ignore-scripts` in CI and the installer, but end users who run `npm install` directly would execute postinstall hooks. The exact-pinned exec'd deps (impit, patchright-core, happy-dom) are highest risk.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| `npm audit` flags a dependency | CI or manual run | P1 — investigate immediately |
| GitHub Dependabot security alert | Email/GitHub notification | P1 |
| Snyk/OSSF Scorecard drops | Snyk dashboard or manual check | P2 — investigate within 24h |
| User reports unusual behavior | GitHub issue, email | P0 — assume active exploitation |
| Unusual process activity when running pagehaul | System monitoring, user report | P0 |
| A dependency maintainer announces compromise | Twitter/Mastodon/npm blog | P0 |

#### Triage

1. Check if the compromised version is in `src/package-lock.json`:
   ```bash
   cd src && npm ls <compromised-package> --all
   ```
2. Check if pagehaul published any version containing the compromised dep:
   ```bash
   npm view pagehaul versions --json | tail -5
   ```
3. Determine the compromised version range (check npm advisory, maintainer announcement).

#### Contain (0–1 hour)

```bash
# 1. Unpublish affected pagehaul versions (within 72h of publish)
npm unpublish pagehaul@<affected-version>

# If past 72h, deprecate instead:
npm deprecate pagehaul@<affected-version> "Security incident — upgrade to <safe-version>"

# 2. Pin the dependency to a known-good version
# Edit src/package.json to use exact pin or known-safe range

# 3. Revert any local installs
cd src && rm -rf node_modules && npm ci --ignore-scripts
```

#### Eradicate (1–24 hours)

1. **Audit the compromised package:**
   ```bash
   cd src
   # Check what the compromised version contains
   npm pack <compromised-package>@<version> --dry-run
   # Inspect the tarball contents
   npm view <compromised-package>@<version> dist.tarball | xargs curl -sL | tar tz
   ```
2. **Identify the attack vector:** postinstall script? obfuscated JS? network callback?
3. **Pin to a known-good version** in `package.json`:
   ```json
   "impit": "0.14.2"
   ```
4. **Regenerate lockfile:**
   ```bash
   cd src && npm install --package-lock-only --ignore-scripts
   ```
5. **Run full test suite:**
   ```bash
   cd src && npm test
   ```
6. **Check for persistence in pagehaul's own code:**
   ```bash
   git diff HEAD~5 --stat  # Check recent commits weren't tampered
   git log --oneline -20   # Look for suspicious commits
   ```

#### Recover (24–48 hours)

1. **Bump version and publish clean release:**
   ```bash
   # Ensure CI passes
   # Create feature branch: git checkout -b fix/dep-compromise-<pkg>
   # Commit the pinned dependency
   # Push, wait for CI, merge, release-please creates release PR
   ```
2. **Verify the release:**
   ```bash
   npm audit signatures    # Verify all dep signatures
   npm audit --audit-level=critical
   node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight  # Smoke test
   ```

#### Notify

- **Within 4 hours:** File GitHub Security Advisory (private) if any pagehaul version was affected
- **Within 24 hours:** Publish advisory with affected versions and remediation steps
- **Coordinate with:** npm security (support@npmjs.com), affected dependency maintainer

#### Post-Mortem Timeline

Write within 3 days. Questions to answer:
- How was the compromise detected?
- How long was the compromised version available?
- How many users installed the affected version? (`npm view pagehaul@<ver>` download count)
- Could `--ignore-scripts` have prevented execution?
- Should the dependency be exact-pinned (it may already be — check)?

---

### B. Critical SSRF Bypass

**What:** A bypass of `ssrf.mjs` is discovered that allows fetching internal network resources (127.0.0.1, 10.x.x.x, 169.254.x.x, etc.).

**Why it matters:** This is pagehaul's primary security boundary. The SSRF validator (`validateUrl` in `src/lib/ssrf.mjs`) blocks private IPs, localhost, DNS rebinding, and non-HTTP schemes. A bypass means an attacker can scan or interact with internal services.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| Security researcher reports bypass | Email (pagehaul@protonmail.com) | P0 — assume active exploitation |
| New bypass technique published (DNS rebinding, IPv6, etc.) | Security blog, CVE feed | P1 — investigate within 4h |
| `ssrf.test.mjs` fails on new test case | Test suite | P1 |
| User reports unexpected internal access in logs | GitHub issue | P1 |
| Chromium-level bypass (route interceptor gap) | Chromium security advisory | P2 — assess applicability |

#### Triage

1. **Classify the bypass:**
   - **Direct bypass:** Can construct a URL that passes `validateUrl()` but resolves to an internal IP → P0
   - **Indirect bypass:** Requires specific conditions (DNS rebinding, race condition) → P1
   - **Defense-in-depth gap:** Bypasses one layer but others hold → P2
2. **Test the bypass:**
   ```bash
   cd src
   # Run SSRF tests
   node --test tests/ssrf.test.mjs
   
   # Manual test — does this resolve to localhost?
   node -e "
     const { validateUrl } = await import('./lib/ssrf.mjs');
     console.log(await validateUrl('<SUSPECTED_BYPASS_URL>'));
   "
   ```
3. **Check if the bypass is exploitable in server mode:**
   ```bash
   # If server is running, test via HTTP
   curl 'http://127.0.0.1:7717/scrape?url=<SUSPECTED_BYPASS_URL>'
   ```

#### Contain (0–1 hour)

```bash
# Option 1: If server is running and bypass is confirmed, take it offline
kill $(pgrep -f 'serve.mjs')  # or systemctl stop pagehaul

# Option 2: If only CLI is affected (user provides URLs), less urgent
# But warn users via GitHub issue

# Option 3: Add the bypass vector to the blocklist immediately
# Edit src/lib/ssrf.mjs to add the new check
```

#### Eradicate (1–24 hours)

1. **Write the fix in `src/lib/ssrf.mjs`:**
   - Add the bypass vector to the appropriate check in `validateUrl()` or `resolveAndCheck()`
   - Ensure the fix covers both `validateUrl()` and `assertUrlSafe()` paths
2. **Add a regression test in `src/tests/ssrf.test.mjs`:**
   - Test that the bypass URL is correctly blocked
   - Test both `validateUrl()` returns `false` AND `assertUrlSafe()` throws `SSRF_BLOCKED`
3. **Run the full SSRF test suite:**
   ```bash
   cd src && node --test tests/ssrf.test.mjs
   ```
4. **Check all code paths that accept URLs:**
   ```bash
   grep -rn 'validateUrl\|assertUrlSafe\|validateFinalUrl' src/lib/
   ```
   Ensure every URL input goes through SSRF validation.

#### Recover (24–48 hours)

1. Publish patch release (same as Scenario A recovery steps)
2. **Verify with manual smoke test:**
   ```bash
   node src/scrape.mjs scrape http://127.0.0.1 --tier=ultralight
   # Should return SSRF_BLOCKED error
   
   node src/scrape.mjs scrape http://169.254.169.254/latest/meta-data --tier=ultralight
   # Should return SSRF_BLOCKED error (cloud metadata endpoint)
   ```

#### Notify

- **Immediately:** If actively exploitable, take server offline
- **Within 4 hours:** File GitHub Security Advisory
- **Within 24 hours:** Publish advisory with bypass details and affected versions
- **Coordinate with:** Chromium security (if browser-tier bypass), Playwright/patchright maintainers

---

### C. Secret Exposure

**What:** A secret (PAGEHAUL_API_KEY, npm publish token, GitHub PAT, or proxy credentials) is found in logs, git history, public output, or any non-secret store.

**Why it matters:** Exposed secrets allow unauthorized server access, package publication, or repository manipulation.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| Secret found in `git log` or `git diff` | Code review, `detect-private.mjs` | P0 — rotate immediately |
| Secret in CI logs (GitHub Actions) | CI output, dependabot alert | P0 — rotate immediately |
| Secret in npm package contents | `npm pack --dry-run` | P0 — unpublish + rotate |
| Secret in server logs or stdout | Log review, user report | P0 — rotate immediately |
| Secret in scraped output | User report | P1 — investigate scope, rotate |
| Secret in public GitHub issue/comment | Notification, manual discovery | P0 — rotate immediately |

#### Triage

1. **Identify which secret is exposed:**
   - `PAGEHAUL_API_KEY` → server access key
   - npm publish token → package publication
   - GitHub PAT → repository access
   - Proxy credentials → network access
2. **Determine exposure scope:**
   - Git history (all clones have it) → must rotate
   - CI logs (visible to repo collaborators) → must rotate
   - npm package (public) → must unpublish + rotate
   - Server logs (private) → rotate if logs are shared or accessible
3. **Check if the secret is still valid:**
   ```bash
   # npm token — check if still active
   npm token list
   
   # GitHub PAT — test access
   gh auth status
   ```

#### Contain (0–15 minutes)

```bash
# ROTATE EVERYTHING EXPOSED. Don't debate — rotate first, investigate later.

# 1. PAGEHAUL_API_KEY — generate new key
openssl rand -hex 32
# Update the env var wherever it's set (.env, systemd unit, shell profile)
# Old key is now invalid — any service using the old key stops working

# 2. npm publish token — revoke and regenerate
npm token revoke <token-id>
npm token create --type=granular --packages=pagehaul
# Update CI secrets: GitHub repo → Settings → Secrets → NPM_TOKEN

# 3. GitHub PAT — revoke and regenerate
gh auth logout  # if using PAT-based auth
# Go to: GitHub → Settings → Developer settings → Personal access tokens
# Revoke the exposed token, generate new one
# Update CI secrets if used in workflows

# 4. Proxy credentials — rotate at the proxy provider
# Update PAGEHAUL_PROXY env var
```

#### Eradicate (1–24 hours)

1. **Remove the secret from all locations:**
   ```bash
   # Git history — use git-filter-repo or BFG
   # WARNING: This rewrites history. Coordinate with any collaborators.
   # For a single file:
   git filter-repo --path <file-with-secret> --invert-paths
   
   # For a specific string across all files:
   git filter-repo --replace-text <(echo "THE_EXPOSED_SECRET==>REDACTED")
   
   # Force push (this is the ONE exception to "never force push")
   git push --force --all
   ```
2. **If secret was in npm package:**
   ```bash
   # Unpublish the affected version(s)
   npm unpublish pagehaul@<affected-version>
   
   # If past 72h, deprecate
   npm deprecate pagehaul@<affected-version> "Security incident — secret exposure"
   ```
3. **If secret was in CI logs:**
   - GitHub Actions logs are visible to anyone with repo write access
   - Consider the logs compromised — rotate the secret (already done above)
   - Clear old workflow runs: GitHub → Actions → select runs → "Delete workflow run"
4. **Verify the secret is gone:**
   ```bash
   # Search entire git history
   git log --all -p | grep -i "THE_SECRET_PREFIX"
   # Should return nothing after filter-repo
   ```

#### Recover

- Service resumes with new credentials
- If `PAGEHAUL_API_KEY` was rotated, all clients need the new key
- If npm token was rotated, CI workflows resume with the new token

#### Notify

- **If the secret could have been used to compromise users:** GitHub Security Advisory within 24h
- **If the exposure was internal-only (CI logs visible to team only):** No public advisory needed, but document in post-mortem
- **If the exposure was in a published npm package:** Unpublish/deprecate + advisory

---

### D. Critical CVE in Chromium/patchright-core

**What:** A critical (CVSS ≥ 9.0) remote code execution vulnerability is published in Chromium or patchright-core.

**Why it matters:** pagehaul runs Chromium in headless mode with `--no-sandbox` on Termux. A browser RCE could allow code execution on the host.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| Chromium security blog post | chromium.org security | P1 — assess within 4h |
| CVE in patchright-core changelog | npm, GitHub releases | P0 — assess immediately |
| CVE in `patchright-core` transitive deps | `npm audit` | P1 |
| User reports browser crash with exploit-like behavior | GitHub issue | P1 |

#### Triage

1. **Check if pagehaul's pinned version is affected:**
   ```bash
   cd src && npm ls patchright-core --all
   # Current pin: 1.61.1
   ```
2. **Check the CVE details:**
   - Is it in the headless shell binary (`headless: "shell"` mode)?
   - Does it require user interaction (page navigation = yes)?
   - Is it exploitable without `--no-sandbox`? (With `--no-sandbox` is worse)
3. **Check if a patched Chromium version is available:**
   ```bash
   npx patchright install chromium --dry-run  # Check what version would be installed
   chromium --version  # Check current installed version
   ```

#### Contain (0–4 hours)

```bash
# Option 1: If a patched Chromium is available, update immediately
npx patchright install chromium
# This updates the system Chromium that patchright-core uses

# Option 2: If no patch yet, limit to HTTP tiers only
# Users can run with --tier=light to avoid Chromium entirely
# Communicate this as a temporary mitigation

# Option 3: Switch to Firefox (no sandbox issues)
# Users can run with --browser=firefox
```

#### Eradicate (4–48 hours)

1. **If patchright-core has an update:**
   ```bash
   cd src && npm update patchright-core
   # This changes the exact pin — review the changelog first
   npm test  # Full suite
   ```
2. **If only Chromium binary needs update (patchright-core version unchanged):**
   ```bash
   npx patchright install chromium
   # Verify: chromium --version
   ```
3. **If no patch available:**
   - Add `--tier=light` recommendation to README temporarily
   - Monitor for patch availability
   - Document the workaround in a GitHub issue

#### Recover

1. **Verify the fix:**
   ```bash
   chromium --version  # Confirm patched version
   node src/scrape.mjs scrape https://example.com --tier=balanced  # Browser tier works
   ```
2. **Update SECURITY.md** if the known limitations section needs updating

#### Notify

- **Within 4 hours:** GitHub issue documenting the CVE and workaround
- **Within 24 hours:** If pagehaul ships a patched version, publish it
- **Ongoing:** Monitor Chromium security blog for 90 days

---

### E. Repository Compromise (GitHub Account)

**What:** The pagehaul-dev GitHub account or repository is compromised — malicious commits pushed, secrets exfiltrated, or CI/CD tampered.

**Why it matters:** A compromised repo means every user who installs from source or pulls updates gets malicious code. CI/CD compromise can inject malware into published npm packages.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| Unrecognized commits on main | `git log`, GitHub notifications | P0 — act immediately |
| GitHub audit log shows suspicious activity | GitHub → Settings → Logs | P0 |
| CI workflow runs triggered by unknown actor | GitHub Actions tab | P0 |
| Secret changed without your action | GitHub → Settings → Secrets | P0 |
| New webhook, deploy key, or GitHub App added | GitHub → Settings → Webhooks / Deploy keys | P0 |
| User reports suspicious code in published package | npm, GitHub issue | P0 |
| GitHub login from unrecognized IP/location | Email notification | P0 |

#### Contain (0–15 minutes)

```bash
# 1. REVOKE ALL TOKENS IMMEDIATELY
# npm token
npm token revoke <token-id>   # revoke all tokens
npm token list                 # verify none remain

# GitHub PAT — go to GitHub → Settings → Developer settings → PATs → Revoke all

# 2. DISABLE GITHUB ACTIONS (if CI may be compromised)
# GitHub → repo → Settings → Actions → General → "Disable Actions"

# 3. REMOVE SUSPICIOUS WEBHOOKS / DEPLOY KEYS / GITHUB APPS
# GitHub → repo → Settings → Webhooks → delete unknown webhooks
# GitHub → repo → Settings → Deploy keys → delete unknown keys
# GitHub → Settings → Integrations → delete unknown GitHub Apps

# 4. REVOKE ALL PATs belonging to the compromised account
# GitHub → Settings → Developer settings → Personal access tokens → Revoke all

# 5. ENABLE GITHUB SECRET SCANNING (if not already)
# GitHub → repo → Settings → Code security → Secret scanning → Enable
```

#### Eradicate (15 min – 4 hours)

1. **Force-push to remove malicious commits:**
   ```bash
   # Identify the last known good commit
   git log --oneline -20
   # Find the commit BEFORE the malicious ones
   
   # Force-push to that commit (ONLY in this emergency)
   git push --force origin <last-good-commit>:main
   ```
2. **Verify branch protection is configured:**
   - GitHub → repo → Settings → Branches → `main` branch protection rules
   - Enable: require PR reviews, require status checks, restrict force pushes
3. **Check for persistence:**
   ```bash
   # Check for new files added in malicious commits
   git diff <last-good>..HEAD --name-only
   
   # Check for modified CI workflows
   git diff <last-good>..HEAD -- .github/workflows/
   
   # Check for new scripts or executables
   git diff <last-good>..HEAD --name-only | grep -E '\.(sh|js|mjs)$'
   ```
4. **Review all secrets:**
   - Check if any secrets were exposed in the malicious commits
   - If so, follow Scenario C (Secret Exposure) procedures
5. **Regenerate ALL credentials:**
   ```bash
   # New npm token
   npm token create --type=granular --packages=pagehaul
   # Update GitHub repo secrets with new NPM_TOKEN
   
   # New PAGEHAUL_API_KEY
   openssl rand -hex 32
   # Update deployment env vars
   ```

#### Recover (4–24 hours)

1. **Verify the clean state:**
   ```bash
   git log --oneline -10   # Confirm clean history
   cd src && npm ci --ignore-scripts
   npm audit signatures    # Verify dependency signatures
   npm test                # Full test suite
   ```
2. **Re-enable GitHub Actions** if they were disabled
3. **Publish a clean release** to overwrite any compromised versions on npm
4. **Enable branch protection** to prevent future force-pushes to main

#### Notify

- **Immediately:** GitHub Support (support@github.com) — report the compromise
- **Within 4 hours:** npm Support (support@npmjs.com) — request package hold if malicious version was published
- **Within 24 hours:** GitHub Security Advisory documenting the compromise and remediation
- **If malicious npm version was published:** Coordinate with npm to unlist/unpublish

#### Post-Mortem Timeline

Write within 3 days. Critical questions:
- How did the attacker gain access? (stolen PAT, session hijack, phishing?)
- What secrets were exposed?
- How many users pulled the malicious commits?
- Were any npm versions published with malicious code?
- What branch protection was missing?

---

### F. DNS Hijack

**What:** The pagehaul.dev domain (or npm package name redirect) is hijacked — DNS records point to attacker-controlled infrastructure.

**Why it matters:** Users who visit pagehaul.dev or use package install URLs could be redirected to malicious servers serving trojanized packages.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| DNS lookup returns unexpected IP | `dig pagehaul.dev`, `nslookup` | P0 |
| User reports site serves different content | User report, screenshot | P0 |
| SSL certificate warning on pagehaul.dev | Browser, `curl -vI` | P0 |
| npm package resolves to different registry | `npm view pagehaul --json` | P0 |
| Domain registrar sends suspicious change notification | Email | P0 |

#### Triage

1. **Verify the hijack:**
   ```bash
   dig pagehaul.dev A +short
   dig pagehaul.dev NS +short
   # Compare with expected values (document them here or in .vault/)
   ```
2. **Check if the npm package itself is affected:**
   ```bash
   npm view pagehaul dist.tarball  # Should point to registry.npmjs.org
   npm view pagehaul dist.integrity  # Should match known hash
   ```
3. **Check if package name redirect or scoped package is affected.**

#### Contain (0–15 minutes)

```bash
# 1. If DNS is hijacked, log into your DNS provider IMMEDIATELY
# (Cloudflare, Namecheap, Route53, etc.)
# Restore correct DNS records

# 2. If you can't access DNS provider, contact their support NOW

# 3. If npm registry is NOT affected (just the website domain):
# The npm package is safe — users installing via `npm install pagehaul` are fine
# Only users who visited pagehaul.dev are at risk

# 4. If npm registry IS affected (extremely unlikely):
# Contact npm support immediately: support@npmjs.com
```

#### Eradicate (15 min – 24 hours)

1. **Restore DNS records** to correct values
2. **Enable DNSSEC** if your registrar supports it
3. **Enable registrar lock** (domain transfer protection):
   - Most registrars have a "lock" or "transfer protection" toggle
4. **Enable 2FA on the domain registrar account** if not already
5. **Review domain registrar access logs** for unauthorized changes
6. **Check for other domains** you own — if one was hijacked, others may be targeted

#### Recover (24–72 hours)

1. **Verify DNS is correct:**
   ```bash
   dig pagehaul.dev A +short
   # Should return the correct IP
   dig pagehaul.dev NS +short
   # Should return correct nameservers
   ```
2. **Clear DNS caches:**告知用户刷新DNS或使用8.8.8.8
3. **Monitor DNS** for 7 days:
   ```bash
   # Add to cron or monitoring
   dig pagehaul.dev A +short | grep -q "EXPECTED_IP" || echo "DNS CHANGED"
   ```

#### Notify

- **Immediately:** Users via GitHub issue and social media — "pagehaul.dev DNS was compromised. Do NOT download from the website. Use `npm install pagehaul` from the official registry."
- **Within 24 hours:** Detailed advisory with timeline
- **If npm was affected:** npm Support + GitHub Security Advisory

---

### G. Docker Container CVE

**What:** A critical vulnerability is discovered in the pagehaul Docker image (GHCR) — either in the base image, runtime dependencies, or pagehaul itself.

**Why it matters:** Docker images run in production environments. A container escape or RCE in the image could compromise the host.

#### Detection Signals

| Signal | Source | Urgency |
|--------|--------|---------|
| Trivy/Snyk scan flags critical CVE | CI pipeline, manual scan | P1 — investigate within 4h |
| Base image (node:20-slim) publishes critical CVE | Node.js security releases | P1 |
| GitHub GHCR vulnerability alert | GitHub → Security tab | P1 |
| User reports vulnerability in deployed container | GitHub issue | P2 |

#### Triage

1. **Identify the CVE:**
   ```bash
   # If using Trivy (already in CI)
   trivy image ghcr.io/pagehaul-dev/pagehaul:latest
   
   # Check the specific package
   trivy image --vuln-type os ghcr.io/pagehaul-dev/pagehaul:latest
   ```
2. **Determine severity and exploitability:**
   - Is it in the OS layer (base image) or app layer (npm deps)?
   - Is it remotely exploitable?
   - Is there a patch available?

#### Contain (0–4 hours)

```bash
# 1. If the CVE is in npm deps — same as Scenario A
# Pin the dependency, publish new version

# 2. If the CVE is in the base image:
# Update Dockerfile to use the latest base image
# Check: docker pull node:20-slim && docker history node:20-slim

# 3. If actively exploitable in production containers:
# Stop affected containers
docker stop pagehaul
# Deploy patched image
```

#### Eradicate (4–48 hours)

1. **Update the Dockerfile:**
   ```dockerfile
   # Pin base image to SHA256 digest (already done per SECURITY.md)
   FROM node:20-slim@sha256:<LATEST_DIGEST>
   ```
2. **Rebuild and push:**
   ```bash
   docker build -t ghcr.io/pagehaul-dev/pagehaul:latest .
   docker push ghcr.io/pagehaul-dev/pagehaul:latest
   ```
3. **Verify the fix:**
   ```bash
   trivy image ghcr.io/pagehaul-dev/pagehaul:latest
   # Should show no critical/high CVEs
   ```

#### Recover

1. Users pull the updated image: `docker pull ghcr.io/pagehaul-dev/pagehaul:latest`
2. Monitor GHCR for new vulnerability alerts

#### Notify

- **Within 24 hours:** GitHub issue documenting the CVE and affected images
- **If actively exploitable:** GitHub Security Advisory
- **Update SECURITY.md** if the Docker security section needs changes

---

## 4. Contact Directory

### npm Support

| Channel | Details |
|---------|---------|
| Email | support@npmjs.com |
| Security | security@npmjs.com |
| Unpublish requests | support@npmjs.com (subject: "URGENT: Security — unpublish request") |
| Response time | Varies (no SLA for free tier) |
| When to contact | Package compromise, malicious publish, registry hijack |

### GitHub Support

| Channel | Details |
|---------|---------|
| General support | https://support.github.com/contact |
| Security advisory | https://github.com/pagehaul-dev/pagehaul/security/advisories/new |
| Report account compromise | https://support.github.com/contact/report-abuse |
| Enterprise support | N/A (personal/org account) |
| When to contact | Repo compromise, account hijack, Actions abuse |

### Chromium / patchright-core

| Channel | Details |
|---------|---------|
| Chromium bug tracker | https://bugs.chromium.org/p/chromium/issues/entry?template=Security%20Bug |
| Chromium security | chromium-security@google.com |
| patchright GitHub | https://github.com/nicoboss/patchright/issues |
| When to contact | Browser RCE, sandbox escape, headless-specific vulnerability |

### Key Dependency Maintainers

| Package | Maintainer Contact | Risk Level |
|---------|-------------------|------------|
| impit | GitHub issues on impit repo | HIGH — exec'd at runtime |
| patchright-core | GitHub issues | HIGH — Chromium binary |
| happy-dom | GitHub issues | MEDIUM — DOMPurify compat |
| cheerio | GitHub issues | LOW — pure JS library |
| @mozilla/readability | GitHub issues | LOW — content extraction |

### Other Contacts

| Contact | Details | When to Contact |
|---------|---------|-----------------|
| CISA | https://www.cisa.gov/report | Critical infrastructure impact |
| OpenSSF | https://openssf.org | Supply chain attacks affecting OSS ecosystem |

---

## 5. Communication Templates

### GitHub Security Advisory (Initial Draft)

```markdown
# [Title: Brief description of the vulnerability]

## Summary

[One paragraph: what is affected, what is the impact, who is affected]

## Severity

[CVSS score if applicable, or severity assessment: Critical/High/Medium/Low]

## Affected Versions

| Version | Affected | Patched |
|---------|----------|---------|
| < X.Y.Z | ✅ Yes | ❌ |
| < X.Y.Z+1 | ✅ Yes (fix) | ✅ |

## Impact

[What an attacker can achieve: SSRF, RCE, data exposure, etc.]

## Mitigation

[Immediate steps users can take]

### For CLI users
\`\`\`bash
# Update to the patched version
npm install -g pagehaul@<safe-version>
\`\`\`

### For server operators
\`\`\`bash
# Rotate PAGEHAUL_API_KEY
openssl rand -hex 32
# Update your environment variable with the new key
\`\`\`

## Patch

[Link to the commit/PR that fixes the issue]

## Credit

[Credit the reporter if applicable, per their preference]

## References

- [SECURITY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/SECURITY.md)
- [INCIDENT-RESPONSE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/INCIDENT-RESPONSE.md)
```

### User Notification (GitHub Issue / Social Media)

```markdown
# Security Advisory: [Brief Title]

**Severity:** [Critical/High]
**Affected:** [versions]
**Patched:** [version]

## What happened

[1-2 sentences: plain language summary]

## What you should do

1. Update to the latest version: `npm install -g pagehaul@latest`
2. [If secret exposure] Rotate your PAGEHAUL_API_KEY
3. [If SSRF] Ensure your server is not exposed to untrusted networks

## Timeline

- [Date] Discovered
- [Date] Patched
- [Date] Published

See the full [GitHub Security Advisory](link) for details.
```

---

## 6. Post-Mortem Template

```markdown
# Post-Mortem: [Incident Title]

**Date:** YYYY-MM-DD
**Severity:** P0/P1/P2/P3
**Duration:** [time from detection to resolution]
**Author:** [maintainer]

## Summary

[2-3 sentences: what happened, impact, resolution]

## Timeline

| Time (UTC) | Event |
|------------|-------|
| HH:MM | [Detection signal observed] |
| HH:MM | [Triage started] |
| HH:MM | [Containment action taken] |
| HH:MM | [Root cause identified] |
| HH:MM | [Fix deployed] |
| HH:MM | [Verified fix, service restored] |

## Root Cause

[What allowed this to happen? Be specific.]

## Impact

- **Users affected:** [number or "unknown"]
- **Data exposure:** [what data, if any]
- **Service downtime:** [duration]
- **Versions affected:** [range]

## What Went Well

- [What worked in the response]

## What Went Poorly

- [What was slow, confusing, or missed]

## Action Items

| # | Action | Owner | Due | Issue |
|---|--------|-------|-----|-------|
| 1 | [Specific action] | [name] | [date] | [#issue] |

## Lessons Learned

- [Key takeaway 1]
- [Key takeaway 2]

## Playbook Updates

- [Did this incident reveal a gap in this playbook? Update it.]
```

---

## 7. Maintenance & Testing

### Quarterly Reviews

Every 3 months (January, April, July, October):

1. **Verify contact information** in Section 4 is current
2. **Run the dependency audit:**
   ```bash
   cd src && npm audit --audit-level=critical
   npm outdated
   ```
3. **Check npm token expiry** — rotate if > 6 months old
4. **Verify GitHub branch protection** is configured correctly
5. **Review this playbook** against recent OSS security incidents (check OpenSSF blog, npm security advisories)
6. **Test the smoke test chain:**
   ```bash
   node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight
   # Confirm basic functionality
   ```

### Incident Drill (Optional, Annual)

Once a year, walk through one scenario end-to-end without actually doing anything destructive:

1. Pick a scenario (rotate between A–G)
2. Read through the playbook steps
3. Verify you have access to all required tools/credentials
4. Verify contact information is valid
5. Note any gaps or outdated steps

### Playbook Versioning

Update this file when:
- A new scenario is added
- Contact information changes
- A post-mortem reveals a gap
- A new deployment model is added (e.g., Kubernetes)

Track version in git history. No formal versioning scheme needed — the file is the source of truth.

---

## Appendix: Quick-Reference Card

> **Print this section. Keep it next to your keyboard.**

### ANY Incident — First 15 Minutes

1. ⏱️ Log the timestamp in `incident-YYYY-MM-DD.md`
2. 📸 Preserve evidence (git log, npm audit, logs) — before touching anything
3. 🔒 Rotate the most likely compromised credential
4. 📝 Start documenting: what you see, what you're doing, what time

### Secret Exposed → Rotate NOW

```bash
# PAGEHAUL_API_KEY
openssl rand -hex 32

# npm token
npm token revoke <id> && npm token create

# GitHub PAT
# GitHub → Settings → Developer settings → Revoke + recreate
```

### npm Compromise → Unpublish + Pin

```bash
npm unpublish pagehaul@<bad-version>
# or if >72h: npm deprecate pagehaul@<bad-version> "Security — upgrade to <good>"
# Pin the dep to a known-good version in package.json
```

### SSRF Bypass → Stop Server + Patch

```bash
kill $(pgrep -f 'serve.mjs')
# Fix src/lib/ssrf.mjs, add test, publish patch
```

### Repo Compromise → Revoke All + Force-Push

```bash
npm token revoke --all
# GitHub → Revoke all PATs, remove webhooks/deploy keys
# git push --force origin <last-good-commit>:main
```

### Chromium CVE → Update or Limit Tiers

```bash
npx patchright install chromium  # or: --browser=firefox
# If no patch: communicate --tier=light workaround
```

### DNS Hijack → Fix DNS + Warn Users

```bash
# Restore DNS records at your registrar
# Warn users: "Do NOT download from pagehaul.dev. Use npm install pagehaul"
```

### Docker CVE → Rebuild Image

```bash
# Update base image SHA in Dockerfile
docker build -t ghcr.io/pagehaul-dev/pagehaul:latest . && docker push ...
```

---

*Last updated: 2026-08-31*
*Owner: pagehaul maintainer*
*Review cycle: Quarterly*
