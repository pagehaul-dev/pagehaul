// SPDX-License-Identifier: MIT
// Type declarations for pagehaul — auto-generated from source signatures.

// ─── COMMON TYPES ──────────────────────────────────────────────────────────

export type Tier = 'ultralight' | 'light' | 'balanced' | 'heavy' | 'auto';
export type Format = 'markdown' | 'html' | 'json' | 'citation' | 'jsonl';

// ─── CRAWL TYPES ────────────────────────────────────────────────────────────

export interface CrawlOptions {
  /** Maximum link-follow depth. Default: 2 */
  maxDepth?: number;
  /** Maximum pages to fetch. Default: 50 */
  maxPages?: number;
  /** Delay between requests in ms. Default: 1000 */
  delay?: number;
  /** Stay on same hostname as seed. Default: true */
  sameDomain?: boolean;
  /** Respect robots.txt. Default: false */
  checkRobots?: boolean;
  /** Logger function (msg: string) => void */
  log?: (msg: string) => void;
  /** Enable checkpoint saves during crawl. Default: false */
  checkpoint?: boolean;
  /** Explicit checkpoint file path */
  checkpointPath?: string;
  /** Save checkpoint every N pages. Default: 10 */
  checkpointInterval?: number;
  /** Domain → tier name mapping (e.g. { "example.com": "ultralight" }) */
  tierHint?: Record<string, string>;
  /** Path to a JSON file containing tier hints */
  tierHintFile?: string;
  /** Per-domain throttle delay in ms */
  throttle?: number;
  /** Max concurrent fetches when throttling. Default: 3 */
  maxConcurrent?: number;
}

export interface CrawlResult {
  /** Page URL */
  url: string;
  /** Raw HTML content (truncated to 500KB) */
  html: string;
  /** Depth from seed URL (0 = seed) */
  depth: number;
  /** Discovered same-domain links */
  links: string[];
  /** `html` was cut at 500KB and is not the whole page */
  truncated?: boolean;
}

// ─── SCRAPE ─────────────────────────────────────────────────────────────────

export interface WafResult {
  detected: boolean;
  vendor: string | null;
  confidence: number;
  evidence: string[];
}

export interface ScrapeResult {
  /** Formatted content string (markdown, html, json, citation, or jsonl) */
  content: string;
  /** Tier used for this scrape */
  tier: string;
  /** WAF detection result */
  waf: WafResult;
  /** Output format used */
  format: string;
  /** Raw HTML content length before formatting */
  contentLength: number;
  /** Total elapsed time in ms */
  elapsed: number;
  /** Captured XHR/fetch responses (only when captureXhr is set) */
  xhr?: Array<Record<string, unknown>>;
  /** Extraction fell back to cheerio after the Readability worker failed */
  degraded?: boolean;
  /** The source exceeded 1MB and `content` is the extracted prefix, not the whole page */
  truncated?: boolean;
}

export interface ScrapeOpts {
  /** CSS selector to extract specific content */
  selector?: string;
  /** Proxy URL override */
  proxy?: string;
  /** Capture XHR/fetch responses during browser scrape */
  captureXhr?: boolean;
}

/**
 * Scrape a URL through the tier engine and return formatted content.
 * Used by HTTP handler, MCP server, and programmatic API.
 * @param url - URL to scrape (must pass SSRF validation)
 * @param tier - Tier to use: 'ultralight' | 'light' | 'balanced' | 'heavy' | 'auto'
 * @param format - Output format: 'markdown' | 'html' | 'json' | 'citation' | 'jsonl'
 * @param opts - Additional options
 */
export function scrapeUrl(
  url: string,
  tier: Tier,
  format: Format,
  opts?: ScrapeOpts,
): Promise<ScrapeResult>;

// ─── CRAWL ──────────────────────────────────────────────────────────────────

/**
 * Crawl a seed URL and yield pages as they are fetched.
 * Uses best-first search with priority scoring (keyword overlap, depth, domain authority).
 */
export function crawl(
  seedUrl: string,
  opts?: CrawlOptions,
): AsyncGenerator<CrawlResult>;

export interface NormalizeCrawlParamsResult {
  depth: number;
  maxPages: number;
  delay: number;
}

