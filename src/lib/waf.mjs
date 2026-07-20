// SPDX-License-Identifier: MIT

/**
 * WAF detection via HTTP response headers and body content.
 * Informational — tells the scraper which WAF protects a site.
 */

const WAFS = [
  {
    vendor: 'Cloudflare',
    headerChecks: [
      { key: 'cf-ray', confidence: 0.95 },
      { key: 'cf-cache-status', confidence: 0.7 },
      { key: 'server', match: /^cloudflare$/i, confidence: 0.9 },
    ],
    bodyPatterns: [/Attention Required!/i, /Just a moment\.\.\./i, /Checking your browser/i],
    bodyConfidence: 0.6,
  },
  {
    vendor: 'Akamai',
    headerChecks: [
      { key: 'x-akamai-transformed', confidence: 0.95 },
      { key: 'server', match: /^akamaighost$/i, confidence: 0.9 },
      { key: 'x-cache', match: /akamai/i, confidence: 0.6 },
    ],
    bodyPatterns: [/Reference #\d+\.?\d*/],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'AWS WAF',
    headerChecks: [
      { key: 'x-amzn-requestid', confidence: 0.5 },
      { key: 'x-amz-cf-id', confidence: 0.8 },
    ],
    bodyPatterns: [/aws[_-]waf/i, /error\/maintenance\.html/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Imperva/Incapsula',
    headerChecks: [
      { key: 'x-iinfo', confidence: 0.95 },
      { key: 'incap-ses', confidence: 0.95 },
      { key: 'set-cookie', match: /visid_incap/i, confidence: 0.9 },
    ],
    bodyPatterns: [/_Incapsula_Resource/i],
    bodyConfidence: 0.6,
  },
  {
    vendor: 'DataDome',
    headerChecks: [
      { key: 'x-dd-code', confidence: 0.95 },
      { key: 'set-cookie', match: /datadome/i, confidence: 0.9 },
    ],
    bodyPatterns: [/Access to this page has been denied/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'PerimeterX',
    headerChecks: [
      { key: 'px-cookie', confidence: 0.95 },
      { key: 'x-px', confidence: 0.9 },
    ],
    bodyPatterns: [/Please verify you are a human/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'F5 BIG-IP',
    headerChecks: [
      { key: 'tsdebug', confidence: 0.95 },
      { key: 'set-cookie', match: /BIGipServer/i, confidence: 0.9 },
    ],
    bodyPatterns: [/The requested URL was rejected/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Sucuri',
    headerChecks: [
      { key: 'x-sucuri-id', confidence: 0.95 },
      { key: 'server', match: /^sucuri$/i, confidence: 0.9 },
    ],
    bodyPatterns: [/Access Denied.*sucuri/i, /sucuri.*block/i],
    bodyConfidence: 0.5,
  },
  {
    vendor: 'Barracuda',
    headerChecks: [{ key: 'x-barracuda', confidence: 0.95 }],
    bodyPatterns: [/Barracuda Web Application Firewall/i],
    bodyConfidence: 0.5,
  },
];

function lowerHeaders(headers) {
  if (!headers) return {};
  const h = {};
  for (const [k, v] of Object.entries(headers)) {
    h[k.toLowerCase()] = v;
  }
  return h;
}

/**
 * Detect WAF from response headers and body.
 * @param {Record<string,string>} headers - response headers (case-insensitive)
 * @param {string} body - response body
 * @returns {{ detected: boolean, vendor: string|null, confidence: number, evidence: string[] }}
 */
export function detectWaf(headers = {}, body = '') {
  const h = lowerHeaders(headers);
  let bestVendor = null;
  let bestConfidence = 0;
  const bestEvidence = [];

  for (const waf of WAFS) {
    let confidence = 0;
    const evidence = [];

    for (const check of waf.headerChecks) {
      const val = h[check.key];
      if (val === undefined) continue;

      if (check.match) {
        if (check.match.test(String(val))) {
          confidence = Math.max(confidence, check.confidence);
          evidence.push(`header:${check.key} matched ${check.match}`);
        }
      } else {
        confidence = Math.max(confidence, check.confidence);
        evidence.push(`header:${check.key} present`);
      }
    }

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
