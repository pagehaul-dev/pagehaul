// SPDX-License-Identifier: MIT
// ─── ROBOTS.TXT + SITEMAP.XML ────────────────────────────────────────────────
// Lightweight robots.txt parser and sitemap.xml fetcher.
// Uses native fetch() — no dependencies.

import { validateUrl, redactUrl } from './ssrf.mjs';
import { fetchRaw, followRedirects, buildProxyFetchOpts } from './fetch.mjs';
import { PagehaulError, WAF_BLOCKED } from './errors.mjs';

// ─── DOMAIN CACHE ─────────────────────────────────────────────────────────────
// why: batch mode scrapes many URLs per domain — fetching robots.txt once per domain
// avoids redundant network calls. Entries expire after ROBOTS_CACHE_TTL (matches
// DNS cache TTL in ssrf.mjs — 1 hour balances freshness vs network savings).

const _robotsCache = new Map();
const MAX_ROBOTS_CACHE = 200;
const ROBOTS_CACHE_TTL = 3600_000; // 1 hour — matches DNS cache TTL in ssrf.mjs

// why: the 2MB body cap moved INTO fetchRaw (content-length precheck + streaming
// reader) when robots/sitemap fetches were routed through the shared machinery —
// the old local _readBodyCapped duplicated it and is deleted.

/**
 * Read at most `maxBytes` of a response body, then cancel the stream.
 * Never throws on oversize — it truncates.
 * why: the /sitemap.xml probe only needs a prefix to confirm XML shape;
 * real sitemaps exceed 1KB, so a hard cap would kill step 3 of discovery.
 */
async function _readSnippet(res, maxBytes = 256) {
  const reader = res.body?.getReader?.();
  if (!reader) return (await res.text()).slice(0, maxBytes); // test mocks
  const chunks = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  reader.cancel();
  return new TextDecoder().decode(Buffer.concat(chunks)).slice(0, maxBytes);
}

/**
 * Fetch and parse robots.txt for a given URL.
 * Caches results by domain so batch mode doesn't re-fetch.
 * @param {string} baseUrl - Full URL of any page on the domain
 * @param {Object} [options] - { proxy } — forwarded to fetchRaw (CLI --proxy)
 * @returns {Promise<Object>} { disallow: string[], allow: string[], sitemap: string|null }
 */
