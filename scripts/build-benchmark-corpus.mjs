// SPDX-License-Identifier: MIT
/**
 * Adversarial Benchmark Corpus Builder
 *
 * Fetches 50 sites across 10 archetypes at 4 tiers (ultralight, light, balanced, heavy).
 * Batches of 5 with checkpointing, RSS guard at 2.2GB, uses validateUrl from ssrf.mjs.
 *
 * Usage:
 *   node scripts/build-benchmark-corpus.mjs --archetypes=all --tiers=all
 *   node scripts/build-benchmark-corpus.mjs --archetypes=documentation,blog-personal --tiers=ultralight,light
 *   node scripts/build-benchmark-corpus.mjs --resume
 */

import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { validateUrl, redactUrl, clearDnsCache } from "../src/lib/ssrf.mjs";
import { scrapeUrl } from "../src/lib/scrape.mjs";
import { TIER_ORDER } from "../src/lib/constants.mjs";
import { createHash } from "node:crypto";
import { setVerbosity } from "../src/lib/cli-utils.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const SITES_JSON = resolve(
  PROJECT_ROOT,
  "src/tests/benchmark-corpus/sites.json",
);
const FIXTURES_DIR = resolve(
  PROJECT_ROOT,
  "src/tests/benchmark-corpus/fixtures",
);
const CHECKPOINT_FILE = resolve(PROJECT_ROOT, ".corpus-checkpoint.json");
const USER_AGENT =
  "pagehaul-benchmark-corpus/1.0 (local audit; one-shot capture)";

const TIERS = ["ultralight", "light", "balanced", "heavy"];
const BATCH_SIZE = 5;
const DELAY_MS = 2000;
const RSS_GUARD_MB = 2200; // 2.2GB RSS guard

let verbosity = 0;

