// SPDX-License-Identifier: MIT
// ─── Selector Guard Tests ─────────────────────────────────────────────────────
// RED first: these assert the pure-JS selector validator (selector-guard.mjs)
// rejects selector complexity that drives domutils/css-select DoS, and accepts
// legitimately tricky attribute blocks and combinator shapes.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateSelector } from '../lib/selector-guard.mjs';
import { FORMAT_INVALID, EXTRACTION_FAILED } from '../lib/errors.mjs';

function throwsInvalid(selector, fn = () => validateSelector(selector)) {
  assert.throws(fn, (err) => err.code === FORMAT_INVALID && err instanceof Error);
}

function throwsExtractionFailed(selector) {
  assert.throws(
    () => validateSelector(selector, { errorCode: EXTRACTION_FAILED }),
    (err) => err.code === EXTRACTION_FAILED,
  );
}

describe('selector-guard — length', () => {
  it('accepts a selector at exactly 200 chars', () => {
    const result = validateSelector('a'.repeat(200));
    assert.strictEqual(result, 'a'.repeat(200));
  });

  it('rejects a selector at 201 chars', () => {
    throwsInvalid('a'.repeat(201));
  });

  it('rejects non-strings and empty', () => {
    assert.throws(
      () => validateSelector(undefined),
      (e) => e.code === FORMAT_INVALID,
    );
    assert.throws(
      () => validateSelector(null),
      (e) => e.code === FORMAT_INVALID,
    );
    assert.throws(
      () => validateSelector(123),
      (e) => e.code === FORMAT_INVALID,
    );
    assert.throws(
      () => validateSelector(''),
      (e) => e.code === FORMAT_INVALID,
    );
  });

  it('propagates a caller-supplied error code (EXTRACTION_FAILED)', () => {
    throwsExtractionFailed('a'.repeat(201));
  });
});

describe('selector-guard — attribute blocks (quotes, escapes, brackets)', () => {
  const VALID = [
    '[attr~="val"]',
    "[attr='~']",
    '[attr~="a]b"]',
    '[data-x="foo\\\\"]', // escaped backslash inside a quoted value, then closes
  ];

  for (const s of VALID) {
    it(`accepts ${s}`, () => {
      assert.strictEqual(validateSelector(s), s);
    });
  }
});

describe('selector-guard — general sibling combinator (~), per comma branch', () => {
  it('accepts one ~ per comma branch: a ~ b, c ~ d', () => {
    assert.strictEqual(validateSelector('a ~ b, c ~ d'), 'a ~ b, c ~ d');
  });

  it('rejects chained ~ in one branch: a ~ b ~ c', () => {
    throwsInvalid('a ~ b ~ c');
  });

  it('rejects ~ inside a selector-taking pseudo-class: a:is(b ~ c) ~ d', () => {
    throwsInvalid('a:is(b ~ c) ~ d');
  });

  it('rejects ~ inside a selector-taking pseudo even without outer ~: a:is(b ~ c)', () => {
    throwsInvalid('a:is(b ~ c)');
  });
});

describe('selector-guard — functional pseudo-class nesting (> 3 rejected)', () => {
  it('accepts nesting depth 3: :is(:not(:has(a)))', () => {
    assert.strictEqual(validateSelector(':is(:not(:has(a)))'), ':is(:not(:has(a)))');
  });

  it('rejects nesting depth 4: :IS(:not(:has(:where(a))))', () => {
    throwsInvalid(':IS(:not(:has(:where(a))))');
  });

  it('rejects mixed-case deep nesting: :Where(:is(:not(:has(a))))', () => {
    throwsInvalid(':Where(:is(:not(:has(a))))');
  });
});

describe('selector-guard — fails closed on unclosed input', () => {
  const INVALID = [
    'div[attr="unclosed', // unclosed string
    "div[attr='unclosed", // unclosed string
    'div[[[', // unclosed brackets
    ':has(', // unclosed paren
    'a:is(b', // unclosed paren (pseudo never closes)
    '/* unclosed comment', // unclosed comment
    'a ~', // trailing combinator is legal-ish but keep as valid? no—skip
  ];

  for (const s of INVALID.slice(0, 6)) {
    it(`rejects ${JSON.stringify(s)}`, () => {
      throwsInvalid(s);
    });
  }
});

describe('selector-guard — malformed shapes', () => {
  it('rejects div[[[', () => {
    throwsInvalid('div[[[');
  });

  it('rejects :has(', () => {
    throwsInvalid(':has(');
  });

  it('accepts ordinary repo selectors', () => {
    const OK = [
      '.target',
      'div.container',
      'h1',
      'a[href]',
      'meta[property="og:title"]',
      ':is(.author,.byline)',
      'nav, footer, header, aside, .sidebar',
    ];
    for (const s of OK) assert.strictEqual(validateSelector(s), s);
  });
});

describe('selector-guard — tokenizer bypass regressions', () => {
  // Fix A: backslash escapes do not apply inside /* ... */ comments
  it('rejects comment desync via backslash: /*\\*/ a ~ b ~ c /* */', () => {
    throwsInvalid('/*\\*/ a ~ b ~ c /* */');
  });

  // Fix B: comma inside parens does not reset the per-branch tilde count
  it('rejects comma inside pseudo resetting tilde: a ~ :lang(en, fr) ~ b', () => {
    throwsInvalid('a ~ :lang(en, fr) ~ b');
  });

  // Fix C: CSS escape bypasses in pseudo-class names
  it('rejects unicode-escape pseudo: :\\69s(a)', () => {
    throwsInvalid(':\\69s(a)');
  });

  it('rejects escaped pseudo: :i\\s(a)', () => {
    throwsInvalid(':i\\s(a)');
  });

  it('rejects escaped pseudo: :\\6e ot(a)', () => {
    throwsInvalid(':\\6e ot(a)');
  });

  // :IS() must be recognized via name.toLowerCase() so tilde inside is rejected
  it('rejects tilde inside mixed-case pseudo :IS(a ~ b)', () => {
    throwsInvalid(':IS(a ~ b)');
  });

  // Fix D: colon inside [...] is literal, not a pseudo-class
  it('accepts colon inside attribute block: [attr=foo:is(bar)]', () => {
    assert.strictEqual(validateSelector('[attr=foo:is(bar)]'), '[attr=foo:is(bar)]');
  });

  // Fix E: dangling trailing backslash — a lone `\` at end of input is malformed.
  // `a\\` (escaped backslash) is valid CSS and correctly passes.
  it('rejects dangling trailing backslash: a\\', () => {
    throwsInvalid('a\\');
  });

  it('accepts escaped backslash: a\\\\', () => {
    assert.strictEqual(validateSelector('a\\\\'), 'a\\\\');
  });
});
