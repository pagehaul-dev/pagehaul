// SPDX-License-Identifier: MIT
/**
 * Create Golden Files for Benchmark Corpus
 *
 * Processes all existing fixtures through the pagehaul pipeline
 * and saves them as golden files for regression testing.
 */

import { formatOutput } from "../src/lib/format.mjs";
import { saveGolden } from "../src/lib/scoring.mjs";
import { readFile, readdir } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(
  __dirname,
  "..",
  "src",
  "tests",
  "benchmark-corpus",
  "fixtures",
);

// Map of archetype -> siteId -> url (from sites.json)
const SITE_URLS = {
  documentation: {
    "mdn-web-docs": "https://developer.mozilla.org/en-US/docs/Web/HTML",
    "kubernetes-api-ref": "https://kubernetes.io/docs/reference/",
    "rust-stdlib": "https://doc.rust-lang.org/std/",
    "go-pkg-docs": "https://pkg.go.dev/",
    "python-pep": "https://peps.python.org/pep-0008/",
  },
  "blog-personal": {
    "ghost-cms-post": "https://ghost.org/changelog/",
    "substack-article": "https://substack.com/@example/post/example",
    "medium-paywalled": "https://medium.com/@example/example-article",
    "devto-series": "https://dev.to/example/series",
    "hashnode-blog": "https://example.hashnode.dev/example-post",
  },
  "ecommerce-product": {
    "shopify-product": "https://example.myshopify.com/products/example",
    "woocommerce-single": "https://example.com/product/example-product",
    "magento-configurable": "https://magento.example.com/configurable-product",
    "bigcommerce-variant": "https://store.example.com/variant-product",
    "custom-cart": "https://shop.example.com/cart",
  },
  "forum-thread": {
    "reddit-deep-thread":
      "https://www.reddit.com/r/example/comments/abc123/example_thread/",
    "hn-comment-tree": "https://news.ycombinator.com/item?id=12345678",
    "discourse-long": "https://meta.discourse.org/t/example-topic/12345",
    "stackoverflow-answers":
      "https://stackoverflow.com/questions/12345678/example-question",
    "github-discussion": "https://github.com/org/repo/discussions/123",
  },
  "spa-js-heavy": {
    "twitter-thread": "https://x.com/user/status/1234567890",
    "reddit-comments":
      "https://www.reddit.com/r/example/comments/abc123/example/",
    "youtube-comments": "https://www.youtube.com/watch?v=example",
    "linkedin-feed":
      "https://www.linkedin.com/feed/update/urn:li:activity:123456789",
    "x-spaces": "https://x.com/i/spaces/123456789",
  },
  "wiki-reference": {
    "wikipedia-comparison":
      "https://en.wikipedia.org/wiki/Comparison_of_programming_languages",
    "wiki-tables-deep":
      "https://en.wikipedia.org/wiki/List_of_HTTP_status_codes",
    "wiki-math-heavy": "https://en.wikipedia.org/wiki/Euler%27s_identity",
    "wiki-infobox": "https://en.wikipedia.org/wiki/Apple_Inc.",
    "wiki-disambig": "https://en.wikipedia.org/wiki/Java_(disambiguation)",
  },
  "api-docs": {
    "github-pr-files": "https://github.com/org/repo/pull/123/files",
    "gitlab-mr-diff": "https://gitlab.com/org/repo/-/merge_requests/123/diffs",
    "bitbucket-commits": "https://bitbucket.org/org/repo/commits",
    "gitea-branches": "https://gitea.example.com/org/repo/branches",
    "sourcehut-patches": "https://git.sr.ht/~user/repo/patches",
  },
  "academic-paper": {
    "arxiv-pdf": "https://arxiv.org/abs/2301.00001",
    "pubmed-abstract": "https://pubmed.ncbi.nlm.nih.gov/12345678/",
    "ieee-xplore": "https://ieeexplore.ieee.org/document/1234567",
    "acl-anthology": "https://aclanthology.org/2023.acl-long.1/",
    "nature-supplement": "https://www.nature.com/articles/s41586-023-00001-z",
  },
  "edge-cases": {
    "legacy-php": "http://example.com/legacy.php",
    "broken-encoding": "https://example.com/broken-encoding",
    "malformed-nesting": "https://example.com/malformed",
    "empty-body": "https://example.com/empty",
    "redirect-loop": "https://example.com/redirect-loop",
  },
  "video-media": {
    "youtube-watch": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "vimeo-player": "https://vimeo.com/123456789",
    "twitch-vod": "https://www.twitch.tv/videos/123456789",
    "bilibili-video": "https://www.bilibili.com/video/BV123456789",
    "peertube-instance":
      "https://peertube.example.com/videos/watch/12345678-1234-1234-1234-123456789012",
  },
};