export async function fetchRobotsTxt(baseUrl, options = {}) {
  try {
    const url = new URL(baseUrl);
    const domain = url.host;
    if (_robotsCache.has(domain)) {
      const cached = _robotsCache.get(domain);
      if (Date.now() < cached.expiresAt) {
        // why: FIFO→LRU — delete+reinsert moves to end of Map iteration order
        _robotsCache.delete(domain);
        _robotsCache.set(domain, cached);
        return cached.rules;
      }
      _robotsCache.delete(domain); // expired — re-fetch
    }
    const robotsUrl = `${url.protocol}//${domain}/robots.txt`;
    if (!(await validateUrl(robotsUrl))) return { disallow: [], allow: [], sitemap: null };
    // why V4+V5: fetchRaw routes through the shared proxy/redirect/timeout
    // machinery — raw fetch() ignored options.proxy entirely (proxy users got
    // direct-connect robots.txt from their real IP). Non-2xx → coded throw →
    // the catch below returns the empty-rules default, same as the old !res.ok.
    // why options.timeout first: hard-coding 5000 here silently overrode the
    // caller's timeout (watch/bulk thread theirs) — found by the taxonomy pin.
    const text = await fetchRaw(robotsUrl, {
      proxy: options?.proxy,
      timeout: options?.timeout || 5000,
      maxBytes: options?.maxBytes || 2_000_000,
    });
    const lines = text.split('\n').map((l) => l.trim());
    const groups = []; // [{ agents: string[], allow: string[], disallow: string[] }]
    let currentGroup = { agents: [], allow: [], disallow: [] };
    let seenAgent = false; // RFC 9309: rules before the first User-agent line are ignored
    let sitemap = null;

    for (const line of lines) {
      if (line.startsWith('#') || !line) continue;
      const [directive, ...rest] = line.split(':');
      const value = rest.join(':').trim();
      const d = directive.trim().toLowerCase();
      if (d === 'user-agent' && value) {
        // RFC 9309 §2.2.2: consecutive User-agent lines form one group.
        // If current group already has rules, push it before starting a new one.
        if (currentGroup.allow.length || currentGroup.disallow.length) {
          groups.push(currentGroup);
          currentGroup = { agents: [], allow: [], disallow: [] };
        }
        currentGroup.agents.push(value.toLowerCase());
        seenAgent = true;
      } else if (d === 'disallow' && value) {
        // RFC 9309 §2.2.2: rules before the first User-agent line are ignored.
        // Promoting them to an implicit `*` group shadows a later real `*`
        // group (groups.find() returns the first match) — a robots bypass.
        if (seenAgent) currentGroup.disallow.push(value);
      } else if (d === 'allow' && value) {
        if (seenAgent) currentGroup.allow.push(value);
      } else if (d === 'sitemap' && value) {
        sitemap = value;
      }
    }
    if (currentGroup.allow.length || currentGroup.disallow.length) {
      groups.push(currentGroup);
    }
    // If no groups at all (empty robots.txt or only pre-UA rules), add an implicit * group
    if (groups.length === 0) {
      groups.push({ agents: ['*'], allow: [], disallow: [] });
    }

    // Compat: flat disallow/allow from the * groups only (not the pagehaul
    // group — this surface predates group selection and stays `*`-scoped).
    // why union every * group: same §2.2.1 MUST as isAllowed's selection. This
    // used `.find()`, which left the compat surface reporting only the first
    // `*` group's rules — a latent trap for any reader that trusts it.
    const starGroups = groups.filter((g) => g.agents.includes('*'));
    const disallow = starGroups.flatMap((g) => g.disallow);
    const allow = starGroups.flatMap((g) => g.allow);

    const result = { groups, disallow, allow, sitemap };
    _robotsCache.set(domain, { rules: result, expiresAt: Date.now() + ROBOTS_CACHE_TTL });
    // why: cap cache size — prevents unbounded growth in long-running HTTP/MCP servers
    if (_robotsCache.size > MAX_ROBOTS_CACHE) {
      _robotsCache.delete(_robotsCache.keys().next().value);
    }
    return result;
  } catch (err) {
    // F24: blocked robots must surface — only non-coded failures get the permissive default
    if (err instanceof PagehaulError && err.code === WAF_BLOCKED) throw err;
    // ponytail: log fetch failure — silent failure makes robots.txt debugging impossible
    console.warn('[robots] fetch failed for', redactUrl(baseUrl));
    return { disallow: [], allow: [], sitemap: null };
  }
}

/**
 * Convert a robots.txt path pattern to a regex.
 * Per RFC 9309 §2.2.2: `*` matches any sequence, `$` anchors to path end.
 * Cached — avoids redundant compilation on high-traffic BFS crawls.
 *
 * SECURITY: untrusted patterns are capped at MAX_WILDCARDS wildcards to prevent
 * ReDoS — a malicious server can send patterns like `/*a*a*a*a*a*a*a*a*a*a`
 * that generate catastrophic backtracking in linear-time JS regex engines.
 * Patterns exceeding the cap have excess `*` replaced with `.{0,200}` (bounded match).
 *
 * @param {string} pattern - robots.txt path pattern (e.g. "/tmp/*", "/*.php$")
 * @returns {RegExp} Compiled regex
 */
const _regexCache = new Map();
const MAX_WILDCARDS = 5;
const MAX_REGEX_CACHE = 200; // matches _robotsCache cap — FIFO eviction to bound memory
function _patternToRegex(pattern) {
  const cached = _regexCache.get(pattern);
  if (cached) return cached;
  // Escape all regex metacharacters except * and $
  let re = pattern.replace(/[-/\\^$?.+()[\]{}]/g, '\\$&');
  // SECURITY: cap wildcards — excess `*` get bounded match to prevent ReDoS
  const starCount = (re.match(/\*/g) || []).length;
  if (starCount > MAX_WILDCARDS) {
    // Replace excess wildcards with bounded match (first MAX_WILDCARDS stay, rest become .{0,200})
    let count = 0;
    re = re.replace(/\*/g, () => {
      count++;
      return count <= MAX_WILDCARDS ? '.*' : '.{0,200}';
    });
  } else {
    re = re.replace(/\*/g, '.*');
  }
  // $ at end means match path end; otherwise implicit prefix match
  if (re.endsWith('\\$')) {
    re = re.slice(0, -2) + '$';
  }
  const regex = new RegExp(`^${re}`);
  _regexCache.set(pattern, regex);
  // why: FIFO eviction — cap cache to prevent memory-DoS from adversarial robots.txt patterns
  if (_regexCache.size > MAX_REGEX_CACHE) {
    const firstKey = _regexCache.keys().next().value;
    _regexCache.delete(firstKey);
  }
  return regex;
}

