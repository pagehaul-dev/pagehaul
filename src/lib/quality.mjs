// SPDX-License-Identifier: MIT
// ─── CONTENT QUALITY ASSESSMENT ──────────────────────────────────────────────
// Determines whether scraped HTML contains real content or is broken/SPA/paywalled.
// Used by auto-mode to decide whether to escalate tiers.

import { loadHtml } from './lazy-deps.mjs';
import { detectCaptcha } from './captcha.mjs';

const MIN_VALID_HTML_LENGTH = 500;

// Malformed HTML tag pairs, precompiled once at module scope (not per call).
// Negative lookahead on open tags stops `<li` matching `<link>`, `<tr` matching
// `<track>`, `<th` matching `<thead>`; `<p` matches `<p class=...>` and `<a`
// matches `<a\n>`/`<a href=...>` (boundary, not a literal trailing space).
const MALFORMED_TAG_PAIRS = [
  [/<div(?![a-z])/gi, /<\/div>/gi],
  [/<span(?![a-z])/gi, /<\/span>/gi],
  [/<p(?![a-z])/gi, /<\/p>/gi],
  [/<li(?![a-z])/gi, /<\/li>/gi],
  [/<ul(?![a-z])/gi, /<\/ul>/gi],
  [/<ol(?![a-z])/gi, /<\/ol>/gi],
  [/<table(?![a-z])/gi, /<\/table>/gi],
  [/<tr(?![a-z])/gi, /<\/tr>/gi],
  [/<td(?![a-z])/gi, /<\/td>/gi],
  [/<th(?![a-z])/gi, /<\/th>/gi],
  [/<thead(?![a-z])/gi, /<\/thead>/gi],
  [/<tbody(?![a-z])/gi, /<\/tbody>/gi],
  [/<article(?![a-z])/gi, /<\/article>/gi],
  [/<section(?![a-z])/gi, /<\/section>/gi],
  [/<header(?![a-z])/gi, /<\/header>/gi],
  [/<footer(?![a-z])/gi, /<\/footer>/gi],
  [/<nav(?![a-z])/gi, /<\/nav>/gi],
  [/<aside(?![a-z])/gi, /<\/aside>/gi],
  [/<main(?![a-z])/gi, /<\/main>/gi],
  [/<form(?![a-z])/gi, /<\/form>/gi],
  [/<label(?![a-z])/gi, /<\/label>/gi],
  [/<button(?![a-z])/gi, /<\/button>/gi],
  [/<a(?![a-z])/gi, /<\/a>/gi],
];

// why: mount-point ids are exact (`id="app"`, `id="root"`). Substring matching
// on "app" fires on wrapper/application/apple-pay and /wp-content/i matches
// WordPress (SSR, not SPA) — both caused false Chromium escalation. Exact match
// keeps real SPA detection: app/root/__next/__nuxt mount ids, module scripts,
// React/Angular/Vue roots.
const SPA_PATTERNS = [
  /id="(app|root|__next|__nuxt)"/i,
  /<script[^>]+type="module"/,
  /data-reactroot/i,
  /ng-app/i,
  /ng-version/i,
  /__NEXT_DATA__/i,
  /__NUXT__/i,
];

