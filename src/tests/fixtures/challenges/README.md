# Recorded challenge pages (live failures)

Provenance: real captures from the v3 real-world campaign (2026-09-10), recorded per
the stability-council prescription #3 — challenge HTML from live failures becomes
permanent unit-test data, replayed against `detectSoftBlock` / `assessFinalOutput`.

| Fixture | Shape | Campaign rows |
|---|---|---|
| `imdb-aws-waf.html` | AWS WAF JS challenge stub (`awsWafCookieDomainList`, `gokuProps`, `challenge-container`) — raw ultralight fetch, 1997 chars | imdb ×5 (chars=4, exit 0) |
| `old-reddit-network-security.html` | old.reddit "blocked by network security" block page — post-DOMPurify DOM as `--format=html` emits (what the gate actually scores), 989 chars | old.reddit ×1 (chars=353, exit 0) |

The new-reddit mweb3x interstitial is NOT recorded as a fixture: its shape (an
18K server-rendered shell with custom elements that Readability reduces to ~0)
is already caught by the outcome gate's length arm after the V3 fix — the
campaign's "Prove your humanity" 892-char variant is covered by the
`prove your humanity` vocabulary entry.
