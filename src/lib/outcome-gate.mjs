// SPDX-License-Identifier: MIT
// ─── Outcome Gate ───────────────────────────────────────────────────────────────
// Scores converted output (post-formatOutput) so challenge pages that survive
// conversion are caught. Structural corroboration prevents false-positives on
// pages that QUOTE challenge text (e.g. Wikipedia articles about Cloudflare).
//
// Imports _visibleText from tier-walk.mjs (shared text-extraction helper).
// tier-decision.mjs is the barrel re-exporting both.
//   tier-decision(barrel) ← outcome-gate ← tier-walk (_visibleText) ← quality/waf/constants

import {
  STRUCTURAL_POOR_LENGTH,
  STRUCTURAL_LONG_LINE,
  PARAGRAPH_MIN_CHARS,
  SMALL_VALID_MIN_CHARS,
  SMALL_VALID_MAX_CHARS,
  SMALL_VALID_MIN_SCORE,
  TOO_SHORT_THRESHOLD,
} from './constants.mjs';

import { assessContentQuality } from './quality.mjs';
import { detectSoftBlock } from './quality.mjs';
import { detectWaf } from './waf.mjs';
import { _visibleText } from './tier-walk.mjs';

// Module-level regex constants — hoisted to avoid per-call compilation in hot path
const PARAGRAPH_MIN_CHARS_REGEX = PARAGRAPH_MIN_CHARS - 1;
const _P_TAG_REGEX = new RegExp(`<p[^>]*>\\s*[^<\\s][^<]{${PARAGRAPH_MIN_CHARS_REGEX},}</p>`, 'i');
const _HTML_TAG_REGEX = new RegExp(
  `<[^>]*>\\s*[^<\\s][^<]{${PARAGRAPH_MIN_CHARS_REGEX},}</[a-z]`,
  'i',
);

/** Structural poverty: short output with no paragraphs. */
function _isStructurallyPoor(output) {
  if (output.length >= STRUCTURAL_POOR_LENGTH) return false;
  // Check for at least one real paragraph (line >80 chars with sentence-like content)
  const lines = output.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 3) return true;
  const hasLongLine = lines.some((l) => l.length > STRUCTURAL_LONG_LINE && /[.!?]\s/.test(l));
  return !hasLongLine;
}

/** Check if output has paragraph structure — at least one <p> tag wrapping real text. */
function _hasParagraphStructure(output) {
  // why 30-char floor: short status messages ("Checking connection...") can match loose regexes
  return _P_TAG_REGEX.test(output);
}

/**
 * Extract the human-meaningful payload the gate should score.
 * why: --format=json wraps content in an envelope that is ALWAYS >50 chars of
 * keys/URL metadata, so Rule 4 and the poverty check never fired for identical
 * content that fails as markdown — exit code depended on format.
 * - json: the `content` field (markdown inside the envelope)
 * - html: tag-stripped text (challenge HTML has no real paragraphs)
 * - markdown/citation/jsonl: the output as-is
 */
function _gatePayload(output, format) {
  if (format === 'json') {
    try {
      const parsed = JSON.parse(output);
      return typeof parsed?.content === 'string' ? parsed.content : output;
    } catch {
      return output;
    }
  }
  if (format === 'html') return output.replace(/<[^>]*>/g, ' ');
  return output;
}