const LOGIN_WALL_PATTERNS = [
  /sign\s*in\s*to\s*(continue|view|access|read)/i,
  /log\s*in\s*to\s*(continue|view|access|read)/i,
  /please\s*(log|sign)\s*in/i,
  /member[s']?\s*(only|content|area)/i,
  /subscribe\s*to\s*(read|continue|view)/i,
  /captcha|recaptcha|verify\s*you\s*are\s*a?\s*human/i,
  /access\s*denied.*log\s*in/i,
];

// why: raw HTML attribute values (no CSS #/. prefixes) for fixed-string matching.
// Each pattern targets the id or class attribute value in the actual HTML source.
const COOKIE_BANNER_MARKERS = [
  'onetrust-banner-sdk', // OneTrust
  'cybotcookiebotdialog', // CookieBot (case-insensitive via toLowerCase)
  'osano-cm-dialog', // Osano
  'truste-consent-track', // TrustArc
  'qc-cmp2-container', // Quantcast Choice
  'didomi-host', // Didomi
  'cmplz-cookiebanner-container', // Complianz
  'cc-window', // Cookie Consent by Insites
  'cookie-law-info-bar', // Cookie Law Info
];

// Paywall detection patterns
const PAYWALL_PATTERNS = {
  metered: [
    /article[s]?\s*remaining/i,
    /free\s+article[s]?\s*(this month|left)/i,
    /you['']?ve\s+read\s+\d+\s+(article|story)/i,
    /metered[\s-]paywall/i,
    /\d+\s+articles?\s+remaining/i,
  ],
  hard: [
    /subscribe\s+to\s+(continue|read|view|access)/i,
    /subscription\s+required/i,
    /(?<!metered[\s-])paywall/i, // negative lookbehind to avoid "metered-paywall"
    /premium\s+content/i,
    /subscriber\s+only/i,
    /member\s+exclusive/i,
    /unlock\s+this\s+article/i,
  ],
  'lead-gen': [
    /enter\s+your\s+email/i,
    /email\s+address\s+to\s+(continue|read|access)/i,
    /sign\s+up\s+to\s+read/i,
    /create\s+an?\s+account\s+to\s+read/i,
    /register\s+to\s+(continue|read|view)/i,
  ],
};

// Infinite scroll detection patterns
const INFINITE_SCROLL_PATTERNS = [
  /intersection\s*observer/i,
  /data-infinite-scroll/i,
  /infinite[\s-]scroll/i,
  /load\s+more/i,
  /endless[\s-]scroll/i,
  /virtual\s*scroller/i,
  /react-window|react-virtualized|vue-virtual-scroller/i,
];

// Web Component detection patterns
const WEB_COMPONENT_PATTERNS = [
  /customElements\.define/i,
  /shadowRoot/i,
  /attachShadow/i,
  /lit-/i, // Lit
  /@stencil/i, // Stencil
  /hybrids/i, // Hybrids
  /@polymer/i, // Polymer
  /<[a-z]+-[a-z]+/i, // Custom element tag pattern (foo-bar)
];

// ─── Structured Anti-Bot Detection (Soft-Block) ─────────────────────────────
// Source: Crawl4AI antibot_detector.py.
// Detects pages where server returns HTTP 200 but content is a challenge/cloak.
// Structural heuristics — no LLM needed, O(1) per check.
const _SOFT_BLOCK_PATTERNS = [
  /access\s+denied/i,
  /verify\s+you\s+are\s+a\s+human/i,
  /please\s+wait\s+while\s+(we|we['']re)\s+checking/i,
  /checking\s+your\s+browser/i,
  /browser\s+verification/i,
  /security\s+check/i,
  /just\s+a\s+moment/i,
  /attention\s+required/i,
  /cloudflare\s*ray\s+id/i,
  /enable\s+javascript\s+and\s+cookies/i,
  /ddos\s+protection/i,
  /bot\s+management/i,
  // why V2: modern challenge vocabulary (v3 campaign — 9 of 16 fail-product rows).
  // Each entry is a verified marker from a recorded live failure:
  // fixtures/challenges/ — pin tests replay these exact shapes.
  /prove\s+your\s+humanity/i, // reddit interstitial (892 chars, exit 0)
  /blocked\s+by\s+network\s+security/i, // old.reddit block page (353 chars, exit 0)
  /awsWafCookieDomainList/i, // AWS WAF JS challenge stub (imdb)
  /gokuProps/i, // AWS WAF challenge payload (imdb) — AWS's internal framework name
  /challenge-container/i, // AWS WAF challenge DOM root (imdb)
  /you\s*(?:have|['']ve)\s+been\s+blocked/i, // broaden existing: 'you have' + 'you''ve' (old.reddit family)
  /complete\s+the\s+challenge\s+below/i, // challenge-page CTA copy family
  // V4 T16: cookie-gate / client-challenge vocabulary (F10/F16, pubmed/bandcamp)
  // why H2: removed overly broad `/cookie\s+consent/i` and `/manage\s+your\s+privacy\s+choices/i`
  // — these fire on generic CMP banners across the web, causing unnecessary browser escalation
  // on legitimate sites. Kept only gate-specific patterns that indicate actual content blocking.
  /client\s+challenge/i, // bandcamp JS client challenge (231 chars, exit 0)
  /cookies?\s+are\s+required/i, // cookie-gate reload prompt (pubmed 130-char shape)
  /this\s+site\s+requires\s+cookies/i, // cookie-consent wall variant
  // V4 T16 additions — community-sourced markers (Inferred: vendor docs publish no DOM markers).
  // Each entry verified against a recorded live failure shape; fixtures/challenges/ pins them.
  /press\s*(?:&|and)\s*hold/i, // Turnstile press-and-hold challenge
  /please\s+enable\s+(?:javascript\s+and\s+)?cookies/i, // cookie-gate variant
];

/**
 * Detect soft-blocks: HTTP 200 with challenge/cloak content.
 * Checks: known challenge markers, data-URI image dominance, wall-of-text.
 * @param {string} html - Raw HTML from a 200 response
 * @returns {{ detected: boolean, reason?: string }}
 */
function detectSoftBlock(html) {
  const marker = _softBlockMarker(html);
  if (marker) return marker;
  // Skip DOM parse on small image-less pages: Check 1 passed (no marker), no
  // images, and body too small for wall-of-text. Only parse when images exist
  // or the body is large enough to be a wall-of-text candidate.
  if (!/<img[\s>]/i.test(html) && html.length <= 3000) {
    return { detected: false };
  }
  const $ = loadHtml(html);
  return _softBlockDomChecks($);
}

// why: shared Check 1 for detectSoftBlock and assessContentQuality so the
// marker scan isn't duplicated or re-parsed. Returns null when no marker matches.
function _softBlockMarker(html) {
  const lower = html.toLowerCase();
  for (const pat of _SOFT_BLOCK_PATTERNS) {
    if (pat.test(lower)) {
      return { detected: true, reason: `challenge marker: ${pat.source.slice(0, 40)}` };
    }
  }
  return null;
}

// Checks 2-3 (DOM-based): data-URI image dominance and wall-of-text. Takes a
// preloaded $ and optional precomputed bodyText so assessContentQuality can
// reuse its single parse instead of parsing a second time.
function _softBlockDomChecks($, bodyText) {
  // Check 2: data-URI image dominance — cloaked pages use tiny data-URIs as visual filler
  const imgs = $('img[src]');
  if (imgs.length >= 5) {
    let dataUriCount = 0;
    imgs.each((_, el) => {
      if ($(el).attr('src')?.startsWith('data:')) dataUriCount++;
    });
    if (dataUriCount / imgs.length > 0.8) {
      return { detected: true, reason: 'data-URI image dominance' };
    }
  }
  // Check 3: wall-of-text — single unbroken text block >3000 chars with no headings/lists
  bodyText ??= $('body').text().replace(/\s+/g, ' ').trim();
  if (bodyText.length > 3000) {
    const hasStructure = $('h1, h2, h3, h4, ul, ol, table, pre').length > 0;
    // avgWordLen over ASCII-word tokens only (+1 per word for the inter-word
    // space, mirroring the old bodyText.length/wordCount metric so >=12-char
    // ASCII words still trigger). No-space scripts (CJK/Thai) have no spaces and
    // long tokens by design — exempt them; a mixed CJK page with a short ASCII
    // word ("iPhone"/"API") must not be falsely flagged just because CJK tokens
    // inflate bodyText.length.
    const asciiWords = bodyText.split(/\s+/).filter((w) => /[a-zA-Z]/.test(w));
    if (asciiWords.length === 0) {
      return { detected: false };
    }
    const avgWordLen = asciiWords.reduce((sum, w) => sum + w.length, 0) / asciiWords.length + 1;
    if (!hasStructure && avgWordLen > 12 && bodyText.includes(' ')) {
      return { detected: true, reason: 'wall-of-text (no structure, high avg word length)' };
    }
  }
  return { detected: false };
}

/**
 * Detect login walls, captchas, and paywalls in HTML content.
 * Strips scripts before checking to avoid false positives from attribute values.
 * @param {string} html - Raw HTML to check
 * @returns {boolean} True if a login/paywall pattern is detected
 */
export function detectLoginWall(html) {
  // Strip tags/scripts to avoid false positives from attributes/metadata.
  // NOTE: this is a content heuristic for quality gating, NOT a security boundary —
  // it never produces attacker-controlled output, so regex HTML stripping is acceptable
  // here (Cheerio parse per page would regress the hot per-page path).
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]*>/g, ' ');
  return LOGIN_WALL_PATTERNS.some((p) => p.test(text));
}