/**
 * Normalize and clamp crawl parameters with NaN/negative guards.
 * @param raw - raw params { depth, maxPages, delay }
 * @param caps - { maxDepthCap, maxPagesCap, minDelay }
 */
export function normalizeCrawlParams(
  raw?: Record<string, unknown>,
  caps?: { maxDepthCap?: number; maxPagesCap?: number; minDelay?: number },
): NormalizeCrawlParamsResult;

// ─── ENGINE ─────────────────────────────────────────────────────────────────

export interface FetchOptions {
  /** Proxy URL */
  proxy?: string;
  /** Capture XHR/fetch responses */
  captureXhr?: boolean;
  /** XHR results accumulator */
  xhrResults?: Array<Record<string, unknown>>;
  /** Per-request cookie jar */
  _jar?: Map<string, string>;
  /** Skip throttling */
  skipThrottle?: boolean;
}

/**
 * Auto-detect the best tier by escalating through tiers up to maxTierIdx.
 * Returns raw HTML string from the first successful tier.
 * @param url - URL to fetch
 * @param options - Fetch options (proxy, captureXhr, etc.)
 * @param extra - Logger and max tier index
 */
export function autoEscalate(
  url: string,
  options?: FetchOptions,
  extra?: { log?: (msg: string) => void; maxTierIdx?: number },
): Promise<string>;

/** Get retry count for a tier. HTTP tiers get 2, browser tiers get 1. */
export function getRetryCount(tier: Tier): number;

// ─── EXTRACT ────────────────────────────────────────────────────────────────

export interface ExtractedField {
  value: string | null;
  selector: string;
  offset: number;
}

export interface ExtractResult {
  fields: Record<string, ExtractedField>;
  meta: { url: string; fieldCount: number };
}

/**
 * Fetch a URL and extract structured data using a spec string.
 * Spec format: "field=selector|attr"
 */
export function fetchAndExtract(
  url: string,
  spec: string,
  opts?: { timeout?: number },
): Promise<ExtractResult>;

/**
 * Extract structured data from HTML using a spec string.
 * Synchronous — no network calls.
 */
export function extractStructured(
  html: string,
  spec: string,
  url?: string,
): ExtractResult;

/**
 * Parse an extraction spec string into an array of field/selector/attr tuples.
 * Spec format: "field=selector|attr" per line.
 */
export function parseExtractSpec(
  spec: string,
): Array<{ field: string; selector: string; attr: string }>;

// ─── FORMAT ─────────────────────────────────────────────────────────────────

export interface FormatOpts {
  /** CSS selector to extract specific content before formatting */
  selector?: string;
  /** Include YAML front matter in markdown output */
  showMetadata?: boolean;
}

/**
 * Format raw HTML into the requested output format.
 * Runs Readability, strips tracking/nav, converts to target format.
 */
export function formatOutput(
  html: string,
  url: string,
  format: Format,
  opts?: FormatOpts,
): Promise<string>;

// ─── SSRF ───────────────────────────────────────────────────────────────────

export interface ValidateUrlOpts {
  /** Whether to enforce http/https protocol. Default: true */
  checkProtocol?: boolean;
}

/**
 * Validate a URL against SSRF protection rules.
 * Checks: protocol, DNS resolution, private IP ranges, link-local, cloud metadata.
 * Throws DNS_LOOKUP_FAILED on DNS failure (callers must catch).
 */
export function validateUrl(
  url: string,
  opts?: ValidateUrlOpts,
): Promise<boolean>;

/** Redact sensitive parts of a URL (userinfo, query params). */
export function redactUrl(url: string): string;

/** Clear the DNS resolution cache. */
export function clearDnsCache(): void;

/** Strip userinfo (username:password) from a URL string. */
export function stripUrlCredentials(
  url: string | null | undefined,
): string | null | undefined;

/** Validate and resolve a file path, rejecting traversal. */
export function validatePath(filePath: string): string;

// ─── ROBOTS ─────────────────────────────────────────────────────────────────

/**
 * Fetch and parse a sitemap.xml, returning all <loc> URLs.
 * Falls back to /sitemap.xml if the URL is not a sitemap.
 */
export function fetchSitemap(url: string): Promise<string[]>;

// ─── WAF ────────────────────────────────────────────────────────────────────

