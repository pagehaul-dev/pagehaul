// SPDX-License-Identifier: MIT

/**
 * WAF detection via body content.
 * Informational — tells the scraper which WAF protects a site.
 *
 * Headers are always null in production (detectWaf(null, html)).
 * Header-based detection code removed — only body pattern matching is active.
 */

const WAFS = [
  {
    vendor: 'Cloudflare',
    bodyPatterns: [/Attention Required!/i, /Just a moment\.\.\./i, /Checking your browser/i],
    bodyConfidence: 0.6,
  },
  {
    vendor: 'Akamai',
    bodyPatterns: [/Reference #\d+\.?\d*/],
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
    bodyPatterns: [/Access to this page has been denied/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'PerimeterX',
    bodyPatterns: [/Please verify you are a human/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'F5 BIG-IP',
    bodyPatterns: [/The requested URL was rejected/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Sucuri',
    bodyPatterns: [/Access Denied.*sucuri/i, /sucuri.*block/i],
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
 * @param {Record<string,string>} _headers - backward-compat, unused (headers always null)
 * @param {string} body - response body
 * @returns {{ detected: boolean, vendor: string|null, confidence: number, evidence: string[] }}
 */
export function detectWaf(_headers = {}, body = '') {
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