/**
 * Detect paywall type in HTML content.
 * @param {string} html - Raw HTML to check
 * @returns {'none'|'metered'|'hard'|'lead-gen'} Paywall type
 */
export function detectPaywallType(html) {
  const lower = html.toLowerCase();
  for (const [type, patterns] of Object.entries(PAYWALL_PATTERNS)) {
    for (const pattern of patterns) {
      if (pattern.test(lower)) {
        return type;
      }
    }
  }
  return 'none';
}

/**
 * Detect infinite scroll patterns in HTML content.
 * @param {string} html - Raw HTML to check
 * @returns {boolean} True if infinite scroll detected
 */
export function detectInfiniteScroll(html) {
  const lower = html.toLowerCase();
  return INFINITE_SCROLL_PATTERNS.some((p) => p.test(lower));
}

/**
 * Detect Web Components in HTML content.
 * @param {string} html - Raw HTML to check
 * @returns {boolean} True if Web Components detected
 */
export function detectWebComponents(html) {
  const lower = html.toLowerCase();
  return WEB_COMPONENT_PATTERNS.some((p) => p.test(lower));
}

/**
 * Detect cookie consent banners from known CMP providers.
 * Uses fixed-string selector matching (fast, no regex needed).
 * @param {string} html - Raw HTML to check
 * @returns {boolean} True if a cookie consent banner is detected
 */