/**
 * Rule 1: WAF challenge detection with structural poverty corroboration.
 * Bare detectWaf hits are NOT sufficient — long articles about WAFs quote challenge text.
 * @param {string} output - Raw output from fetch
 * @param {boolean} lengthGate - True if structural poverty detected and no selector
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkWafChallenge(output, lengthGate) {
  const wafResult = detectWaf(output);
  if (wafResult?.detected && lengthGate) {
    return { ok: false, reason: 'waf-challenge' };
  }
  return null;
}

/**
 * Rule 2: Soft block detection with structural poverty corroboration.
 * @param {string} output - Raw output from fetch
 * @param {boolean} lengthGate - True if structural poverty detected and no selector
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkSoftBlock(output, lengthGate) {
  const softBlock = detectSoftBlock(output);
  if (softBlock.detected && lengthGate) {
    return { ok: false, reason: 'waf-challenge' };
  }
  return null;
}

/**
 * Rule 3: Captcha and login-wall detection with structural poverty corroboration.
 * @param {string} output - Raw output from fetch
 * @param {boolean} lengthGate - True if structural poverty detected and no selector
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkCaptchaLoginWall(output, lengthGate) {
  const lower = output.toLowerCase();
  if (/captcha|recaptcha|verify\s*you\s*are\s*a?\s*human/i.test(lower) && lengthGate) {
    return { ok: false, reason: 'captcha' };
  }
  if (
    /sign\s*in\s*to\s*(continue|view|access|read)|log\s*in\s*to\s*(continue|view|access|read)/i.test(
      lower,
    ) &&
    lengthGate
  ) {
    return { ok: false, reason: 'login-wall' };
  }
  return null;
}

/**
 * Rule 3.5: Small-valid gate for HTTP tiers.
 * Accepts HTTP-tier results with structural content:
 * - Visible text 300-5000 chars
 * - Has <p> structure
 * - contentScore >= 35
 * Runs AFTER marker rules (markers refuse at any size).
 * @param {string} output - Raw output from fetch
 * @param {Object} opts - Options { tier, selector, format }
 * @param {string} _payload - Gated payload from _gatePayload (unused — HTTP tiers
 *   are gated on `output` alone; kept for signature symmetry with the browser rules)
 * @returns {{ok: boolean, reason: string}|null} Success result or null to continue
 */
function _checkSmallValidHttpGate(output, opts, _payload) {
  const { tier } = opts;
  // Resolved tier used by Rules 3.5 and 4 — 'auto' counts as browser-strict (V3)
  const resolvedTier =
    tier === 'balanced' || tier === 'heavy' || tier === 'auto' ? 'browser' : 'http';

  if (resolvedTier === 'http') {
    const quality = assessContentQuality(output);
    const visibleLen = _visibleText(output).length;
    if (
      visibleLen >= SMALL_VALID_MIN_CHARS &&
      visibleLen <= SMALL_VALID_MAX_CHARS &&
      _hasParagraphStructure(output) &&
      quality.contentScore >= SMALL_VALID_MIN_SCORE
    ) {
      return { ok: true, reason: null };
    }
  }
  return null;
}

/**
 * Rule 4a: Small-valid pages for JSON format.
 * Parseable envelope with NON-EMPTY string content field = valid at any size.
 * why: content:'' and content:'   ' previously exited 0 as JSON but 1 as markdown —
 * format-asymmetry bypass. Normalization matches Rule 5 (strip headings, collapse ws).
 * @param {string} output - Raw output from fetch
 * @returns {{ok: boolean, reason: string}|null} Success result or null to continue
 */
