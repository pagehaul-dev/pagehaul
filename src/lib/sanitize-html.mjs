// SPDX-License-Identifier: MIT
// ─── Shared HTML Sanitization ────────────────────────────────────────────────
// Single source of truth for tag/attribute allowlists and the enforcement loop
// that strips dangerous content. Both format.mjs (cleanHtmlFrom$) and extract.mjs
// (_sanitizeFragment) route through this module.

import { validateSelector } from './selector-guard.mjs';
import { FORMAT_INVALID } from './errors.mjs';

export const ALLOWED_TAGS = new Set([
  // structure
  'html',
  'head',
  'body',
  'title',
  'main',
  'nav',
  'header',
  'footer',
  'aside',
  // headings + text
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'a',
  'img',
  'picture',
  'source',
  'blockquote',
  'pre',
  'code',
  'em',
  'strong',
  'span',
  'div',
  'section',
  'article',
  'figure',
  'figcaption',
  'details',
  'summary',
  // lists
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  // tables
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  // inline + misc
  'br',
  'hr',
  'sup',
  'sub',
  'small',
  'del',
  'ins',
  'mark',
  'time',
  'abbr',
  'cite',
  'q',
  'kbd',
  'samp',
  'var',
  'b',
  'i',
  'u',
  's',
  'wbr',
]);

export const ALLOWED_ATTR = new Set([
  'href',
  'src',
  'alt',
  'title',
  'width',
  'height',
  'class',
  'id',
  'colspan',
  'rowspan',
  'start',
  'type',
  'value',
  'datetime',
  'cite',
  'lang',
  'dir',
  'target',
  'rel',
  'open',
  'headers',
  'scope',
  'abbr',
  'align',
  'valign',
  'span',
  // Required for Pass 4 hidden content detection (must survive Pass 1)
  'hidden',
  'aria-hidden',
  'style',
]);

const _URL_ATTR = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'cite']);
const _ON_RE = /^on/i;
// Bad schemes with optional whitespace between letters (e.g., "java script:", "java\tscript:")
// We normalize by removing all whitespace before the colon, then test.
const _BAD_SCHEMES = ['javascript', 'vbscript', 'livescript', 'file'];

