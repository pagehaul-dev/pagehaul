# Releasing pagehaul

## How releases are made

pagehaul releases are automated with [release-please](https://github.com/googleapis/release-please). When Conventional Commits (`feat:`, `fix:`, `docs:`, …) land on `main`, release-please opens a release PR with version bumps and `src/CHANGELOG.md` updates. Merging that PR starts the release gate; nothing is published unless the gate passes.

See CONTRIBUTING.md ("Release Process") for the maintainer-facing gate details, including the GitHub settings that must be flipped before the first publish (`NPM_TOKEN`, release environment reviewers, branch protection, package visibility, private vulnerability reporting).

## Versioning

pagehaul follows [SemVer](https://semver.org/). It is currently pre-1.0 (0.2.x): while the major version is 0, minor bumps (0.2 → 0.3) may include breaking changes. Breaking changes go through a one-minor-version deprecation cycle — deprecated in X, removed no earlier than X+2 — with a migration note in `src/CHANGELOG.md` and an upgrade section in `docs/UPGRADING.md`. Patch releases (0.2.x) never remove anything.

See docs/COMPATIBILITY.md for the full stability policy (what is covered, what is internal, the 1.0+ promise).

## What ships

- **npm package** (`pagehaul`) — pure Node.js, no Python or other non-Node runtime. Install with `npm install -g pagehaul` or `npx -y pagehaul`. The publishable tree is `src/`.
- **Docker images** — `ghcr.io/pagehaul-dev/pagehaul` (lite HTTP-only and full browser variants; multi-arch linux/amd64 + arm64; multi-stage, non-root user, 2 GB memory limit).
- **Release notes** — published on GitHub Releases; changelog entries live in `src/CHANGELOG.md` (maintained by release-please; no manual edits).

## Release gate

`release-gate.yml` runs before anything is published:

1. **ci-green** — `ci.yml` green for the merge commit (full test suite on all platforms, lint + format, Docker build + Trivy scan, CodeQL, Gitleaks/secret scan).
2. **release-gate-check** — `scripts/release-gate-check.mjs` (10 release-specific checks: version sync, `VERSION` constant sync, `npm pack --dry-run`, license compatibility, lockfile integrity, dangerous-pattern scan, security tests, CHANGELOG entry, action pin entropy, benchmark regression).
3. **benchmark-regression** — `benchmark/run-quality-gate.mjs --ci`; fails if any archetype regresses beyond 2%.

Any failure blocks publication and is reported in the run summary.

## For consumers

- Breaking changes are announced under `### Deprecated` headings in `src/CHANGELOG.md` at least one minor version before removal.
- Upgrade path: `docs/UPGRADING.md`.
- Supported versions and security policy: `SECURITY.md`.
- Error code reference: `docs/ERROR-CODES.md`.
