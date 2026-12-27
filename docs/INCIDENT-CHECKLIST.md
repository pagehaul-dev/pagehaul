# Incident Response Quick-Reference Checklist

Print this page. Keep it next to your keyboard.

## P0 — Active Exploitation / Data Breach

### Immediate (0-4h)
- [ ] Stop affected service (`kill` server process)
- [ ] `npm unpublish pagehaul@<version>` (if within 72h)
- [ ] Rotate PAGEHAUL_API_KEY
- [ ] Rotate credentials if exposed (npm publish uses OIDC — no long-lived token)
- [ ] Rotate GitHub PAT
- [ ] Document: timestamp, symptoms, affected versions

### Communication (within 24h)
- [ ] Publish private GitHub Security Advisory
- [ ] Notify affected users (if known)
- [ ] File GitHub Security Advisory (private)

### Follow-up
- [ ] Patch release via npm + GHCR
- [ ] Add regression test
- [ ] Run full test suite
- [ ] Post-mortem within 1 week

---

## P1 — Confirmed Vulnerability / No Active Exploitation

### Immediate (0-24h)
- [ ] Prepare patch locally
- [ ] Rotate credentials if secret exposure
- [ ] Draft private GitHub Security Advisory
- [ ] `npm audit signatures` + `google/osv-scanner-action --config=src/osv-scanner.toml`

### Communication (as soon as possible)
- [ ] Publish private GitHub Security Advisory

### Follow-up (1 week)
- [ ] Patch release
- [ ] Update GHCR images
- [ ] Post-mortem within 2 weeks

---

## P2 — Potential Vulnerability / Needs Investigation

### Immediate (0-72h)
- [ ] Investigate at next available window
- [ ] Check if actively exploitable

### Follow-up (2 weeks)
- [ ] Patch if confirmed
- [ ] Document findings
- [ ] Add to next release

---

## P3 — Low-Risk / Hardening

### Next Release
- [ ] Open GitHub issue
- [ ] Address in next minor/major release
- [ ] No emergency communication needed

---

## Secret Rotation Quick Reference

| Secret | How to rotate |
|--------|--------------|
| PAGEHAUL_API_KEY | `openssl rand -hex 32` → update env |
| npm publish | OIDC (id-token: write) — no long-lived token |
| GitHub PAT | Settings → Developer settings → Revoke |
| GHCR token | Auto-rotated by GitHub |
