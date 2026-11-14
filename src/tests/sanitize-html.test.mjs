// SPDX-License-Identifier: MIT
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { getCheerio } from '../lib/lazy-deps.mjs';
import { sanitizeHtml$, ALLOWED_TAGS, ALLOWED_ATTR } from '../lib/sanitize-html.mjs';

const $ = getCheerio();

// ─── Pass 0: Text Content XSS Sanitization ───────────────────────────────────────

describe('Pass 0: text content XSS sanitization', () => {
  const CASES = [
    {
      name: 'javascript: in text',
      input: '<p>Click javascript:alert(1) here</p>',
      expectedNotContains: 'javascript:alert',
    },
    {
      name: 'vbscript: in text',
      input: '<p>vbscript:msgbox(1)</p>',
      expectedNotContains: 'vbscript:',
    },
    { name: 'onload= in text', input: '<p>onload=steal()</p>', expectedNotContains: 'onload=' },
    { name: 'alert() in text', input: '<p>alert("xss")</p>', expectedNotContains: 'alert("xss")' },
    { name: 'eval() in text', input: '<p>eval(code)</p>', expectedNotContains: 'eval(code)' },
    {
      name: 'expression() in text',
      input: '<p>expression(alert(1))</p>',
      expectedNotContains: 'expression',
    },
    {
      name: 'url(javascript) in text',
      input: '<p>url("javascript:bad")</p>',
      expectedNotContains: 'javascript',
    },
    {
      name: 'normal text preserved',
      input: '<p>This is normal text content</p>',
      expectedContains: 'normal text content',
    },
  ];

  for (const tc of CASES) {
    it(`strips ${tc.name}`, () => {
      const $test = $.load(tc.input);
      sanitizeHtml$($test);
      const output = $test.html();
      if (tc.expectedNotContains)
        assert.ok(
          !output.includes(tc.expectedNotContains),
          `Should not contain ${tc.expectedNotContains}`,
        );
      if (tc.expectedContains)
        assert.ok(output.includes(tc.expectedContains), `Should contain ${tc.expectedContains}`);
    });
  }
});

// ─── Pass 1: Attribute Sanitization ──────────────────────────────────────────────

describe('Pass 1: attribute sanitization', () => {
  const CASES = [
    {
      name: 'strips on* handlers',
      input: '<a onclick="bad()">Link</a>',
      expectedNotContains: 'onclick',
    },
    {
      name: 'strips non-allowed attributes',
      input: '<div custom-attr="x">Content</div>',
      expectedNotContains: 'custom-attr',
    },
    {
      name: 'strips javascript: href',
      input: '<a href="javascript:alert(1)">Link</a>',
      expectedNotContains: 'javascript:',
    },
    {
      name: 'strips vbscript: href',
      input: '<a href="vbscript:msgbox(1)">Link</a>',
      expectedNotContains: 'vbscript:',
    },
    {
      name: 'strips data: URI when disallowed',
      input: '<img src="data:image/png,abc">',
      expectedNotContains: 'data:',
      opts: { allowDataUri: false },
    },
    {
      name: 'allows data: URI when allowed',
      input: '<img src="data:image/png,abc">',
      expectedContains: 'data:',
      opts: { allowDataUri: true },
    },
    {
      name: 'strips double-encoded javascript:',
      input: '<a href="java%73cript:alert(1)">Link</a>',
      expectedNotContains: 'javascript:',
    },
    {
      name: 'allows allowed attributes',
      input: '<a href="https://example.com" title="Tooltip">Link</a>',
      expectedContains: 'href="https://example.com"',
    },
  ];

  for (const tc of CASES) {
    it(`handles ${tc.name}`, () => {
      const $test = $.load(tc.input);
      sanitizeHtml$($test, tc.opts || {});
      const output = $test.html();
      if (tc.expectedNotContains)
        assert.ok(
          !output.includes(tc.expectedNotContains),
          `Should not contain ${tc.expectedNotContains}`,
        );
      if (tc.expectedContains)
        assert.ok(output.includes(tc.expectedContains), `Should contain ${tc.expectedContains}`);
    });
  }
});

// ─── Pass 2: noopener on target="_blank" ─────────────────────────────────────────

