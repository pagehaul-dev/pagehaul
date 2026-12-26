// SPDX-License-Identifier: MIT

/**
 * WAF detection via body content.
 * Informational — tells the scraper which WAF protects a site.
 */

const WAFS = [
  {
    vendor: 'Cloudflare',
    bodyPatterns: [
      /Attention Required!/i,
      /Just a moment\.\.\./i,
      /Checking your browser/i,
      /cf-browser-verification/i,
      /press\s*(?:&|and)\s*hold/i,
    ],
    bodyConfidence: 0.6,
  },
  {
    vendor: 'Akamai',
    bodyPatterns: [/Reference\s+#\s*\d+/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'AWS WAF',
    bodyPatterns: [/aws[_-]waf/i, /error\/maintenance\.html/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Imperva/Incapsula',
    bodyPatterns: [/_Incapsula_Resource/i],
    bodyConfidence: 0.6,
  },
  {
    vendor: 'DataDome',
    bodyPatterns: [/captcha-delivery\.com/i, /Access to this page has been denied/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'PerimeterX',
    bodyPatterns: [/px-captcha/i, /Please verify you are a human/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'F5 BIG-IP',
    bodyPatterns: [/The requested URL was rejected/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Sucuri',
    // Bounded .{0,2000} in place of unbounded .*: same single-line, ordered
    // match semantics, but backtracking is bounded per attempt so long
    // near-miss lines no longer backtrack quadratically.
    bodyPatterns: [/Access Denied.{0,2000}sucuri/i, /sucuri.{0,2000}block/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Barracuda',
    bodyPatterns: [/Barracuda Web Application Firewall/i],
    bodyConfidence: 0.5,
  },
];

/**
 * Detect WAF from response body content.
 * @param {string} body - response body
 * @returns {{ detected: boolean, vendor: string|null, confidence: number, evidence: string[] }}
 */
export function detectWaf(body = '') {
  let bestVendor = null;
  let bestConfidence = 0;
  const bestEvidence = [];

  for (const waf of WAFS) {
    let confidence = 0;
    const evidence = [];

    for (const pattern of waf.bodyPatterns) {
      if (pattern.test(body)) {
        confidence = Math.max(confidence, waf.bodyConfidence);
        evidence.push(`body matched ${pattern}`);
      }
    }

    if (confidence > bestConfidence) {
      bestVendor = waf.vendor;
      bestConfidence = confidence;
      bestEvidence.length = 0;
      bestEvidence.push(...evidence);
    }
  }

  return {
    detected: bestConfidence > 0,
    vendor: bestVendor,
    confidence: bestConfidence,
    evidence: bestEvidence,
  };
}
