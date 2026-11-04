// SPDX-License-Identifier: MIT
// ─── CRAWL FRONTIER MANAGEMENT ───────────────────────────────────────────────────
// Priority frontier (binary max-heap) with URL scoring for best-first crawl.
// Extracted from crawl.mjs per Ponytail decomposition (Task 8).

import { getCheerio } from './lazy-deps.mjs';

/**
 * Normalize URL for dedup: strip fragment, trailing slash, lowercase hostname.
 * @param {string} url - URL to normalize
 * @returns {string} Normalized URL
 */
export function norm(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    return u.href.replace(/\/$/, '');
  } catch {
    return url.replace(/#.*$/, '').replace(/\/$/, '');
  }
}

/**
 * Score a URL for crawl priority (0–1). Higher = crawl sooner.
 * Signals: keyword relevance (40%), path depth (30%), domain authority (30%).
 * @param {string} url - Candidate URL
 * @param {string} seedHost - Seed URL hostname
 * @param {string} seedPath - Seed URL pathname for keyword extraction
 * @returns {number} Score 0–1
 */
export function scoreUrl(url, seedHost, seedPath) {
  try {
    const u = new URL(url);

    // Signal 1: keyword overlap (0–1) — shared path segments with seed
    const seedTerms = seedPath
      .replace(/\/+$/, '')
      .split('/')
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    const urlTerms = u.pathname
      .replace(/\/+$/, '')
      .split('/')
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    let keywordScore = 0;
    if (seedTerms.length > 0) {
      let matches = 0;
      for (const t of urlTerms) if (seedTerms.includes(t)) matches++;
      keywordScore = matches / seedTerms.length;
    }

    // Signal 2: path depth (0–1) — shorter = higher priority
    const depth = urlTerms.length;
    const depthScore = depth === 0 ? 1 : Math.max(0, 1 - depth / 8);

    // Signal 3: domain authority (0–1) — seed domain > subdomain > other
    const host = u.hostname.toLowerCase();
    let domainScore;
    if (host === seedHost) {
      domainScore = 1;
    } else if (host.endsWith('.' + seedHost)) {
      domainScore = 0.7;
    } else {
      domainScore = 0.2;
    }

    return keywordScore * 0.4 + depthScore * 0.3 + domainScore * 0.3;
  } catch {
    return 0;
  }
}

/**
 * Parse HTML and extract unique same-domain links.
 * @param {string} html - Raw HTML to parse
 * @param {string} url - Base URL for resolving relative links
 * @param {boolean} sameDomain - Filter to same hostname as seed
 * @param {string} seedHost - Seed hostname for same-domain check
 * @returns {string[]} Unique resolved URLs
 */
export function extractLinks(html, url, sameDomain, seedHost) {
  const $ = getCheerio().load(html);
  const links = [];
  const linkSet = new Set();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    let resolved;
    try {
      resolved = new URL(href, url).href;
    } catch {
      return; // Invalid URL, skip
    }
    // Protocol filter
    if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) return;
    // Same domain
    if (sameDomain && new URL(resolved).hostname !== seedHost) return;
    // Dedup within this page
    const n = norm(resolved);
    if (linkSet.has(n)) return;
    linkSet.add(n);
    links.push(resolved);
  });

  return links;
}

// ─── Inline Binary Max-Heap (score priority) ─────────────────────────────────
// why: O(n log n) instead of O(n²) sort+shift. No new dependency — heap-js rejected per project rule.
// Parent of i: floor((i-1)/2). Children: 2i+1, 2i+2. Max-heap by .score.

/**
 * Push node onto max-heap by score.
 * @param {Array<{url: string, depth: number, score: number, retries?: number}>} heap - Heap array
 * @param {{url: string, depth: number, score: number, retries?: number}} node - Node to insert
 */
export function heapPush(heap, node) {
  heap.push(node);
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p].score >= heap[i].score) break;
    [heap[p], heap[i]] = [heap[i], heap[p]];
    i = p;
  }
}

/**
 * Pop highest-score node from max-heap.
 * @param {Array<{url: string, depth: number, score: number, retries?: number}>} heap - Heap array
 * @returns {{url: string, depth: number, score: number, retries?: number}|undefined} Popped node
 */
export function heapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      let best = i;
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      if (l < heap.length && heap[l].score > heap[best].score) best = l;
      if (r < heap.length && heap[r].score > heap[best].score) best = r;
      if (best === i) break;
      [heap[i], heap[best]] = [heap[best], heap[i]];
      i = best;
    }
  }
  return top;
}