/**
 * Check if a URL is allowed by robots.txt rules.
 * Per RFC 9309: most-specific rule (longest path prefix) wins.
 * If allow and disallow match at equal length, allow wins.
 * Supports `*` (any chars) and `$` (end anchor) per RFC 9309 §2.2.2.
 * @param {string} url - Full URL to check
 * @param {Object} rules - Rules from fetchRobotsTxt()
 * @returns {boolean} true if allowed (default: allowed)
 */
export function isAllowed(url, rules) {
  // why only the `!rules` guard survives: the second clause read the flat
  // `disallow`/`allow` arrays, which are derived from the `*` groups alone (see
  // the "Compat" block in fetchRobotsTxt). A robots file whose rules live in a
  // non-`*` group therefore left both arrays empty and made this return true for
  // EVERY path, before group selection ran at all — measured on two `pagehaul`
  // groups, where both rules were ignored rather than merely the second. That is
  // a robots BYPASS, not a latency artifact. With no groups the longest-match
  // loop below matches nothing and returns true on its own, so the short-circuit
  // was redundant as well as wrong.
  if (!rules) return true;

  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return true;
  }

  // Group-scoped evaluation (RFC 9309 §2.2.2):
  // Select the applicable group — pagehaul-specific groups win over *, otherwise
  // fall back to * groups. Longest-prefix-wins within the selection.
  //
  // why every match and not just the first: §2.2.1 is normative — "If there is
  // more than one group matching the user-agent, the matching groups' rules MUST
  // be combined into one group" (RFC 9309 lines 202-206). `.find()` silently
  // discarded every group after the first, so a robots file split across two
  // `User-agent: *` blocks obeyed only the first half. Splitting a group is a
  // routine hand-authoring accident (a Sitemap line between two rule blocks is
  // the usual cause) and the parser makes it trivial to produce.
  //
  // why pagehaul and * are NOT merged together: they are a precedence pair, not a
  // match set. A token group fully replaces the `*` group per §2.2.1 lines
  // 241-243 — "If no group matches the product token ... no rules apply" from the
  // `*` group. Only groups carrying the SAME token combine.
  //
  // why union rather than "allow if any group allows": specificity still decides.
  // The union feeds the longest-match-wins loop below, so a longer `allow` in a
  // later group beats a shorter `disallow` in an earlier one, per §2.2.2. Scoring
  // each group in isolation and OR-ing the verdicts would invert that.
  let evalAllow, evalDisallow;
  if (rules.groups && rules.groups.length > 0) {
    const _matching = (token) => rules.groups.filter((g) => g.agents.includes(token));
    const phGroups = _matching('pagehaul');
    const selected = phGroups.length > 0 ? phGroups : _matching('*');
    // No token group and no `*` group: §2.2.1 — "no rules apply".
    if (selected.length === 0) return true;
    evalAllow = selected.flatMap((g) => g.allow);
    evalDisallow = selected.flatMap((g) => g.disallow);
  } else {
    evalAllow = rules.allow;
    evalDisallow = rules.disallow;
  }

  // why: RFC 9309 §2.2.2 — "The most specific match found MUST be used. The
  // most specific match is the match that has the most octets." That is a
  // property of what MATCHED THE PATH, not of the rule's source text.
  //
  // why this was `rule.length` and is now the match length: `$` is not an octet
  // of any path — RFC 9309 defines it as "Designates the end of the match
  // pattern", a zero-width assertion (rfc9309.txt:313-316). Counting it
  // over-scores every `$`-terminated rule by exactly one, which can hand the win
  // to a rule that matched FEWER octets. `/foo` and `/foo$` are equivalent
  // matches on `/foo` (4 octets each), and §2.2.2 says an equivalent allow
  // "SHOULD be used" — but the old metric scored them 4 and 5 and blocked.
  //
  // why `exec` and not `test`: `test` discards the match, and the match is the
  // metric. No `g` flag, so no lastIndex state to reset between calls.
  let bestLen = -1;
  let bestType = null; // 'allow' or 'disallow'

  // ponytail: `*` still gets a proxy, not a true expansion. A rule like
  // `/docs/*` scores the octets it actually consumed, which is right whenever
  // the wildcard is not load-bearing. When it IS load-bearing (`/*` against a
  // deep path) the match length is the full path, which is the RFC answer but
  // is coarser than counting per-expansion octets. That is the known ceiling;
  // upgrade only if a real robots.txt depends on the finer measure.
  for (const rule of evalAllow) {
    const m = _patternToRegex(rule).exec(path);
    if (m && m[0].length > bestLen) {
      bestLen = m[0].length;
      bestType = 'allow';
    }
  }
  for (const rule of evalDisallow) {
    const m = _patternToRegex(rule).exec(path);
    if (m && m[0].length > bestLen) {
      bestLen = m[0].length;
      bestType = 'disallow';
    }
  }

  // No match = allowed by default
  if (bestType === null) return true;
  // Equal-length allow wins over disallow (RFC 9309 §2.1)
  return bestType === 'allow';
}