// Recall thresholds from sites.json
const RECALL_THRESHOLDS = {
  documentation: 0.85,
  "blog-personal": 0.85,
  "ecommerce-product": 0.85,
  "forum-thread": 0.85,
  "spa-js-heavy": 0.75,
  "wiki-reference": 0.9,
  "api-docs": 0.85,
  "academic-paper": 0.9,
  "edge-cases": 0.8,
  "video-media": 0.75,
};

// Specific overrides for sites with different thresholds
const SITE_THRESHOLDS = {
  "medium-paywalled": 0.8,
  "twitter-thread": 0.75,
  "reddit-comments": 0.75,
  "youtube-comments": 0.75,
  "linkedin-feed": 0.75,
  "x-spaces": 0.75,
  "youtube-watch": 0.75,
  "vimeo-player": 0.75,
  "twitch-vod": 0.75,
  "bilibili-video": 0.75,
  "peertube-instance": 0.75,
  "legacy-php": 0.8,
  "broken-encoding": 0.8,
  "malformed-nesting": 0.8,
  "empty-body": 0.5,
  "redirect-loop": 0.8,
  "ieee-xplore": 0.85,
  "acl-anthology": 0.85,
  "nature-supplement": 0.85,
};

async function createGoldenFiles() {
  const archetypes = await readdir(FIXTURES_DIR).catch(() => []);
  let created = 0;
  let skipped = 0;
  let errors = 0;

  for (const archetype of archetypes) {
    const archetypeDir = join(FIXTURES_DIR, archetype);
    const files = await readdir(archetypeDir).catch(() => []);

    // Group by siteId
    const siteMap = new Map();
    for (const file of files) {
      if (!file.endsWith(".html")) continue;
      const match = file.match(
        /^(.+)-(ultralight|light|balanced|heavy)\.html$/,
      );
      if (match) {
        const [, siteId, tier] = match;
        if (!siteMap.has(siteId)) siteMap.set(siteId, []);
        siteMap.get(siteId).push({ tier, filename: file });
      }
    }

    for (const [siteId, tiers] of siteMap) {
      const url = SITE_URLS[archetype]?.[siteId];
      if (!url) {
        console.log(`[skip] ${archetype}/${siteId}: no URL mapping found`);
        skipped++;
        continue;
      }

      const threshold =
        SITE_THRESHOLDS[siteId] || RECALL_THRESHOLDS[archetype] || 0.85;

      for (const { tier, filename } of tiers) {
        const fixturePath = join(archetypeDir, filename);
        try {
          const fixture = await readFile(fixturePath, "utf8");

          if (fixture.trim().length === 0) {
            console.log(`[skip] ${archetype}/${siteId}@${tier}: empty fixture`);
            skipped++;
            continue;
          }

          const result = await formatOutput(fixture, url, "markdown", {
            scrapeMeta: { tier, waf: false, elapsed: 0 },
          });

          await saveGolden(siteId, tier, result, {
            recallThreshold: threshold,
            archetype,
          });

          console.log(
            `[created] ${archetype}/${siteId}@${tier} (threshold: ${threshold})`,
          );
          created++;
        } catch (err) {
          console.error(
            `[error] ${archetype}/${siteId}@${tier}: ${err.message}`,
          );
          errors++;
        }
      }
    }
  }

  console.log(
    `\nSummary: ${created} created, ${skipped} skipped, ${errors} errors`,
  );
}

createGoldenFiles().catch(console.error);
