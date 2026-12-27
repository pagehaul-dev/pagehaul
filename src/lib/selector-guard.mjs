// SPDX-License-Identifier: MIT
// ─── Selector Guard ───────────────────────────────────────────────────────────
// Zero-dependency pure-JS CSS selector validator. Single-pass tokenizer: no regex
// shortcuts. Fails closed on unclosed quotes, brackets, parens, and on selector
// complexity that drives the domutils/css-select DoS shapes (removeSubsets()
// multi-node .find(), deep pseudo-class nesting, unbounded general-sibling chains).
// Used by format-pipeline.mjs, extract.mjs and sanitize-html.mjs so every selector
// reaching cheerio passes one shared rule.
import { PagehaulError, FORMAT_INVALID } from './errors.mjs';

// Selector-taking functional pseudo-classes (case-insensitive). Their argument is a
// selector list, so a `~` inside them and deep nesting both drive the domutils DoS
// shapes we mitigate. `:nth-child`/`:nth-last-child` are included because of their
// `... of <selector>` form.
const SELECTOR_PSEUDOS = new Set([
  'is',
  'not',
  'has',
  'where',
  'matches',
  '-webkit-any',
  '-moz-any',
  'nth-child',
  'nth-last-child',
]);

const MAX_SELECTOR_LEN = 200;
const MAX_PSEUDO_NESTING = 3;
const MAX_TILDE_PER_BRANCH = 1;

function _isSelectorPseudo(name) {
  return SELECTOR_PSEUDOS.has(name.toLowerCase());
}

// Read a pseudo-class name starting at index i (right after the ':').
// Returns { name, nextIndex } where nextIndex points at the char after the name.
function _readPseudoName(selector, i) {
  let j = i;
  const len = selector.length;
  while (j < len) {
    const ch = selector[j];
    if (
      (ch >= 'a' && ch <= 'z') ||
      (ch >= 'A' && ch <= 'Z') ||
      (ch >= '0' && ch <= '9') ||
      ch === '-' ||
      ch === '_'
    ) {
      j++;
      continue;
    }
    break;
  }
  return { name: selector.slice(i, j), nextIndex: j };
}

function _fail(errorCode, reason) {
  throw new PagehaulError(errorCode, `Invalid selector: ${reason}`);
}

/**
 * Validate a CSS selector for DoS-safety before handing it to cheerio/domutils.
 * Throws PagehaulError on any rejection; returns the selector unchanged when valid.
 * @param {string} selector - CSS selector string
 * @param {Object} [opts]
 * @param {string} [opts.errorCode=FORMAT_INVALID] - PagehaulError code to throw
 * @returns {string} the validated selector
 */
export function validateSelector(selector, { errorCode = FORMAT_INVALID } = {}) {
  if (typeof selector !== 'string' || selector.length === 0) {
    _fail(errorCode, 'selector must be a non-empty string');
  }
  if (selector.length > MAX_SELECTOR_LEN) {
    _fail(errorCode, `too long (max ${MAX_SELECTOR_LEN} chars, got ${selector.length})`);
  }

  const len = selector.length;
  let inComment = false;
  let inString = null; // null | '"' | "'"
  let bracketDepth = 0;
  let parenDepth = 0;
  // Stack of selector-taking pseudo-classes: { name, closeAtParenDepth }
  const pseudoStack = [];
  let tildeCount = 0; // general-sibling `~` count in the current comma branch

  let i = 0;
  while (i < len) {
    const ch = selector[i];
    const next = selector[i + 1];

    // CSS has no backslash escapes inside /* ... */ comments — check comment first
    // so `/*\*/` doesn't consume `*/` as an escape and desync the tokenizer.
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // Backslash escape consumes the next char verbatim (\\ pair, \" , \' , etc.).
    // A dangling trailing backslash (nothing after it) is malformed — fail closed.
    if (ch === '\\') {
      if (i + 1 >= len) _fail(errorCode, 'dangling trailing backslash');
      i += 2;
      continue;
    }

    if (inString) {
      if (ch === inString) {
        inString = null;
      }
      i++;
      continue;
    }

    // Inside [...], treat :, ,, (, ) as literal (atomic block; only strings/escapes
    // and ] are processed). Stops `:` inside attributes from being misread as a
    // pseudo-class and `,` from resetting the per-branch tilde count.
    if (bracketDepth > 0 && (ch === ':' || ch === ',' || ch === '(' || ch === ')')) {
      i++;
      continue;
    }

    // Outside comment/string: structural characters.
    if (ch === '/' && next === '*') {
      inComment = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      i++;
      continue;
    }
    if (ch === '[') {
      bracketDepth++;
      i++;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth === 0) _fail(errorCode, 'unmatched closing bracket');
      bracketDepth--;
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (
        pseudoStack.length &&
        parenDepth === pseudoStack[pseudoStack.length - 1].closeAtParenDepth
      ) {
        pseudoStack.pop();
      }
      parenDepth--;
      if (parenDepth < 0) _fail(errorCode, 'unmatched closing paren');
      i++;
      continue;
    }
    if (ch === ',') {
      // Only reset the per-branch tilde count at the top level — a comma inside
      // :lang(en, fr) or [...] is not a branch separator.
      if (parenDepth === 0 && bracketDepth === 0) tildeCount = 0;
      i++;
      continue;
    }
    if (ch === '~') {
      // `~` inside an attribute block ([attr~="val"]) is the operator, not a combinator.
      if (bracketDepth > 0) {
        i++;
        continue;
      }
      // `~` inside a selector-taking pseudo-class is always rejected.
      if (pseudoStack.length) {
        _fail(errorCode, 'general sibling combinator inside functional pseudo-class');
      }
      tildeCount++;
      if (tildeCount > MAX_TILDE_PER_BRANCH) {
        _fail(errorCode, `more than ${MAX_TILDE_PER_BRANCH} general sibling combinator per branch`);
      }
      i++;
      continue;
    }

    // Pseudo-class: ':' followed by a name then '('.
    if (ch === ':') {
      const { name, nextIndex } = _readPseudoName(selector, i + 1);
      // Block CSS escape bypasses in pseudo-class names (:\69s, :i\s, :\6e ot) — fail closed.
      if (nextIndex < len && selector[nextIndex] === '\\') {
        _fail(errorCode, 'CSS escape in pseudo-class name');
      }
      if (name && nextIndex < len && selector[nextIndex] === '(' && _isSelectorPseudo(name)) {
        const depth = pseudoStack.length + 1;
        if (depth > MAX_PSEUDO_NESTING) {
          _fail(errorCode, `functional pseudo-class nesting exceeds ${MAX_PSEUDO_NESTING}`);
        }
        pseudoStack.push({ name, closeAtParenDepth: parenDepth + 1 });
        parenDepth++; // account for the '(' we consume below
        i = nextIndex + 1; // skip past '('
        continue;
      }
      i++;
      continue;
    }

    i++;
  }

  if (inComment) _fail(errorCode, 'unclosed comment');
  if (inString) _fail(errorCode, 'unclosed string');
  if (bracketDepth !== 0) _fail(errorCode, 'unclosed bracket');
  if (parenDepth !== 0) _fail(errorCode, 'unclosed paren');

  return selector;
}
