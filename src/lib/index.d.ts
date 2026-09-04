// SPDX-License-Identifier: MIT
// Type declarations for pagehaul — auto-generated from source signatures.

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
}

// ─── SCRAPE ─────────────────────────────────────────────────────────────────

export interface WafResult {
  detected: boolean;
  vendor: string | null;
  confidence: number;
  evidence: string[];
}

export function scrapeUrl(
  url: string,
  tier: string,
  format: string,
  opts?: { selector?: string },
): Promise<{ content: string; tier: string; waf: WafResult }>;

// ─── CRAWL ──────────────────────────────────────────────────────────────────

export function crawl(
  seedUrl: string,
  opts?: CrawlOptions,
): AsyncGenerator<CrawlResult>;

// ─── ENGINE ─────────────────────────────────────────────────────────────────

export function autoEscalate(
  url: string,
  options?: object,
  extra?: { log?: (msg: string) => void; maxTierIdx?: number },
): Promise<string>;

export function getRetryCount(tier: string): number;

// ─── EXTRACT ────────────────────────────────────────────────────────────────

export interface ExtractedField {
  value: string | null;
  selector: string;
  offset: number;
  /** Set to true when this field was extracted via LLM */
  llm?: boolean;
}

export interface ExtractResult {
  fields: Record<string, ExtractedField>;
  meta: { url: string; fieldCount: number };
}

export function fetchAndExtract(
  url: string,
  spec: string,
  opts?: { timeout?: number; llmExtract?: boolean },
): Promise<ExtractResult>;

export function extractStructured(
  html: string,
  spec: string,
  url?: string,
): ExtractResult;

export function parseExtractSpec(
  spec: string,
): Array<{ field: string; selector: string; attr: string }>;

export function llmExtract(
  html: string,
  prompt: string,
  opts?: { url?: string; schema?: object },
): Promise<ExtractResult>;

// ─── FORMAT ─────────────────────────────────────────────────────────────────

export function formatOutput(
  html: string,
  url: string,
  format: string,
  opts?: { selector?: string; showMetadata?: boolean },
): Promise<string>;

// ─── SSRF ───────────────────────────────────────────────────────────────────

export function validateUrl(
  url: string,
  opts?: { checkProtocol?: boolean },
): Promise<boolean>;

export function redactUrl(url: string): string;

export function clearDnsCache(): void;

export function stripUrlCredentials(
  url: string | null | undefined,
): string | null | undefined;

export function validatePath(filePath: string): string;

// ─── ROBOTS ─────────────────────────────────────────────────────────────────

export function fetchSitemap(url: string): Promise<string[]>;

// ─── WAF ────────────────────────────────────────────────────────────────────

export function detectWaf(body?: string): WafResult;

// ─── VERSION ────────────────────────────────────────────────────────────────

export const VERSION: string;