// CSS expression pattern for style attribute — catches expression(...), -moz-binding, etc.
// No 'g' flag: .test() with 'g' mutates lastIndex and breaks repeated calls on same regex instance.
const _CSS_EXPRESSION_RE = /expression\s*\(|behavior\s*:|-moz-binding\s*:/i;
// CSS URI payloads in style attributes — javascript:/data: URLs smuggled through url().
// Same class as _CSS_EXPRESSION_RE: strip the whole attribute when the value carries
// a scheme-bearing url() the allowlist cannot admit.
const _CSS_URI_RE = /url\s*\(\s*['"]?\s*(?:javascript|vbscript|livescript|data)\s*:/i;

// Boilerplate class patterns for Pass 4 semantic cleanup
// Matches common CMP, ad, tracking, and utility class prefixes
const _BOILERPLATE_CLASS_RE =
  /^(cmp-|ad-|advert|tracking|analytics|cookie|consent|banner|popup|modal|overlay|visually-hidden|sr-only|screen-reader|u-|util-)/i;

// Hidden content removal in Pass 4 iterates manually (attribute variations:
// quotes, case, whitespace) instead of a selector — see the Pass 4 block below.

// Void/self-closing elements that should never be removed even if empty
const _VOID_TAGS = new Set([
  'br',
  'hr',
  'img',
  'input',
  'meta',
  'link',
  'source',
  'track',
  'wbr',
  'area',
  'base',
  'col',
  'embed',
  'param',
]);

// Normalize a URL value for scheme checking: remove all whitespace and control chars
// before the first colon, then lowercase. This defeats "java script:", "java\tscript:",
// "jav\na script:", etc. while preserving legitimate URLs like "https://example.com".
// Also strips U+FFFD (replacement character) which cheerio converts null bytes to.
function _normalizeScheme(val) {
  const colonIdx = val.indexOf(':');
  if (colonIdx === -1) return val.toLowerCase();
  // Remove all whitespace/control chars + replacement char from scheme portion only
  const scheme = val.slice(0, colonIdx).replace(/[\s\u0000-\u001f\u007f-\u009f\uFFFD]/g, ''); // eslint-disable-line no-control-regex
  return scheme.toLowerCase() + val.slice(colonIdx);
}

// Normalize a CSS style value before scheme/content testing: strip /*...*/
// comments (including unclosed /* to EOF), decode CSS backslash/hex escapes
// (consuming the single optional trailing whitespace char per CSS Syntax L3),
// re-strip comments that escapes may have synthesized, then strip whitespace
// and control chars. Clamp invalid code points (0, >0x10FFFF, surrogates) to
// U+FFFD so \\ffffff / \\110000 cannot throw RangeError. Lowercase the result
// so Pass 4 matches DISPLAY:none / VISIBILITY:hidden case-insensitively.
// Defeats obfuscation like "dis/*c*/play:none",
// "dis\\70lay:none", "ex/*/*/pression(...)", "url(jav\\61script:...)".
function _normalizeCss(val) {
  if (!val) return '';
  let css = val
    // Strip closed block comments /*...*/
    .replace(/\/\*[\s\S]*?\*\//g, '')
    // Strip unclosed comment /* to EOF
    .replace(/\/\*[\s\S]*$/, '')
    // Decode CSS hex escapes \1-6hex (one optional trailing whitespace consumed)
    .replace(/\\[0-9a-fA-F]{1,6}\s?/g, (esc) => {
      const cp = Number.parseInt(esc.slice(1).replace(/\s$/, ''), 16);
      const clamped =
        cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
          ? '\uFFFD'
          : String.fromCodePoint(cp);
      return clamped;
    })
    // Drop backslash before non-hex escaped chars (\* -> *)
    .replace(/\\(.)/g, (_, ch) => ch);
  // Re-strip comments in case escapes synthesized /* ... */
  css = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\*[\s\S]*$/, '');
  // eslint-disable-next-line no-control-regex
  return css.replace(/[\s\u0000-\u001f\u007f-\u009f\uFEFF]/g, '').toLowerCase();
}

// ─── Enforcement function ─────────────────────────────────────────────────────
// Runs the four-pass cheerio sanitization on a loaded cheerio instance.
// @param {import('cheerio').CheerioAPI} $ - the cheerio API function (getCheerio().load(html))
// @param {import('cheerio').Cheerio|object} [rootOrOpts] - root element to scope sanitization to (optional) OR options object (backward compat)
// @param {object} [opts] - options object (when root is provided)
// @param {boolean} [opts.allowDataUri=false] - preserve data: URIs in URL attributes
// @param {string} [opts.removeSelector=''] - CSS selector for subtrees to remove outright
// @returns {string} the sanitized HTML
// Callers: format.mjs:cleanHtmlFrom$ (line ~307), extract.mjs:_sanitizeFragment
export function sanitizeHtml$($, rootOrOpts, opts = {}) {
  // Backward compat: detect if 2nd arg is root (cheerio object with .find) or options
  const hasFind = typeof rootOrOpts?.find === 'function';
  const root = hasFind ? rootOrOpts : null;
  // If 2nd arg is root, options are in 3rd arg (opts).
  // If 2nd arg is plain object (not root), use it as options.
  // If 2nd arg is undefined/null, use 3rd arg (opts) as options.
  const isPlainOptions =
    !hasFind && rootOrOpts && typeof rootOrOpts === 'object' && !Array.isArray(rootOrOpts);
  const options = hasFind ? opts : isPlainOptions ? rootOrOpts : opts || {};
  const { allowDataUri = false, removeSelector = '' } = options;

  // Get all elements within root scope (or all elements if no root)
  const $all = root ? root.find('*') : $('*');

  // Pass 1: strip on* handlers, non-allowed attributes, dangerous URL schemes.
  $all.each((_, el) => {
    for (const attr of Object.keys(el.attribs || {})) {
      if (_ON_RE.test(attr) || !ALLOWED_ATTR.has(attr)) {
        $(el).removeAttr(attr);
        continue;
      }
      if (!_URL_ATTR.has(attr)) {
        // Pass 1b: CSS expression/URI checks for style attributes
        if (attr === 'style') {
          const styleVal = el.attribs[attr];
          if (styleVal) {
            const normStyle = _normalizeCss(styleVal);
            if (_CSS_EXPRESSION_RE.test(normStyle) || _CSS_URI_RE.test(normStyle)) {
              $(el).removeAttr(attr);
            }
          }
        }
        continue;
      }
      let val = el.attribs[attr];
      try {
        // Repeatedly decode until no more percent-encoding (handles double-encoded URIs)
        let prev;
        do {
          prev = val;
          val = decodeURIComponent(val);
        } while (val !== prev && /%[0-9a-fA-F]{2}/.test(val));
      } catch {
        // decodeURIComponent is all-or-nothing: one malformed % aborts the whole
        // value and would let an encoded dangerous scheme survive on the raw
        // value. Bounded lenient decode (up to 4 passes): decode valid UTF-8
        // byte runs, leaving invalid sequences untouched, then strip malformed
        // % tokens so they cannot sit between a scheme name and its colon
        // (e.g. jav%61script%zz: → javascript:).
        let passes = 0;
        while (passes++ < 4 && /%[0-9a-fA-F]{2}/.test(val)) {
          val = val.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
            try {
              return decodeURIComponent(run);
            } catch {
              return run;
            }
          });
        }
        // Strip any remaining malformed % tokens on the validation copy only.
        val = val.replace(/%[^0-9a-fA-F]{0,2}/g, '');
      }
      // Strip leading control chars (tab, LF, CR, etc.) that could bypass scheme check
      // eslint-disable-next-line no-control-regex
      val = val.replace(/^[\u0000-\u001f\u007f]+/, '');
      // Normalize scheme: remove internal whitespace/control chars before colon
      // to catch "java script:", "java\tscript:", etc.
      const norm = _normalizeScheme(val);
      const isBadScheme = _BAD_SCHEMES.some((s) => norm.startsWith(s + ':'));
      if (isBadScheme || (!allowDataUri && /^\s*data\s*:/i.test(norm))) {
        $(el).removeAttr(attr);
      }
    }
  });

  // Pass 2: force rel=noopener on target="_blank"
  $all.each((_, el) => {
    if (el.attribs?.target && /^\s*_blank\s*$/i.test(el.attribs.target)) {
      $(el).attr('rel', 'noopener noreferrer');
    }
  });

  // Pass 3: unwrap non-allowed tags
  // Executable/inert containers (script, style, noscript, template) are dropped
  // outright — their raw text is dangerous for direct callers. Benign custom or
  // unknown tags are still unwrapped so their text content survives.
  const _DROP_CONTAINERS = new Set(['script', 'style', 'noscript', 'template']);
  $all.each((_, el) => {
    const tag = el.tagName?.toLowerCase();
    if (tag && !ALLOWED_TAGS.has(tag)) {
      if (_DROP_CONTAINERS.has(tag)) {
        $(el).remove();
      } else {
        $(el).replaceWith($(el).contents());
      }
    }
  });

  // Caller-specified subtrees removed outright
  if (removeSelector) {
    validateSelector(removeSelector, { errorCode: FORMAT_INVALID });
    // Never call .find() on a multi-node collection — drives domutils removeSubsets()
    // quadratic DoS. Scope descendants per single root node instead (keeps
    // descendant-only semantics: root itself is never removed even if it matches).
    if (root) {
      root.each((_, el) => $(el).find(removeSelector).remove());
    } else {
      $(removeSelector).remove();
    }
  }

  // Pass 4: Semantic cleanup (runs after Pass 3 unwrap)
  // Remove empty elements, strip boilerplate classes, remove hidden content

  // Remove empty elements (no text, no children, no meaningful attrs)
  // Skip void/self-closing tags which are valid without content
  $all.each((_, el) => {
    const $el = $(el);
    const tag = el.tagName?.toLowerCase();
    if (tag && _VOID_TAGS.has(tag)) return;
    const text = $el.text().trim();
    const hasChildren = $el.children().length > 0;
    const hasMeaningfulAttrs = [
      'id',
      'class',
      'href',
      'src',
      'alt',
      'title',
      'datetime',
      'cite',
    ].some((a) => $el.attr(a));
    if (!text && !hasChildren && !hasMeaningfulAttrs) {
      $el.remove();
    }
  });

  // Strip boilerplate classes (CMP, ad, tracking, utility)
  $all.each((_, el) => {
    const $el = $(el);
    const classes = (el.attribs?.class || '')
      .split(/\s+/)
      .filter((c) => !_BOILERPLATE_CLASS_RE.test(c));
    const originalClasses = (el.attribs?.class || '').split(/\s+/);
    if (classes.length !== originalClasses.length) {
      classes.length ? $el.attr('class', classes.join(' ')) : $el.removeAttr('class');
    }
  });

  // Remove hidden content (aria-hidden, display:none, visibility:hidden)
  // Use manual iteration to handle attribute variations (quotes, case, whitespace)
  $all.each((_, el) => {
    const $el = $(el);
    const attribs = el.attribs || {};
    // Check aria-hidden="true" or aria-hidden='true'
    const ariaHidden = attribs['aria-hidden'];
    if (ariaHidden && /^\s*true\s*$/i.test(ariaHidden)) {
      $el.remove();
      return;
    }
    // Check hidden attribute (boolean attribute)
    if ('hidden' in attribs) {
      $el.remove();
      return;
    }
    // Check style for display:none / visibility:hidden. Normalize CSS comments
    // and escapes first, then match the property by name — avoids missing
    // obfuscated values (dis/*c*/play:none, dis\64play:none) and over-matching
    // unrelated properties (x-display:none).
    const style = _normalizeCss(attribs.style || '');
    const hidden = style.split(';').some((decl) => {
      const colon = decl.indexOf(':');
      if (colon === -1) return false;
      const prop = decl.slice(0, colon);
      const value = decl.slice(colon + 1);
      if (prop === 'display') return /^none(?:$|[!\s])/i.test(value);
      if (prop === 'visibility') return /^hidden(?:$|[!\s])/i.test(value);
      return false;
    });
    if (hidden) {
      $el.remove();
      return;
    }
  });

  return $.html();
}