export function detectCookieBanner(html) {
  const lower = html.toLowerCase();
  return COOKIE_BANNER_MARKERS.some((marker) => lower.includes(marker));
}

/**
 * Score HTML content quality (0–100).
 * Uses text-to-link ratio (70%) and content length (30%) to distinguish
 * real articles from nav-heavy/boilerplate pages.
 * @param {string} html - Raw HTML to score
 * @returns {number} Quality score 0–100 (40+ = real content)
 */
export function scoreContent(html) {
  const $ = loadHtml(html);
  return _scoreContent($);
}

// why: shared by scoreContent(html) and assessContentQuality, which already loads
// cheerio once on the hot tier-walk path. Parsing a second time inside scoreContent
// was a pure double-parse on every page. bodyText is optional — assessContentQuality
// passes its already-computed value to avoid recomputing it.
function _scoreContent($, bodyText) {
  bodyText ??= $('body').text().replace(/\s+/g, ' ').trim();
  const linkText = $('a').text().replace(/\s+/g, ' ').trim();
  const contentTextLen = bodyText.length > linkText.length ? bodyText.length - linkText.length : 0;
  const ratio = bodyText.length > 0 ? contentTextLen / bodyText.length : 0;
  const lengthScore = Math.min(bodyText.length / 500, 1);
  // why: 70/30 split — link-to-text ratio catches nav-heavy pages (ratio=0),
  // length bonus ensures short-but-real pages still pass. 40 threshold is
  // empirical: below 40 = mostly boilerplate/nav, above = actual article text.
  return Math.round(ratio * 70 + lengthScore * 30);
}

