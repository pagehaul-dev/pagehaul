# Incident Response Playbook

Solo maintainer playbook for pagehaul security incidents. Realistic timelines for a single maintainer with a day job.

## Severity Classification

| Level | Definition | Response Time | Example |
|-------|-----------|---------------|---------|
| **P0** | Active exploitation, data exfil, supply chain compromise | Contain within 4h | npm package backdoor, SSRF bypass actively used |
| **P1** | Confirmed vulnerability, no active exploitation | Patch within 24h | Critical CVE in dependency, secret in published package |
| **P2** | Potential vulnerability, needs investigation | Investigate within 72h | Unusual user report, dependency advisory |
| **P3** | Low-risk improvement, hardening | Next release | Missing security header, defense-in-depth gap |

## Incident Lifecycle

```
Detect → Triage → Contain → Eradicate → Recover → Post-mortem
```

### 1. Detect

Sources: npm audit, user reports, security advisories, code review, CI failures, `detect-private.mjs` catches.

### 2. Triage

- Classify severity (P0-P3)
- Is it actively exploitable? (P0/P1)
- What's the blast radius? (all users vs self-hosted only)
- Document: timestamp, reporter, symptoms, affected versions

### 3. Contain

**P0 (active exploitation):**
1. If server mode: `kill` the server process immediately
2. `npm unpublish pagehaul@<affected>` (within 72h window)
3. If >72h: `npm deprecate pagehaul@<version> "SECURITY: do not use"`
4. Rotate all credentials (see Secret Rotation below)
5. Publish SECURITY.md advisory within 24h

**P1 (confirmed, not exploited):**
1. Prepare patch locally
2. Rotate credentials if secret exposure
3. Draft SECURITY.md advisory

**P2/P3:**
1. Open GitHub issue labeled `security`
2. Investigate at next available window

### 4. Eradicate

1. Fix the root cause (not just the symptom)
2. Add regression test to adversarial suite
3. Run full test suite: `cd src && npm test`
4. Run security tests: `cd src && node scripts/test-runner.mjs tests/security/*.test.mjs`
5. Run `npm audit signatures` and `npm audit --audit-level=critical`

### 5. Recover

1. Patch release via npm + GHCR
2. Update SECURITY.md with fix details
3. Tag release, verify GHCR multi-arch manifests
4. Notify users via GitHub Security Advisory

### 6. Post-mortem

Template:
- **What happened:** (timeline of events)
- **Root cause:** (what failed and why)
- **Impact:** (who was affected, for how long)
- **Fix:** (what was changed)
- **Prevention:** (what CI/test/process change prevents recurrence)

## Threat Scenarios

### Supply Chain

| # | Scenario | Severity | First Action |
|---|----------|----------|-------------|
| 1 | npm package compromise | P0 | `npm unpublish` + rotate NPM_TOKEN |
| 2 | Dependency CVE | P1 | `npm audit` + patch |
| 3 | Retroactive dependency compromise | P0 | `npm audit signatures` + rebuild |
| 4 | GitHub Action supply chain | P1 | Pin action SHA + audit workflow |

### Network / SSRF

| # | Scenario | Severity | First Action |
|---|----------|----------|-------------|
| 5 | SSRF bypass | P0 | Stop server + patch ssrf.mjs |
| 6 | Proxy fallback IP leak | P1 | Disable proxy + audit fallback path |
| 7 | DNS hijack of installer | P1 | Verify installer hashes + rotate |

### Data / Secrets

| # | Scenario | Severity | First Action |
|---|----------|----------|-------------|
| 8 | Secret in published package | P0 | `npm unpublish` + rotate secret |
| 9 | Cookie jar cross-user leakage | P1 | `PAGEHAUL_COOKIE_JAR_ENABLE=0` + patch |
| 10 | Session tampering | P3 | Verify session isolation |

### Runtime / Infrastructure

| # | Scenario | Severity | First Action |
|---|----------|----------|-------------|
| 11 | Docker base image compromise | P1 | Rebuild with pinned digest |
| 12 | Chromium 0-day | P1 | Update patchright + rebuild |
| 13 | Session exhaustion DoS | P2 | Tune PAGEHAUL_SESSION_MAX |
| 14 | Readability worker OOM | P2 | Check 10s timeout + memory limits |

### AI-Specific

| # | Scenario | Severity | First Action |
|---|----------|----------|-------------|
| 15 | MCP prompt injection via content | P0 | Audit content framing + DOMPurify |
| 16 | install-verified.sh non-blocking hash | P0 | Fix to abort on mismatch |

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

```
Automatically rotated by GitHub — no manual action needed.
Verify: podman login ghcr.io with new token after PAT rotation.
```

## Solo Maintainer Realistic Timelines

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

## Contact

- **Maintainer:** pandabuild (GitHub: @pagehaul-dev)
- **Security reports:** GitHub Security Advisories (private)
- **npm support:** support@npmjs.com (for unpublish emergencies)
