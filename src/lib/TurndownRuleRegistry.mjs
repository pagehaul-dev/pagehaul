// SPDX-License-Identifier: MIT
/**
 * Turndown Rule Registry
 *
 * Centralized registry for turndown conversion rules.
 * Separated from format.mjs to keep format.mjs focused on output formatting.
 * Rules are registered lazily on first turndown instance creation.
 *
 * All three construction paths (default instance, custom instance, rule export)
 * register the SAME rule objects from turndownRules() — the copies used to drift,
 * and the custom-instance copy once dropped the scheme-probe normalization below.
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// Strip ASCII/C1 control chars, U+FFFD, BOM and all whitespace (leading +
// internal within the scheme before ':') so obfuscated schemes like
// "java\tscript:", " java script:" and "data :text/html" normalize before
// scheme testing. Browsers ignore these characters inside a scheme, so the
// normalization is the obfuscation defense, not cosmetics.
const _stripSchemeProbe = (val) => {
  const s = String(val).replace(/[\u0000-\u001f\u007f-\u009f\ufeff\ufffd]/g, ''); // eslint-disable-line no-control-regex
  const colonIdx = s.indexOf(':');
  if (colonIdx === -1) return s.replace(/\s/g, '');
  // Browsers ignore whitespace inside a scheme; collapse internal spaces before ':'
  return s.slice(0, colonIdx).replace(/\s/g, '') + s.slice(colonIdx);
};

const _DANGEROUS_SCHEME_RE = /^\s*(?:javascript|vbscript|livescript)\s*:/i;

function _isDangerousUri(node) {
  const tag = node.tagName;
  if (tag === 'A') {
    return _DANGEROUS_SCHEME_RE.test(_stripSchemeProbe(node.getAttribute('href') || ''));
  }
  if (tag === 'IMG') {
    return _DANGEROUS_SCHEME_RE.test(_stripSchemeProbe(node.getAttribute('src') || ''));
  }
  return false;
}

/**
 * The single shared rule set. Every turndown instance gets these exact objects.
 * @returns {{name: string, filter: Function, replacement: Function}[]}
 */
export function turndownRules() {
  return [
    {
      // why: data: URI links can embed arbitrary HTML/JS and pass through to markdown output
      name: 'stripDataUri',
      filter: (node) =>
        node.tagName === 'A' && /^data:/i.test(_stripSchemeProbe(node.getAttribute('href') || '')),
      replacement: () => '',
    },
    {
      // why: data: URI images carry the same risk as data: URI links (MED-10)
      name: 'stripDataUriImg',
      filter: (node) =>
        node.tagName === 'IMG' && /^data:/i.test(_stripSchemeProbe(node.getAttribute('src') || '')),
      replacement: () => '',
    },
    {
      // SEC: strip javascript:/vbscript:/livescript: URIs from links and images in Markdown output
      name: 'stripDangerousUri',
      filter: _isDangerousUri,
      // Keep link text for A, remove IMG entirely
      replacement: (content, node) => (node.tagName === 'A' ? content : ''),
    },
  ];
}

let _TurndownModule = null;
function _getTurndown() {
  return _TurndownModule || (_TurndownModule = require('turndown'));
}

function _applyRules(instance) {
  for (const rule of turndownRules()) instance.addRule(rule.name, rule);
  return instance;
}

let _turndownInstance = null;

function _createTurndownInstance() {
  return _applyRules(
    new (_getTurndown())({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
      bulletListMarker: '-',
    }),
  );
}

export function getTurndownInstance() {
  if (!_turndownInstance) {
    _turndownInstance = _createTurndownInstance();
  }
  return _turndownInstance;
}

export function resetTurndownInstance() {
  _turndownInstance = null;
}

export function createCustomTurndownInstance(options = {}) {
  return _applyRules(
    new (_getTurndown())({
      headingStyle: options.headingStyle || 'atx',
      codeBlockStyle: options.codeBlockStyle || 'fenced',
      emDelimiter: options.emDelimiter || '*',
      bulletListMarker: options.bulletListMarker || '-',
    }),
  );
}

export function getTurndownRules() {
  return turndownRules();
}
