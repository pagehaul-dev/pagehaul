// SPDX-License-Identifier: MIT
// ─── CLI CRAWL MODE ───────────────────────────────────────────────────────────
// Extracted from cli-handlers.mjs (Task 8 decomposition).
// Acyclic: imports only leaf modules (ssrf, format, cli-utils, errors); crawl.mjs
// and crawl-checkpoint.mjs are loaded lazily inside runCrawl, matching the original.

import * as fs from 'node:fs';
import { validateUrl, redactUrl, stripBidiFromResult, validatePath } from './ssrf.mjs';
import { formatOutput } from './format.mjs';
import { log, logError, formatCliError, sanitizeControlChars } from './cli-utils.mjs';
import { PagehaulError, SSRF_BLOCKED } from './errors.mjs';

/**
 * Run BFS crawl mode — streams JSONL results to stdout.
 * @param {Object} merged - Merged config+CLI args
 */
async function runCrawl(merged) {
  // Security: validate seed URL before crawling — prevents SSRF via --crawl
  if (!(await validateUrl(merged.url))) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `Crawl seed URL blocked by SSRF protection — ${redactUrl(merged.url)}`,
    );
  }
  const { crawl, normalizeCrawlParams } = await import('./crawl.mjs');
  const { createCheckpointPath, hasCheckpoint } = await import('./crawl-checkpoint.mjs');
  const { depth, maxPages, delay, throttle, maxConcurrent, checkRobots } = normalizeCrawlParams(
    {
      depth: merged['crawl-depth'],
      maxPages: merged['crawl-max-pages'],
      delay: merged.delay,
      throttle: merged.throttle,
      'max-concurrent': merged['max-concurrent'],
      'no-check-robots': merged['no-check-robots'],
    },
    { maxPagesCap: 200 },
  );

  // Checkpoint options
  const checkpoint = !!merged.checkpoint || !!merged['checkpoint-path'];
  let checkpointPath = merged['checkpoint-path'] || null;
  // SEC-AUDIT: validate checkpoint-path against traversal (MED-7)
  if (checkpointPath) checkpointPath = validatePath(checkpointPath);
  let checkpointInterval = parseInt(merged['checkpoint-interval'] || '10', 10);
  if (isNaN(checkpointInterval) || checkpointInterval < 1) checkpointInterval = 10;

  // Generate deterministic checkpoint path if checkpoint enabled and no explicit path
  if (checkpoint && !checkpointPath) {
    checkpointPath = createCheckpointPath(merged.url);
  }

  log(`[crawl] maxDepth=${depth}, maxPages=${maxPages}, seed=${redactUrl(merged.url)}`);
  if (checkpoint) log(`[crawl] checkpoint enabled — ${checkpointPath}`);

  // --out: tee the JSONL stream to one file. Crawl's output unit is a LINE (the
  // process.stdout.write below), so append-only is the 1:1 mapping. Batch writes one
  // file per URL into a directory; applying that here would manufacture 200 filenames
  // for a 200-page crawl. `out` was accepted by KNOWN_FLAGS and taught by two recipes
  // but never read on this path, so it silently wrote nothing and exited 0.
  const outPath = merged.out ? validatePath(merged.out) : null;
  // why keyed on hasCheckpoint: loadCheckpoint restores visited/results but never
  // re-yields them, so a resumed run emits ONLY new pages — truncating there would
  // destroy the previous run's lines.
  const resuming = !!(checkpoint && checkpointPath && hasCheckpoint(checkpointPath));
  if (outPath) {
    if (!resuming) fs.writeFileSync(outPath, '');
    log(`[crawl] saving to ${outPath}`);
  }

  try {
    for await (const result of crawl(merged.url, {
      maxDepth: depth,
      maxPages,
      delay,
      checkRobots,
      log,
      checkpoint,
      checkpointPath,
      checkpointInterval,
      // SEC-AUDIT: validate tier-hint path against traversal (MED-7)
      tierHintFile: merged['tier-hint'] ? validatePath(merged['tier-hint']) : null,
      tier: merged.tier || 'auto',
      throttle,
      maxConcurrent,
      // why: crawl() normalizes both, but runCrawl never handed them over — `--timeout`
      // left a hung target alive for the whole crawl, and `--proxy` sent every page from
      // the real IP. Both flags are in crawl's advertised set.
      timeout: merged.timeout,
      proxy: merged.proxy,
    })) {
      // SEC: strip raw HTML from output — matches serve-handlers.mjs:379
      const { html: _html, ...output } = result; // eslint-disable-line no-unused-vars
      // SEC: strip bidi override chars AND neutralize ANSI/C1 control chars from
      // every string that reaches stdout, so an adversarial page cannot inject
      // terminal escape sequences into crawl JSONL (item 1) — shared via item 4.
      stripBidiFromResult(output);
      output.url = sanitizeControlChars(output.url);
      if (Array.isArray(output.links)) {
        output.links = output.links.map((link) => {
          if (typeof link === 'string') return sanitizeControlChars(link);
          if (link && typeof link === 'object') {
            if (typeof link.text === 'string') link.text = sanitizeControlChars(link.text);
            if (typeof link.href === 'string') link.href = sanitizeControlChars(link.href);
          }
          return link;
        });
      }
      // why: apply formatOutput when --format is explicitly set (not default)
      // Preserves raw `html` field for backward compat; adds `content` field with formatted output.
      if (merged.format && merged.format !== 'html' && merged.format !== 'jsonl') {
        output.content = await formatOutput(result.html, result.url, merged.format, {
          selector: merged.selector,
          showMetadata: merged.metadata,
        });
      }
      const line = JSON.stringify(output) + '\n';
      process.stdout.write(line);
      // Append per line, never buffer: a mid-crawl fs throw lands in the catch below
      // and stops the crawl, so everything already yielded must already be on disk.
      if (outPath) fs.appendFileSync(outPath, line);
    }
    // H6: only delete checkpoint if --checkpoint-cleanup is set (default: keep for resume)
    if (
      merged['checkpoint-cleanup'] &&
      checkpoint &&
      checkpointPath &&
      hasCheckpoint(checkpointPath)
    ) {
      fs.unlinkSync(checkpointPath);
      log(`[crawl] checkpoint cleaned up: ${checkpointPath}`);
    }
  } catch (err) {
    logError(`[crawl] ${formatCliError(err)}`);
    process.exitCode = 1;
  }
}

export { runCrawl };