function _checkSmallValidJson(output) {
  try {
    const parsed = JSON.parse(output);
    if (
      typeof parsed?.content === 'string' &&
      parsed.content.replace(/^#+\s.*$/gm, '').replace(/\s+/g, '').length > 0
    ) {
      return { ok: true, reason: null };
    }
  } catch {
    /* fall through — malformed JSON hits size gates below */
  }
  return null;
}

/**
 * Rule 4b: Small-valid pages for HTML format.
 * DOM-structured visible text (≥1 element wrapping ≥30 chars of real text) = valid.
 * Runs AFTER marker rules (markers refuse at any size). Only active when
 * format === 'html' — a scoping cleanup so Rule 4b cannot undercut the
 * markdown floor when HTML isn't being requested.
 * @param {string} output - Raw output from fetch
 * @param {string} format - output format; only runs when 'html'
 * @returns {{ok: boolean, reason: string}|null} Success result or null to continue
 */
function _checkSmallValidHtml(output, format) {
  if (format !== 'html') return null;
  const visible = _visibleText(output);
  // why H1: test raw `output`, not `visible` — _visibleText strips all tags,
  // so the tag-structure regex can never match stripped text (dead-code before this fix).
  if (visible.length >= PARAGRAPH_MIN_CHARS && _HTML_TAG_REGEX.test(output)) {
    return { ok: true, reason: null };
  }
  return null;
}

/**
 * Rule 4c: Browser tier too-short check.
 * Browser tier + visible text length < 50 → too-short (unless selector).
 * Length NEVER fires alone — HTTP tiers are exempt (detector-leads rule).
 * why V3: 'auto' must be gated as browser-strict — autoEscalate may have
 * escalated to balanced/heavy and returned a near-empty browser render.
 * why V4: use _visibleText(payload).length for browser tiers — a browser-tier
 * challenge page can have large raw HTML but no visible content (JS shell/WAF).
 * @param {string} _output - Raw output from fetch (unused — the check measures
 *   `_visibleText(payload)`, not raw output)
 * @param {string} resolvedTier - 'browser' or 'http'
 * @param {string|undefined} selector - CSS selector if provided
 * @param {string} payload - Gated payload from _gatePayload
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkBrowserTooShort(_output, resolvedTier, selector, payload) {
  if (
    resolvedTier === 'browser' &&
    _visibleText(payload).length < TOO_SHORT_THRESHOLD &&
    !selector
  ) {
    return { ok: false, reason: 'too-short' };
  }
  return null;
}

/**
 * Rule 5: No-prose output rejection at ANY tier.
 * imdb serves plain fetch a 202 with an empty body: 0 raw chars convert to
 * '# \n\n' and escaped at explicit HTTP tiers via the detector-leads
 * exemption. Heading markers stripped + whitespace collapsed → zero means
 * the page has no prose AT ALL (only a title survived). A 2-char 'OK' status
 * page still passes — there are words, just few.
 * @param {string} payload - Gated payload from _gatePayload
 * @param {string|undefined} selector - CSS selector if provided
 * @returns {{ok: boolean, reason: string}|null} Failure result or null to continue
 */
function _checkNoProse(payload, selector) {
  if (!selector && payload.replace(/^#+\s.*$/gm, '').replace(/\s+/g, '').length === 0) {
    return { ok: false, reason: 'too-short' };
  }
  return null;
}

/**
 * Score converted output for content quality gates.
 * Runs AFTER formatOutput — the output is markdown/html/json, not raw HTML.
 * Every marker rule requires structural corroboration to avoid false-positives
 * on pages that QUOTE challenge text (e.g. Wikipedia articles about Cloudflare).
 * @param {string} output - final converted output
 * @param {{format?: string, tier?: string, selector?: string}} opts
 * @returns {{ok: boolean, reason: 'waf-challenge'|'captcha'|'login-wall'|'too-short'|null}}
 */
export function assessFinalOutput(output, opts = {}) {
  const { tier, selector, format } = opts;
  // why: gate the human-meaningful payload, not the format wrapper —
  // a JSON envelope is always >50 chars regardless of content
  const payload = _gatePayload(output, format);
  const poor = _isStructurallyPoor(payload);
  // Selector exemption: a .price selector legitimately yields 8 chars
  const lengthGate = !selector && poor;

  // Rule 1: WAF challenge detection
  const wafResult = _checkWafChallenge(output, lengthGate);
  if (wafResult) return wafResult;

  // Rule 2: Soft block detection
  const softBlockResult = _checkSoftBlock(output, lengthGate);
  if (softBlockResult) return softBlockResult;

  // Rule 3: Captcha and login-wall detection
  const captchaResult = _checkCaptchaLoginWall(output, lengthGate);
  if (captchaResult) return captchaResult;

  // Resolved tier used by Rules 3.5, 4, and 5 — 'auto' counts as browser-strict (V3)
  const resolvedTier =
    tier === 'balanced' || tier === 'heavy' || tier === 'auto' ? 'browser' : 'http';

  // Rule 3.5: Small-valid gate for HTTP tiers
  const httpGateResult = _checkSmallValidHttpGate(output, opts, payload);
  if (httpGateResult) return httpGateResult;

  // Rule 4a: Small-valid pages (JSON format)
  const jsonResult = _checkSmallValidJson(output);
  if (jsonResult) return jsonResult;

  // Rule 4b: Small-valid pages (HTML format)
  const htmlResult = _checkSmallValidHtml(output, format);
  if (htmlResult) return htmlResult;

  // Rule 4c: Browser tier too-short check
  const browserTooShortResult = _checkBrowserTooShort(output, resolvedTier, selector, payload);
  if (browserTooShortResult) return browserTooShortResult;

  // Rule 5: No-prose output rejection
  const noProseResult = _checkNoProse(payload, selector);
  if (noProseResult) return noProseResult;

  return { ok: true, reason: null };
}
