// SPDX-License-Identifier: MIT
/**
 * Turndown Rule Registry
 *
 * Centralized registry for turndown conversion rules.
 * Separated from format.mjs to keep format.mjs focused on output formatting.
 * Rules are registered lazily on first turndown instance creation.
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// SEC-AUDIT: strip tab/LF/CR before scheme test (FL-01 + FL-33) — module-level for reuse
const _stripSchemeProbe = (val) => String(val).replace(/[\t\n\r]/g, '');

let _TurndownModule = null;
function _getTurndown() {
  return _TurndownModule || (_TurndownModule = require('turndown'));
}

let _turndownInstance = null;

function _createTurndownInstance() {
  const instance = new (_getTurndown())({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    bulletListMarker: '-',
  });

  // why: strip data: URI links — they can embed arbitrary HTML/JS and pass through to markdown output
  instance.addRule('stripDataUri', {
    filter: (node) => node.tagName === 'A' && /^data:/i.test(node.getAttribute('href') || ''),
    replacement: () => '',
  });

  // why: strip data: URI images — same risk as data: URI links (MED-10)
  instance.addRule('stripDataUriImg', {
    filter: (node) => node.tagName === 'IMG' && /^data:/i.test(node.getAttribute('src') || ''),
    replacement: () => '',
  });

  // SEC: strip javascript:/vbscript:/livescript: URIs from links and images in Markdown output
  // SEC-AUDIT: strip tab/LF/CR before scheme test (FL-01 + FL-33) — uses module-level _stripSchemeProbe
  instance.addRule('stripDangerousUri', {
    filter: (node) => {
      const tag = node.tagName;
      if (tag === 'A') {
        // eslint-disable-next-line no-control-regex
        const href = _stripSchemeProbe(node.getAttribute('href') || '');
        return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(href);
      }
      if (tag === 'IMG') {
        // eslint-disable-next-line no-control-regex
        const src = _stripSchemeProbe(node.getAttribute('src') || '');
        return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(src);
      }
      return false;
    },
    // Keep link text for A, remove IMG entirely
    replacement: (content, node) => (node.tagName === 'A' ? content : ''),
  });

  return instance;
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
  const instance = new (_getTurndown())({
    headingStyle: options.headingStyle || 'atx',
    codeBlockStyle: options.codeBlockStyle || 'fenced',
    emDelimiter: options.emDelimiter || '*',
    bulletListMarker: options.bulletListMarker || '-',
  });

  // Apply all default rules
  instance.addRule('stripDataUri', {
    filter: (node) => node.tagName === 'A' && /^data:/i.test(node.getAttribute('href') || ''),
    replacement: () => '',
  });

  instance.addRule('stripDataUriImg', {
    filter: (node) => node.tagName === 'IMG' && /^data:/i.test(node.getAttribute('src') || ''),
    replacement: () => '',
  });

  instance.addRule('stripDangerousUri', {
    filter: (node) => {
      const tag = node.tagName;
      if (tag === 'A') {
        const href = _stripSchemeProbe(node.getAttribute('href') || '');
        return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(href);
      }
      if (tag === 'IMG') {
        const src = _stripSchemeProbe(node.getAttribute('src') || '');
        return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(src);
      }
      return false;
    },
    replacement: (content, node) => (node.tagName === 'A' ? content : ''),
  });

  return instance;
}

export function getTurndownRules() {
  return [
    {
      name: 'stripDataUri',
      filter: (node) => node.tagName === 'A' && /^data:/i.test(node.getAttribute('href') || ''),
      replacement: () => '',
    },
    {
      name: 'stripDataUriImg',
      filter: (node) => node.tagName === 'IMG' && /^data:/i.test(node.getAttribute('src') || ''),
      replacement: () => '',
    },
    {
      name: 'stripDangerousUri',
      filter: (node) => {
        const tag = node.tagName;
        if (tag === 'A') {
          const href = _stripSchemeProbe(node.getAttribute('href') || '');
          return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(href);
        }
        if (tag === 'IMG') {
          const src = _stripSchemeProbe(node.getAttribute('src') || '');
          return /^\s*(?:javascript|vbscript|livescript)\s*:/i.test(src);
        }
        return false;
      },
      replacement: (content, node) => (node.tagName === 'A' ? content : ''),
    },
  ];
}
