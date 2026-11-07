// SPDX-License-Identifier: MIT
// ─── Shared HTML Sanitization ────────────────────────────────────────────────
// Single source of truth for tag/attribute allowlists and the enforcement loop
// that strips dangerous content. Both format.mjs (cleanHtmlFrom$) and extract.mjs
// (_sanitizeFragment) route through this module.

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
]);

const _URL_ATTR = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'cite']);
const _ON_RE = /^on/i;
const _BAD_SCHEME_RE = /^\s*(?:javascript|vbscript|livescript)\s*:/i;

// SEC-AUDIT: strip tab/LF/CR before scheme test — adversarial href/src like
// "java\tscript:alert(1)" bypass the ^\s* guard because \t is not \s in the
// pattern context (FL-01 + FL-33). The probe must be sanitized before the test.
function _stripSchemeProbe(val) {
  return String(val).replace(/[\t\n\r]/g, '');
}

// ─── Enforcement function ─────────────────────────────────────────────────────
// Runs the three-pass cheerio sanitization on a loaded cheerio instance.
// @param {import('cheerio').CheerioAPI} $ - the cheerio API function (getCheerio().load(html))
// @param {string|Element} [root] - root element to scope sanitization to (optional)
// @param {object} [opts]
// @param {boolean} [opts.allowDataUri=false] - preserve data: URIs in URL attributes
// @param {string} [opts.removeSelector=''] - CSS selector for subtrees to remove outright
// @returns {string} the sanitized HTML
// Callers: format.mjs:cleanHtmlFrom$ (line ~307), extract.mjs:_sanitizeFragment
export function sanitizeHtml$($, root, { allowDataUri = false, removeSelector = '' } = {}) {
  // Pass 1: strip on* handlers, non-allowed attributes, dangerous URL schemes.
  $(root ? $(root).find('*') : '*').each((_, el) => {
    for (const attr of Object.keys(el.attribs || {})) {
      if (_ON_RE.test(attr) || !ALLOWED_ATTR.has(attr)) {
        $(el).removeAttr(attr);
        continue;
      }
      if (!_URL_ATTR.has(attr)) continue;
      let val;
      try {
        val = decodeURIComponent(el.attribs[attr]);
      } catch {
        val = el.attribs[attr];
      }
      // Strip leading control chars (tab, LF, CR, etc.) that could bypass scheme check
      // eslint-disable-next-line no-control-regex
      val = val.replace(/^[\u0000-\u001f\u007f]+/, '');
      if (_BAD_SCHEME_RE.test(val) || (!allowDataUri && /^\s*data\s*:/i.test(val))) {
        $(el).removeAttr(attr);
      }
    }
  });

  // Pass 2: force rel=noopener on target="_blank"
  $(root ? $(root).find('*') : '*').each((_, el) => {
    if (el.attribs?.target && /^\s*_blank\s*$/i.test(el.attribs.target)) {
      $(el).attr('rel', 'noopener noreferrer');
    }
  });

  // Pass 3: unwrap non-allowed tags
  $(root ? $(root).find('*') : '*').each((_, el) => {
    const tag = el.tagName?.toLowerCase();
    if (tag && !ALLOWED_TAGS.has(tag)) {
      $(el).replaceWith($(el).contents());
    }
  });

  // Caller-specified subtrees removed outright
  if (removeSelector) {
    $(removeSelector).remove();
  }

  return $.html();
}