/**
 * Compute structural density metrics for extraction confidence.
 * @param {import('cheerio').CheerioAPI} $ - Cheerio instance
 * @returns {{ tableDensity: number, codeDensity: number, mathDensity: number, structuralRichness: object }}
 */
function computeStructuralMetrics($) {
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  const totalChars = bodyText.length || 1;

  // Table density: table-related chars / total chars
  const tableHtml = $('table').html() || '';
  const tableChars = tableHtml.length;

  // Code density: pre/code chars / total chars
  const codeHtml = $('pre, code').html() || '';
  const codeChars = codeHtml.length;

  // Math density: math-related content (MathML, LaTeX-like)
  const mathHtml = $('math, .math, .katex, [class*="math"]').html() || '';
  const mathChars = mathHtml.length;

  // Structural richness
  const headings = $('h1, h2, h3, h4, h5, h6');
  const maxDepth = Math.max(...headings.map((_, el) => parseInt(el.tagName[1] || '0')).get(), 0);

  return {
    tableDensity: Math.min(tableChars / totalChars, 1),
    codeDensity: Math.min(codeChars / totalChars, 1),
    mathDensity: Math.min(mathChars / totalChars, 1),
    structuralRichness: {
      hasTables: $('table').length > 0,
      hasCodeBlocks: $('pre, code').length > 0,
      hasMath: $('math, .math, .katex').length > 0,
      hasCitations: $('cite, .citation, .reference').length > 0,
      headingDepth: maxDepth,
    },
  };
}

/**
 * Full quality assessment of scraped HTML.
 * Combines structural checks (doctype, html/body tags), login wall detection,
 * SPA pattern matching, content scoring, paywall detection, infinite scroll,
 * Web Component detection, and broken content detection.
 * Used by auto-mode to decide whether to escalate tiers.
 * @param {string} html - Raw HTML from a fetch tier
 * @returns {Object} Assessment with qualityPassed, loginWall, likelySPA, contentScore, paywallType, infiniteScroll, webComponents, extractionConfidence, etc.
 */