describe('Pass 2: noopener on target="_blank"', () => {
  it('adds rel=noopener noreferrer to target="_blank" links', () => {
    const $test = $.load('<a href="https://example.com" target="_blank">Link</a>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(output.includes('rel="noopener noreferrer"'));
  });

  it('preserves existing rel on target="_blank"', () => {
    const $test = $.load('<a href="https://example.com" target="_blank" rel="external">Link</a>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(output.includes('noopener noreferrer'));
  });

  it('does not add rel to non-blank targets', () => {
    const $test = $.load('<a href="https://example.com" target="_self">Link</a>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(!output.includes('noopener'));
  });
});

// ─── Pass 3: Unwrap Non-Allowed Tags ─────────────────────────────────────────────

describe('Pass 3: unwrap non-allowed tags', () => {
  const CASES = [
    {
      name: 'unwraps script tag',
      input: '<script>bad()</script><p>Good</p>',
      expectedNotContains: '<script>',
      expectedContains: '<p>Good</p>',
    },
    {
      name: 'unwraps style tag',
      input: '<style>body{}</style><p>Good</p>',
      expectedNotContains: '<style>',
      expectedContains: '<p>Good</p>',
    },
    {
      name: 'unwraps iframe tag',
      input: '<iframe src="x"></iframe><p>Good</p>',
      expectedNotContains: '<iframe>',
      expectedContains: '<p>Good</p>',
    },
    {
      name: 'unwraps form tag',
      input: '<form><input></form><p>Good</p>',
      expectedNotContains: '<form>',
      expectedContains: '<p>Good</p>',
    },
    {
      name: 'keeps allowed tags',
      input: '<h1>Title</h1><p>Content</p><ul><li>Item</li></ul>',
      expectedContains: '<h1>Title</h1>',
    },
  ];

  for (const tc of CASES) {
    it(`handles ${tc.name}`, () => {
      const $test = $.load(tc.input);
      sanitizeHtml$($test);
      const output = $test.html();
      if (tc.expectedNotContains)
        assert.ok(
          !output.includes(tc.expectedNotContains),
          `Should not contain ${tc.expectedNotContains}`,
        );
      if (tc.expectedContains)
        assert.ok(output.includes(tc.expectedContains), `Should contain ${tc.expectedContains}`);
    });
  }
});

// ─── Pass 4: Semantic Cleanup ─────────────────────────────────────────────────────

describe('Pass 4: semantic cleanup', () => {
  // 4a: Empty element removal
  describe('empty element removal', () => {
    const CASES = [
      {
        name: 'removes empty div',
        input: '<div></div><p>Content</p>',
        expectedNotContains: '<div></div>',
        expectedContains: '<p>Content</p>',
      },
      {
        name: 'removes empty span',
        input: '<p>Text <span></span> more</p>',
        expectedNotContains: '<span></span>',
        expectedContains: 'Text  more',
      },
      {
        name: 'removes empty p',
        input: '<p></p><p>Content</p>',
        expectedNotContains: '<p></p>',
        expectedContains: '<p>Content</p>',
      },
      {
        name: 'keeps div with text',
        input: '<div>Content</div>',
        expectedContains: '<div>Content</div>',
      },
      { name: 'keeps div with id', input: '<div id="main"></div>', expectedContains: 'id="main"' },
      {
        name: 'keeps div with class',
        input: '<div class="container"></div>',
        expectedContains: 'class="container"',
      },
      {
        name: 'keeps div with href',
        input: '<a href="/link"></a>',
        expectedContains: 'href="/link"',
      },
      {
        name: 'keeps div with children',
        input: '<div><span>Child</span></div>',
        expectedContains: '<span>Child</span>',
      },
      {
        name: 'keeps img with src',
        input: '<img src="image.png">',
        expectedContains: 'src="image.png"',
      },
      {
        name: 'keeps br (void element)',
        input: '<p>Line 1<br>Line 2</p>',
        expectedContains: '<br>',
      },
    ];

    for (const tc of CASES) {
      it(`handles ${tc.name}`, () => {
        const $test = $.load(tc.input);
        sanitizeHtml$($test);
        const output = $test.html();
        if (tc.expectedNotContains)
          assert.ok(
            !output.includes(tc.expectedNotContains),
            `Should not contain ${tc.expectedNotContains}`,
          );
        if (tc.expectedContains)
          assert.ok(output.includes(tc.expectedContains), `Should contain ${tc.expectedContains}`);
      });
    }
  });

  // 4b: Boilerplate class stripping
  describe('boilerplate class stripping', () => {
    const CASES = [
      {
        name: 'strips cmp- prefix',
        input: '<div class="cmp-container">Content</div>',
        expectedNotContains: 'cmp-',
        expectedContains: 'Content',
      },
      {
        name: 'strips ad- prefix',
        input: '<div class="ad-banner">Content</div>',
        expectedNotContains: 'ad-',
        expectedContains: 'Content',
      },
      {
        name: 'strips advert prefix',
        input: '<div class="advert-box">Content</div>',
        expectedNotContains: 'advert',
        expectedContains: 'Content',
      },
      {
        name: 'strips tracking prefix',
        input: '<div class="tracking-pixel">Content</div>',
        expectedNotContains: 'tracking',
        expectedContains: 'Content',
      },
      {
        name: 'strips analytics prefix',
        input: '<div class="analytics-event">Content</div>',
        expectedNotContains: 'analytics',
        expectedContains: 'Content',
      },
      {
        name: 'strips cookie prefix',
        input: '<div class="cookie-notice">Content</div>',
        expectedNotContains: 'cookie',
        expectedContains: 'Content',
      },
      {
        name: 'strips consent prefix',
        input: '<div class="consent-banner">Content</div>',
        expectedNotContains: 'consent',
        expectedContains: 'Content',
      },
      {
        name: 'strips banner prefix',
        input: '<div class="banner-ad">Content</div>',
        expectedNotContains: 'banner',
        expectedContains: 'Content',
      },
      {
        name: 'strips popup prefix',
        input: '<div class="popup-modal">Content</div>',
        expectedNotContains: 'popup',
        expectedContains: 'Content',
      },
      {
        name: 'strips modal prefix',
        input: '<div class="modal-overlay">Content</div>',
        expectedNotContains: 'modal',
        expectedContains: 'Content',
      },
      {
        name: 'strips overlay prefix',
        input: '<div class="overlay-bg">Content</div>',
        expectedNotContains: 'overlay',
        expectedContains: 'Content',
      },
      {
        name: 'strips visually-hidden',
        input: '<span class="visually-hidden">Skip</span>',
        expectedNotContains: 'visually-hidden',
        expectedContains: 'Skip',
      },
      {
        name: 'strips sr-only',
        input: '<span class="sr-only">Screen reader</span>',
        expectedNotContains: 'sr-only',
        expectedContains: 'Screen reader',
      },
      {
        name: 'strips screen-reader',
        input: '<span class="screen-reader-text">Text</span>',
        expectedNotContains: 'screen-reader',
        expectedContains: 'Text',
      },
      {
        name: 'strips u- prefix',
        input: '<div class="u-margin-top">Content</div>',
        expectedNotContains: 'u-',
        expectedContains: 'Content',
      },
      {
        name: 'strips util- prefix',
        input: '<div class="util-clearfix">Content</div>',
        expectedNotContains: 'util-',
        expectedContains: 'Content',
      },
      {
        name: 'preserves normal classes',
        input: '<div class="article-content main">Content</div>',
        expectedContains: 'class="article-content main"',
      },
      {
        name: 'removes class attr if all stripped',
        input: '<div class="cmp-only ad-banner">Content</div>',
        expectedNotContains: 'class=',
      },
      {
        name: 'case insensitive matching',
        input: '<div class="CMP-Container">Content</div>',
        expectedNotContains: 'CMP-',
        expectedContains: 'Content',
      },
    ];

    for (const tc of CASES) {
      it(`handles ${tc.name}`, () => {
        const $test = $.load(tc.input);
        sanitizeHtml$($test);
        const output = $test.html();
        if (tc.expectedNotContains)
          assert.ok(
            !output.includes(tc.expectedNotContains),
            `Should not contain ${tc.expectedNotContains}`,
          );
        if (tc.expectedContains)
          assert.ok(output.includes(tc.expectedContains), `Should contain ${tc.expectedContains}`);
      });
    }
  });

  // 4c: Hidden content removal
  describe('hidden content removal', () => {
    const CASES = [
      {
        name: 'removes aria-hidden=true',
        input: '<div aria-hidden="true">Hidden</div><p>Visible</p>',
        expectedNotContains: 'Hidden',
        expectedContains: 'Visible',
      },
      {
        name: 'removes hidden attribute',
        input: '<div hidden>Hidden</div><p>Visible</p>',
        expectedNotContains: 'Hidden',
        expectedContains: 'Visible',
      },
      {
        name: 'removes display:none style',
        input: '<div style="display:none">Hidden</div><p>Visible</p>',
        expectedNotContains: 'Hidden',
        expectedContains: 'Visible',
      },
      {
        name: 'removes visibility:hidden style',
        input: '<div style="visibility:hidden">Hidden</div><p>Visible</p>',
        expectedNotContains: 'Hidden',
        expectedContains: 'Visible',
      },
      {
        name: 'removes nested hidden',
        input: '<div><span style="display:none">Hidden</span></div>',
        expectedNotContains: 'Hidden',
      },
      {
        name: 'keeps visible content',
        input: '<div style="display:block">Visible</div>',
        expectedContains: 'Visible',
      },
      {
        name: 'keeps visible with other styles',
        input: '<div style="color:red; display:block">Visible</div>',
        expectedContains: 'Visible',
      },
    ];

    for (const tc of CASES) {
      it(`handles ${tc.name}`, () => {
        const $test = $.load(tc.input);
        sanitizeHtml$($test);
        const output = $test.html();
        if (tc.expectedNotContains)
          assert.ok(
            !output.includes(tc.expectedNotContains),
            `Should not contain ${tc.expectedNotContains}`,
          );
        if (tc.expectedContains)
          assert.ok(output.includes(tc.expectedContains), `Should contain ${tc.expectedContains}`);
      });
    }
  });

  // 4d: Combined Pass 4 scenarios
  describe('combined Pass 4 scenarios', () => {
    it('removes empty boilerplate wrapper with hidden content', () => {
      const input =
        '<div class="cmp-wrapper" aria-hidden="true"><div class="ad-banner"></div></div><p>Content</p>';
      const $test = $.load(input);
      sanitizeHtml$($test);
      const output = $test.html();
      assert.ok(!output.includes('cmp-wrapper'));
      assert.ok(!output.includes('ad-banner'));
      assert.ok(!output.includes('aria-hidden'));
      assert.ok(output.includes('Content'));
    });

    it('preserves structure while cleaning', () => {
      const input =
        '<article class="cmp-article"><h1 class="u-heading">Title</h1><div class="ad-sidebar" style="display:none">Ad</div><p>Real content</p></article>';
      const $test = $.load(input);
      sanitizeHtml$($test);
      const output = $test.html();
      assert.ok(output.includes('<article'));
      assert.ok(output.includes('<h1'));
      assert.ok(output.includes('Title'));
      assert.ok(output.includes('Real content'));
      assert.ok(!output.includes('cmp-article'));
      assert.ok(!output.includes('u-heading'));
      assert.ok(!output.includes('ad-sidebar'));
      assert.ok(!output.includes('display:none'));
    });
  });
});

// ─── removeSelector option ────────────────────────────────────────────────────────

describe('removeSelector option', () => {
  it('removes specified selector subtrees', () => {
    const input = '<div class="keep">Keep</div><div class="remove">Remove</div>';
    const $test = $.load(input);
    sanitizeHtml$($test, { removeSelector: '.remove' });
    const output = $test.html();
    assert.ok(output.includes('Keep'));
    assert.ok(!output.includes('Remove'));
  });

  it('removes nested elements matching selector', () => {
    const input = '<div class="parent"><span class="remove">Child</span></div>';
    const $test = $.load(input);
    sanitizeHtml$($test, { removeSelector: '.remove' });
    const output = $test.html();
    assert.ok(!output.includes('Child'));
  });
});

// ─── Root scoping ────────────────────────────────────────────────────────────────

describe('root scoping', () => {
  it('scopes sanitization to root element', () => {
    const input = '<div id="root"><p>Inside</p></div><p>Outside</p>';
    const $test = $.load(input);
    const $root = $test('#root');
    sanitizeHtml$($test, $root);
    const output = $test.html();
    assert.ok(output.includes('Inside'));
    assert.ok(output.includes('Outside'));
  });
});

// ─── Exported constants ──────────────────────────────────────────────────────────

describe('ALLOWED_TAGS', () => {
  it('contains common structural tags', () => {
    assert.ok(ALLOWED_TAGS.has('html'));
    assert.ok(ALLOWED_TAGS.has('body'));
    assert.ok(ALLOWED_TAGS.has('main'));
    assert.ok(ALLOWED_TAGS.has('article'));
    assert.ok(ALLOWED_TAGS.has('section'));
  });

  it('contains heading tags', () => {
    for (let i = 1; i <= 6; i++) {
      assert.ok(ALLOWED_TAGS.has(`h${i}`));
    }
  });

  it('contains list tags', () => {
    assert.ok(ALLOWED_TAGS.has('ul'));
    assert.ok(ALLOWED_TAGS.has('ol'));
    assert.ok(ALLOWED_TAGS.has('li'));
  });

  it('contains table tags', () => {
    assert.ok(ALLOWED_TAGS.has('table'));
    assert.ok(ALLOWED_TAGS.has('thead'));
    assert.ok(ALLOWED_TAGS.has('tbody'));
    assert.ok(ALLOWED_TAGS.has('tr'));
    assert.ok(ALLOWED_TAGS.has('td'));
    assert.ok(ALLOWED_TAGS.has('th'));
  });
});

describe('ALLOWED_ATTR', () => {
  it('contains common attributes', () => {
    assert.ok(ALLOWED_ATTR.has('href'));
    assert.ok(ALLOWED_ATTR.has('src'));
    assert.ok(ALLOWED_ATTR.has('alt'));
    assert.ok(ALLOWED_ATTR.has('title'));
    assert.ok(ALLOWED_ATTR.has('class'));
    assert.ok(ALLOWED_ATTR.has('id'));
  });

  it('contains table attributes', () => {
    assert.ok(ALLOWED_ATTR.has('colspan'));
    assert.ok(ALLOWED_ATTR.has('rowspan'));
    assert.ok(ALLOWED_ATTR.has('scope'));
    assert.ok(ALLOWED_ATTR.has('headers'));
  });
});