function log(level, ...args) {
  if (level <= verbosity) {
    console.error(
      `[${level === 1 ? "info" : level === 2 ? "debug" : "warn"}]`,
      ...args,
    );
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  const result = {
    archetypes: [],
    tiers: [],
    delay: DELAY_MS,
    resume: false,
    help: false,
  };

  for (const arg of args) {
    if (arg === "--help" || arg === "-h") {
      result.help = true;
    } else if (arg.startsWith("--archetypes=")) {
      result.archetypes = arg
        .slice("--archetypes=".length)
        .split(",")
        .map((s) => s.trim());
    } else if (arg.startsWith("--tiers=")) {
      result.tiers = arg
        .slice("--tiers=".length)
        .split(",")
        .map((s) => s.trim());
    } else if (arg.startsWith("--delay=")) {
      result.delay = parseInt(arg.slice("--delay=".length), 10);
    } else if (arg === "--resume") {
      result.resume = true;
    } else if (arg.startsWith("-v")) {
      verbosity = arg.length - 1; // -v, -vv, -vvv
    }
  }

  return result;
}

function printHelp() {
  console.log(`
Adversarial Benchmark Corpus Builder

Usage:
  node scripts/build-benchmark-corpus.mjs [options]

Options:
  --archetypes=<list>   Comma-separated archetypes or "all" (default: all)
  --tiers=<list>        Comma-separated tiers or "all" (default: all)
  --delay=<ms>          Delay between requests in ms (default: 2000)
  --resume              Resume from checkpoint file
  -v, -vv, -vvv         Verbosity level
  --help, -h            Show this help

Archetypes: documentation, blog-personal, ecommerce-product, forum-thread,
            spa-js-heavy, wiki-reference, api-docs, academic-paper,
            edge-cases, video-media

Tiers: ultralight, light, balanced, heavy

Examples:
  node scripts/build-benchmark-corpus.mjs --archetypes=all --tiers=all
  node scripts/build-benchmark-corpus.mjs --archetypes=documentation,blog-personal --tiers=ultralight,light
  node scripts/build-benchmark-corpus.mjs --resume
`);
}

async function loadSites() {
  const content = await readFile(SITES_JSON, "utf8");
  // Strip SPDX comment if present
  const jsonContent = content.replace(/^\/\/.*\n/, "");
  return JSON.parse(jsonContent);
}

async function loadCheckpoint() {
  try {
    const content = await readFile(CHECKPOINT_FILE, "utf8");
    return JSON.parse(content);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function saveCheckpoint(checkpoint) {
  await writeFile(CHECKPOINT_FILE, JSON.stringify(checkpoint, null, 2), "utf8");
}

async function ensureFixtureDir(archetype) {
  const dir = join(FIXTURES_DIR, archetype);
  await mkdir(dir, { recursive: true });
  return dir;
}

function getFixturePath(archetype, siteId, tier) {
  return join(FIXTURES_DIR, archetype, `${siteId}-${tier}.html`);
}

function getRssMB() {
  const usage = process.memoryUsage();
  return Math.round(usage.rss / 1024 / 1024);
}

function computeHash(content) {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

async function fetchSite(site, tier, delayMs) {
  const { id, url, archetype, tierHints } = site;

  // Determine tier hint for this domain
  const domain = new URL(url).hostname;
  const hint = tierHints?.[domain] || tier;

  // Validate URL via SSRF protection
  if (!(await validateUrl(url))) {
    throw new Error(`SSRF validation failed for ${redactUrl(url)}`);
  }

  log(1, `Fetching ${id} (${archetype}) at ${tier} tier...`);

  // Add delay between requests
  if (delayMs > 0) {
    await new Promise((r) => setTimeout(r, delayMs));
  }

  // Use pagehaul's scrapeUrl to fetch with proper tier
  const result = await scrapeUrl(url, tier, "html", {
    proxy: process.env.HTTP_PROXY || process.env.HTTPS_PROXY,
    skipThrottle: true,
    timeout: tier === "ultralight" ? 10000 : tier === "light" ? 8000 : 30000,
  });

  // Save fixture
  const fixturePath = getFixturePath(archetype, id, tier);
  await writeFile(fixturePath, result.content, "utf8");

  // Compute and return hash
  const hash = computeHash(result.content);
  log(1, `  Saved fixture: ${fixturePath} (${hash})`);

  return {
    content: result.content,
    hash,
    tier,
    elapsed: result.elapsed,
    contentLength: result.contentLength,
  };
}

async function processBatch(sites, tiers, checkpoint, delayMs) {
  const results = { completed: [], failed: [] };

  for (const site of sites) {
    const siteId = site.id;

    // Skip if already completed in checkpoint
    if (checkpoint.completedSites?.includes(siteId)) {
      log(1, `Skipping ${siteId} (already in checkpoint)`);
      results.completed.push(siteId);
      continue;
    }

    // Check RSS guard
    const rss = getRssMB();
    if (rss > RSS_GUARD_MB) {
      throw new Error(
        `RSS guard triggered: ${rss}MB > ${RSS_GUARD_MB}MB. Stopping to prevent OOM.`,
      );
    }

    log(1, `Processing ${siteId} (RSS: ${rss}MB)`);

    const siteResults = { id: siteId, archetype: site.archetype, tiers: {} };
    let siteFailed = false;

    for (const tier of tiers) {
      try {
        const result = await fetchSite(site, tier, delayMs);
        siteResults.tiers[tier] = result;

        // Update site entry in sites.json with fixture hash
        site.fixtureHashes = site.fixtureHashes || {};
        site.fixtureHashes[tier] = result.hash;
      } catch (err) {
        log(0, `FAILED ${siteId} at ${tier}: ${err.message}`);
        siteFailed = true;
        results.failed.push({ id: siteId, error: err.message, tier });
        siteResults.tiers[tier] = { error: err.message };
      }
    }

    if (!siteFailed) {
      results.completed.push(siteId);
      checkpoint.completedSites.push(siteId);
    }

    // Save checkpoint after each site
    await saveCheckpoint(checkpoint);

    // Clear DNS cache periodically
    clearDnsCache();
  }

  return results;
}

async function main() {
  const args = parseArgs();

  if (args.help) {
    printHelp();
    process.exit(0);
  }

  setVerbosity(verbosity > 0 ? "debug" : "info");

  // Determine archetypes to process
  let archetypes = args.archetypes;
  if (archetypes.length === 0 || archetypes.includes("all")) {
    const sitesData = await loadSites();
    archetypes = sitesData.archetypes;
  }

  // Determine tiers to process
  let tiers = args.tiers;
  if (tiers.length === 0 || tiers.includes("all")) {
    tiers = TIERS;
  }

  // Validate tiers
  for (const tier of tiers) {
    if (!TIERS.includes(tier)) {
      throw new Error(`Invalid tier: ${tier}. Valid: ${TIERS.join(", ")}`);
    }
  }

  log(1, `Building corpus for archetypes: ${archetypes.join(", ")}`);
  log(1, `Tiers: ${tiers.join(", ")}`);
  log(1, `Batch size: ${BATCH_SIZE}, Delay: ${args.delay}ms`);

  // Load sites
  const sitesData = await loadSites();
  const allSites = sitesData.sites.filter((s) =>
    archetypes.includes(s.archetype),
  );

  log(1, `Total sites to process: ${allSites.length}`);

  // Load or create checkpoint
  let checkpoint = await loadCheckpoint();
  if (!checkpoint || args.resume === false) {
    checkpoint = {
      corpusVersion: sitesData.corpusVersion,
      lastBatchIndex: -1,
      completedSites: [],
      failedSites: [],
      currentBatch: [],
      userAgent: USER_AGENT,
    };
  } else {
    log(
      1,
      `Resuming from checkpoint: ${checkpoint.completedSites.length} completed, ${checkpoint.failedSites.length} failed`,
    );
  }

  // Ensure fixture directories exist
  for (const archetype of archetypes) {
    await ensureFixtureDir(archetype);
  }

  // Process in batches
  for (
    let batchIndex = 0;
    batchIndex < Math.ceil(allSites.length / BATCH_SIZE);
    batchIndex++
  ) {
    // Skip completed batches
    if (batchIndex <= (checkpoint.lastBatchIndex || -1)) {
      log(1, `Skipping batch ${batchIndex} (already completed)`);
      continue;
    }

    const batchStart = batchIndex * BATCH_SIZE;
    const batchEnd = Math.min(batchStart + BATCH_SIZE, allSites.length);
    const batch = allSites.slice(batchStart, batchEnd);

    checkpoint.currentBatch = batch.map((s) => s.id);
    checkpoint.lastBatchIndex = batchIndex;
    await saveCheckpoint(checkpoint);

    log(
      1,
      `\n=== Batch ${batchIndex + 1}/${Math.ceil(allSites.length / BATCH_SIZE)} (sites ${batchStart + 1}-${batchEnd}) ===`,
    );

    const results = await processBatch(batch, tiers, checkpoint, args.delay);

    log(
      1,
      `Batch ${batchIndex + 1} complete: ${results.completed.length} ok, ${results.failed.length} failed`,
    );
  }

  // Final checkpoint
  checkpoint.currentBatch = [];
  await saveCheckpoint(checkpoint);

  // Update sites.json with all collected hashes
  const updatedSitesData = await loadSites();
  for (const site of updatedSitesData.sites) {
    if (site.fixtureHashes) {
      // Already updated during fetch
    }
  }
  await writeFile(
    SITES_JSON,
    JSON.stringify(updatedSitesData, null, 2),
    "utf8",
  );

  // Summary
  const finalCheckpoint = await loadCheckpoint();
  log(1, "\n=== CORPUS BUILD COMPLETE ===");
  log(1, `Completed: ${finalCheckpoint.completedSites.length}`);
  log(1, `Failed: ${finalCheckpoint.failedSites.length}`);

  if (finalCheckpoint.failedSites.length > 0) {
    log(0, "Failed sites:");
    for (const f of finalCheckpoint.failedSites) {
      log(0, `  ${f.id} (${f.tier}): ${f.error}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[fatal]", err.message);
  process.exit(1);
});