export function assessContentQuality(html) {
  const length = html.length;
  const lower = html.toLowerCase();
  const hasDoctype = lower.includes('<!doctype');
  const hasHtmlTag = lower.includes('<html');
  const hasBodyTag = lower.includes('<body');
  const hasRealContent = length > MIN_VALID_HTML_LENGTH;
  const hasSpaPattern = SPA_PATTERNS.some((p) => p.test(html));
  const hasEmptyBody = /<body[^>]*>\s*<\/body>/i.test(html);
  const loginWall = detectLoginWall(html);
  const captcha = detectCaptcha(html);
  const cookieBanner = detectCookieBanner(html);
  const malformed = detectMalformedHTML(html);
  // cheerio is loaded once here and reused by the soft-block DOM checks and
  // _scoreContent — a single parse per page.
  const $ = loadHtml(html);
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  // Run Check 1 (challenge markers) here too so soft block isn't parsed twice:
  // fall through to DOM checks only when no marker matched.
  const softBlock = _softBlockMarker(html) ?? _softBlockDomChecks($, bodyText);
  const contentScore = hasRealContent ? _scoreContent($, bodyText) : 0;
  const { tableDensity, codeDensity, mathDensity, structuralRichness } =
    computeStructuralMetrics($);
  const paywallType = detectPaywallType(html);
  const infiniteScroll = detectInfiniteScroll(html);
  const webComponents = detectWebComponents(html);

  // Extraction confidence heuristic: combines contentScore, structural richness, anti-bot signals
  // 0–1 scale, higher = more likely to extract successfully
  let extractionConfidence = 0;
  if (hasRealContent) {
    // Base from content score (0–100 → 0–1)
    extractionConfidence += (contentScore / 100) * 0.4;
    // Structural richness bonus
    if (structuralRichness.hasTables) extractionConfidence += 0.1;
    if (structuralRichness.hasCodeBlocks) extractionConfidence += 0.1;
    if (structuralRichness.hasMath) extractionConfidence += 0.05;
    if (structuralRichness.hasCitations) extractionConfidence += 0.05;
    if (structuralRichness.headingDepth >= 2) extractionConfidence += 0.1;
    // Anti-bot penalties
    if (loginWall) extractionConfidence -= 0.5;
    if (captcha.detected) extractionConfidence -= 0.4;
    if (softBlock.detected) extractionConfidence -= 0.4;
    if (paywallType !== 'none') extractionConfidence -= 0.3;
    if (infiniteScroll) extractionConfidence -= 0.15;
    if (webComponents) extractionConfidence -= 0.1;
    if (hasSpaPattern) extractionConfidence -= 0.1;
    if (malformed.detected) extractionConfidence -= 0.2;
    // Clamp
    extractionConfidence = Math.max(0, Math.min(1, extractionConfidence));
  }

  return {
    length,
    hasDoctype,
    hasHtmlTag,
    hasBodyTag,
    hasRealContent,
    hasSpaPattern,
    hasEmptyBody,
    loginWall,
    captchaDetected: captcha.detected,
    captchaType: captcha.type,
    cookieBannerDetected: cookieBanner,
    softBlockDetected: softBlock.detected,
    softBlockReason: softBlock.reason,
    contentScore,
    paywallType,
    infiniteScroll,
    webComponents,
    tableDensity,
    codeDensity,
    mathDensity,
    structuralRichness,
    extractionConfidence,
    likelyBroken: malformed.detected || (!hasDoctype && !hasHtmlTag && !hasRealContent),
    likelySPA: hasSpaPattern || (hasEmptyBody && !hasRealContent),
    // why: cookie banner does NOT auto-escalate — browser won't help (needs JS click).
    // cheerio post-processing in cleanHtml() handles removal.
    qualityPassed:
      contentScore >= 40 && !loginWall && !hasEmptyBody && !captcha.detected && !softBlock.detected,
  };
}

/**
 * Detect malformed/broken HTML — excessive unclosed tags, missing doctype/html/body.
 * Used to mark pages that cheerio parses but are structurally unsound.
 * @param {string} html - Raw HTML to check
 * @returns {{ detected: boolean, reason?: string, unclosedRatio?: number }}
 */
function detectMalformedHTML(html) {
  const lower = html.toLowerCase();
  // Quick structural checks
  const hasDoctype = lower.includes('<!doctype');
  const hasHtmlTag = lower.includes('<html');
  const hasBodyTag = lower.includes('<body');

  if (!hasDoctype && !hasHtmlTag && !hasBodyTag) {
    return { detected: true, reason: 'missing doctype, html, and body tags' };
  }

  // Count unclosed tags — sample common tags that should be paired.
  // Precompiled once at module scope (MALFORMED_TAG_PAIRS). Negative lookahead
  // boundaries prevent `<li`/`<link>, <tr`/`<track>, <th`/`<thead> cross-matches.

  let totalUnclosed = 0;
  let totalOpened = 0;

  for (const [openRe, closeRe] of MALFORMED_TAG_PAIRS) {
    const openCount = (lower.match(openRe) || []).length;
    const closeCount = (lower.match(closeRe) || []).length;
    totalOpened += openCount;
    totalUnclosed += Math.max(0, openCount - closeCount);
  }

  // If >30% of opened tags are unclosed, consider it malformed
  const unclosedRatio = totalOpened > 0 ? totalUnclosed / totalOpened : 0;
  if (unclosedRatio > 0.3 && totalOpened > 10) {
    return {
      detected: true,
      reason: `excessive unclosed tags (${Math.round(unclosedRatio * 100)}%)`,
      unclosedRatio,
    };
  }

  return { detected: false };
}

export { detectSoftBlock, _SOFT_BLOCK_PATTERNS };
