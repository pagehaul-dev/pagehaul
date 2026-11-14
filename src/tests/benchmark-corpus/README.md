# Adversarial Benchmark Corpus

This directory contains the adversarial benchmark corpus for pagehaul content extraction quality testing.

## Structure

```
benchmark-corpus/
├── sites.json           # Site definitions (50 sites × 10 archetypes)
├── fixtures/            # Raw HTML fixtures (GITIGNORED - never committed)
│   ├── documentation/
│   ├── blog-personal/
│   ├── ecommerce-product/
│   ├── forum-thread/
│   ├── spa-js-heavy/
│   ├── wiki-reference/
│   ├── api-docs/
│   ├── academic-paper/
│   ├── edge-cases/
│   └── video-media/
└── README.md            # This file
```

## Archetypes (10)

| Archetype | Description | Category IDs in urls-categories.json |
|-----------|-------------|--------------------------------------|
| documentation | Technical docs with code blocks, nav | documentation |
| blog-personal | Personal blogs, themes, comments | blog-personal |
| ecommerce-product | Product pages with schema.org/Product | ecommerce-product |
| forum-thread | Discussion threads, nested replies | forum-thread |
| spa-js-heavy | Client-side rendered apps | spa-js-heavy |
| wiki-reference | Wikipedia-style, tables, infoboxes | wiki-reference |
| api-docs | API reference, endpoint tables, code | api-docs |
| academic-paper | Research papers, citations, DOIs | academic-paper |
| edge-cases | Redirects, encoding, malformed HTML | edge-cases |
| video-media | Video pages, transcripts, embeds | video-media |

## Fixture Files

- **Never committed** (gitignored)
- Named: `${siteId}-${tier}.html` (e.g., `mdn-web-docs-ultralight.html`)
- Stored under `fixtures/${archetype}/`
- One HTML file per site per tier (4 tiers = 4 files per site)
- Immutable once committed — new snapshots go to new corpusVersion directory

## Building the Corpus

```bash
# Build all archetypes, all tiers
node scripts/build-benchmark-corpus.mjs --archetypes=all --tiers=all

# Resume from checkpoint
node scripts/build-benchmark-corpus.mjs --resume

# Specific archetypes/tiers
node scripts/build-benchmark-corpus.mjs --archetypes=documentation,blog-personal --tiers=ultralight,light
```

Options:
- `--archetypes`: comma-separated or "all"
- `--tiers`: comma-separated or "all" (ultralight, light, balanced, heavy)
- `--delay`: ms between requests (default 2000)
- `--resume`: continue from .corpus-checkpoint.json

## Golden Files

Ground-truth golden files go in `benchmark/golden/` (project root, managed by scoring.mjs):

```
benchmark/golden/${siteId}-${tier}.golden.json
```

Format (must match scoring.mjs exactly):
```json
{
  "version": 1,
  "hash": "sha256:...",
  "text": "sanitized golden text",
  "metadata": { "recallThreshold": 0.85, "archetype": "..." },
  "created": "ISO8601"
}
```

Golden files are **committed** — they are the ground truth for regression testing.

## Integrity Checks

- `sites.json` contains `fixtureHashes` per site per tier (SHA256 of raw HTML)
- `sites.json` contains `goldenHash` per site (SHA256 of sanitized golden text)
- Test loads verify both hashes on every run — tampering fails tests

## Running Tests

```bash
cd src && npm test -- tests/benchmark-corpus.test.mjs
```

## Checkpoint File

`.corpus-checkpoint.json` (gitignored) tracks build progress:
```json
{
  "corpusVersion": 1,
  "lastBatchIndex": 3,
  "completedSites": ["mdn-web-docs", ...],
  "failedSites": [{"id": "example", "error": "DNS_LOOKUP_FAILED", "tier": "ultralight"}],
  "currentBatch": ["site-a", "site-b", ...],
  "userAgent": "pagehaul-benchmark-corpus/1.0 (local audit; one-shot capture)"
}
```