/**
 * Fetch sitemap.xml and extract all URLs.
 * Supports standard sitemap.xml and sitemap index files.
 * @param {string} url - URL of the sitemap.xml (or any page to auto-detect)
 * @returns {Promise<string[]>} Array of URLs found in sitemap
 */
export async function fetchSitemap(url, options = {}) {
  try {
    if (!(await validateUrl(url))) return [];
    // why V4+V5: fetchRaw shares the tier proxy/redirect/timeout machinery —
    // raw fetch() meant --proxy users' sitemap requests bypassed the proxy.
    // why || not spread: options.timeout was force-overridden to 10s before —
    // same caller-timeout bug as fetchRobotsTxt.
    const text = await fetchRaw(url, {
      ...options,
      timeout: options?.timeout || 10_000,
      maxBytes: options?.maxBytes || 2_000_000,
    });
    const urls = [];
    // Extract <loc> tags — works for both sitemap and sitemap index
    const locRegex = /<loc>(.*?)<\/loc>/g;
    let match;
    while ((match = locRegex.exec(text)) !== null) {
      urls.push(match[1].trim());
    }
    return urls;
  } catch (err) {
    // F24: blocked sitemap must surface — only non-coded failures return empty
    if (err instanceof PagehaulError && err.code === WAF_BLOCKED) throw err;
    console.warn('[robots] sitemap fetch failed:', redactUrl(url));
    return [];
  }
}

/**
 * Discover the sitemap URL for a site given any URL.
 * @param {string} url - any page URL on the target domain
 * @returns {Promise<string|null>} discovered sitemap URL, or null if none found
 * Order: (1) input is already a sitemap (pathname ends .xml) → input
 *        (2) robots.txt Sitemap: directive → that URL
 *        (3) {origin}/sitemap.xml probe → that URL if valid XML
 *        (4) null
 */
export async function discoverSitemapUrl(url, options = {}) {
  try {
    if (!(await validateUrl(url))) return null;
    const parsed = new URL(url);
    // Step 1: input already IS a sitemap
    if (parsed.pathname.endsWith('.xml') || parsed.pathname.endsWith('.xml.gz')) return url;

    // Step 2: robots.txt Sitemap: directive
    const rules = await fetchRobotsTxt(`${parsed.origin}/robots.txt`, options);
    if (rules.sitemap) return rules.sitemap;

    // Step 3: probe /sitemap.xml
    const probe = `${parsed.origin}/sitemap.xml`;
    if (!(await validateUrl(probe))) return null;
    // SECURITY: redirect:'manual' — native auto-follow skips per-hop
    // validateRedirectUrl, letting a 302 escape SSRF.
    // why V4+V5: buildProxyFetchOpts attaches the LRU'd ProxyAgent when
    // options.proxy is set — the probe respects --proxy like every other fetch.
    const res = await followRedirects(probe, (u) => fetch(u, buildProxyFetchOpts(options.proxy)));
    if (!res.ok) return null;
    // Snippet reader: read only the first 256 bytes then cancel — real
    // sitemaps exceed 1KB, and _readBodyCapped(1024) would throw
    // ROBOTS_BODY_TOO_LARGE instead of truncating (step 3 = dead code).
    const snippet = await _readSnippet(res, 256);
    // Confirm it's XML, not an HTML error page
    if (/<urlset|<sitemapindex/i.test(snippet)) return probe;
    return null;
  } catch {
    return null;
  }
}
