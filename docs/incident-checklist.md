# Incident Response Quick-Reference Checklist

Print this page. Keep it next to your keyboard.

## P0 — Active Exploitation / Data Breach

### Immediate (0-4h)
- [ ] Stop affected service (`kill` server process)
- [ ] `npm unpublish pagehaul@<version>` (if within 72h)
- [ ] Rotate PAGEHAUL_API_KEY
- [ ] Rotate npm publish token
- [ ] Rotate GitHub PAT
- [ ] Document: timestamp, symptoms, affected versions

### Communication (within 24h)
- [ ] Publish SECURITY.md advisory
- [ ] Notify affected users (if known)
- [ ] File GitHub Security Advisory (private)

### Follow-up (48-72h)
- [ ] Patch release via npm + GHCR
- [ ] Add regression test
- [ ] Run full test suite
- [ ] Post-mortem within 1 week

---

## P1 — Confirmed Vulnerability / No Active Exploitation

### Immediate (0-24h)
- [ ] Prepare patch locally
- [ ] Rotate credentials if secret exposure
- [ ] Draft SECURITY.md advisory
- [ ] `npm audit signatures` + `npm audit --audit-level=critical`

### Communication (within 48h)
- [ ] Publish SECURITY.md advisory
- [ ] Open GitHub issue labeled `security`

### Follow-up (1 week)
- [ ] Patch release
- [ ] Update GHCR images
- [ ] Post-mortem within 2 weeks

---

## P2 — Potential Vulnerability / Needs Investigation

### Immediate (0-72h)
- [ ] Open GitHub issue labeled `security`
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
| npm token | `npm token revoke <id>` → regenerate |
| GitHub PAT | Settings → Developer settings → Revoke |
| GHCR token | Auto-rotated by GitHub |
