# Token-savings corpus

Fixed sample used to produce the token-savings figure in the root `README.md`.
Captured **2026-10-03**. Five pages, 1,610,326 chars of raw HTML.

## The HTML is deliberately NOT committed

These are real pages from Wikipedia (CC BY-SA 4.0), MDN (CC BY-SA 2.5),
nodejs.org (MIT) and docs.python.org (PSF). Vendoring 1.6 MB of them would put
copyleft-licensed third-party content inside an MIT-licensed repository — the
same class of defect Task 26 removed when it deleted the 16k-domain blocklist
(`5a6b346`). The capture is one command, so committing the bytes buys nothing.

## Capture

```bash
mkdir -p /tmp/pagehaul-corpus && cd /tmp/pagehaul-corpus
UA='pagehaul-benchmark-corpus/1.0 (local audit; one-shot capture)'
curl -sSL -A "$UA" -o wikipedia-webscraping.html       'https://en.wikipedia.org/wiki/Web_scraping'
curl -sSL -A "$UA" -o wikipedia-transformermodel.html 'https://en.wikipedia.org/wiki/Transformer_(deep_learning_architecture)'
curl -sSL -A "$UA" -o nodejs-doc.html                  'https://nodejs.org/docs/latest-v24.x/api/https.html'
curl -sSL -A "$UA" -o python-doc.html                  'https://docs.python.org/3/library/asyncio.html'
curl -sSL -A "$UA" -o mdn-fetch.html                   'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch'
```

Expected sha256 (these pin the capture; live pages change, so a mismatch means
re-run the measurement rather than trusting the numbers below):

| File | sha256 |
|---|---|
| `mdn-fetch.html` | `ea104fa14e92f00546bd3a0334014b613a92d9aa36b59922d60b2e8f68335bd1` |
| `nodejs-doc.html` | `e47165829327290ba7b11b2a4a33dc871539a8d10ae2699e8eb48f24d3d4fc19` |
| `python-doc.html` | `119948b21fc0b4cb9a00f1e6b24645f4d301f821c82f2c1622fca8f07e6d1021` |
| `wikipedia-transformermodel.html` | `1fc843bcd5619e310d144aee82b6591f84a3461d8b6869ef11ef440737534603` |
| `wikipedia-webscraping.html` | `5449f54fd9ac9ae652e8752a8bdf4390ba86b6b2622c47e152a350b497a8f632` |

## Measure

Ad-blocking must be OFF — it is the default since `5a6b346`, and no
`PAGEHAUL_BLOCKLIST_FILE` is set, so this is what a default install does.

```bash
node benchmark/token-savings.mjs \
  --html=/tmp/pagehaul-corpus/python-doc.html \
  --html=/tmp/pagehaul-corpus/nodejs-doc.html \
  --html=/tmp/pagehaul-corpus/mdn-fetch.html \
  --html=/tmp/pagehaul-corpus/wikipedia-webscraping.html \
  --html=/tmp/pagehaul-corpus/wikipedia-transformermodel.html
```

## Measured — 2026-10-03, Node v25.0.0, tokens ≈ chars ÷ 4

| Format | Range | Median | Per page |
|---|---|---|---|
| citation | **65-82%** | **73%** | 65, 72, 73, 81, 82 |
| markdown | 69-82% | 72% | 69, 71, 72, 80, 82 |
| cleaned HTML | 28-77% | 45% | 28, 39, 45, 58, 77 |
| json | 39-70% | 65% | 39, 39, 65, 70, 70 |

The README quotes the **citation** row, which is the format it names. The
`cleaned HTML` spread is wide because cheerio strips structure without
Readability's content-density scoring — it is not a pagehaul format users pick
for token economy.

`src/tests/shipped-docs-parity.test.mjs` asserts the README's range and median
against this table, so a stale claim fails the suite rather than shipping.

## Why this replaced "58-71%, median ~65% (citation + Readability + ad-blocklist)"

Committed `df8119b` (2026-08-31), one month before `5a6b346` removed the
blocklist. The parenthetical named ad-blocking as a third contributor to the
saving; after `5a6b346` ad-blocking is off unless an operator supplies a hosts
file, so the figure credited a component a default install never runs.