/**
 * Detect Web Application Firewall (WAF) presence in an HTTP response body.
 * Checks for known WAF signatures in HTML comments, headers, and response patterns.
 */
export function detectWaf(body?: string): WafResult;

// ─── BULK SCRAPE ────────────────────────────────────────────────────────────

export interface BulkScrapeOpts {
  /** Tier to use for all URLs. Default: 'auto' */
  tier?: Tier;
  /** Output format. Default: 'markdown' */
  format?: Format;
  /** CSS selector to extract specific content */
  selector?: string;
}

export interface BulkScrapeResultItem {
  url: string;
  ok: boolean;
  content?: string;
  error?: string;
  /** Extraction fell back to cheerio after the Readability worker failed */
  degraded?: boolean;
  /** `content` was capped at 10MB and is not the whole page */
  truncated?: boolean;
}

export interface BulkScrapeResult {
  results: BulkScrapeResultItem[];
  meta: {
    total: number;
    succeeded: number;
    failed: number;
  };
}

/**
 * Scrape multiple URLs sequentially with per-URL SSRF validation.
 * Max 5 URLs per call, 120s total deadline.
 */
export function bulkScrape(
  urls: string[],
  opts?: BulkScrapeOpts,
): Promise<BulkScrapeResult>;

// ─── WATCH ──────────────────────────────────────────────────────────────────

export interface WatchOpts {
  /** Output format (default: 'markdown') */
  format?: Format;
  /** CSS selector to scope content */
  selector?: string;
  /** Request timeout in ms */
  timeout?: number;
}

export interface WatchResult {
  changed: boolean;
  hash: string;
  previousHash: string | null;
  timestamp: string;
  diff?: Array<{ type: 'added' | 'removed' | 'context'; line: string }>;
}

/**
 * Single-shot content change detection. Scrapes a URL, compares hash
 * against previous check, optionally returns a line diff.
 */
export function watchUrl(url: string, opts?: WatchOpts): Promise<WatchResult>;

// ─── CDP ────────────────────────────────────────────────────────────────────

export interface CdpOpts {
  /** Browser context options (viewport, cookies, etc.) */
  browserContextOptions?: Record<string, unknown>;
  /** Per-request cookie jar */
  _jar?: Map<string, string>;
}

/**
 * Connect to a running browser via Chrome DevTools Protocol.
 * Returns a browser instance managed by Playwright.
 * CDP connections are localhost-only (SSRF enforced).
 */
export function connectCdp(
  endpoint: string,
  opts?: CdpOpts,
): Promise<{
  browser: unknown;
  contexts: () => unknown[];
  isConnected: () => boolean;
  close: () => Promise<void>;
}>;

// ─── DNS OVER HTTPS ─────────────────────────────────────────────────────────

/**
 * Resolve a hostname via DNS-over-HTTPS (Cloudflare).
 * Returns an array of resolved IP addresses.
 * Opt-in only: requires PAGEHAUL_DNS_OVER_HTTPS=1.
 */
export function resolveViaDoH(hostname: string): Promise<string[] | null>;

// ─── ERRORS ─────────────────────────────────────────────────────────────────

export class PagehaulError extends Error {
  code: string;
  suggestion?: string;
  constructor(code: string, message: string, opts?: { cause?: Error });
}

/** Error codes for programmatic error handling. */
export const SSRF_BLOCKED: string;
export const INVALID_URL: string;
export const INVALID_TIER: string;
export const TIER_EXCEEDED: string;
export const BROWSER_TIMEOUT: string;
export const BROWSER_CRASH: string;
export const BROWSER_UNAVAILABLE: string;
export const CRAWL_ABORTED: string;
export const FETCH_FAILED: string;
export const UPSTREAM_ERROR: string;
export const WAF_BLOCKED: string;
export const NOT_FOUND: string;
export const MEMORY_LIMIT: string;
export const EXTRACTION_FAILED: string;
export const PATH_TRAVERSAL: string;
export const BULK_LIMIT: string;
export const TIMEOUT_ERROR: string;
export const CONTENT_BLOCKED: string;
export const CONTENT_TOO_SHORT: string;

// ─── VERSION ────────────────────────────────────────────────────────────────

export const VERSION: string;
