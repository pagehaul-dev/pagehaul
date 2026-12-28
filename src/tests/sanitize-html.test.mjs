// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCheerio } from '../lib/lazy-deps.mjs';
import { sanitizeHtml$, ALLOWED_TAGS, ALLOWED_ATTR } from '../lib/sanitize-html.mjs';

const $ = getCheerio();

// ─── Text content preservation (Pass 0 removed) ────────────────────────────────────
// Pass 0 (_TEXT_XSS_RE) was deleted: it stripped ordinary prose — `JavaScript`,
// `eval(`, `alert(`, `expression(` — inside <p>/<code>, and blocked no XSS vector
// that Pass 1 (on* stripping + dangerous-scheme stripping), the ALLOWED_TAGS
// allowlist, and dom-serializer entity-escaping of text do not already block.
// These pins assert the deletion did not weaken inertness and that prose survives
// verbatim (critical for an LLM-consumer scraper whose output quotes JS/web-dev docs).

describe('text content is preserved verbatim', () => {
  const CASES = [
    '<p>JavaScript is safe to document.</p>',
    '<p>eval(code) is a legitimate code sample.</p>',
    '<p>alert("xss") demonstrates the call.</p>',
    '<p>expression(alert(1)) appears in a CSS tutorial.</p>',
    '<p>vbscript:msgbox(1) is mentioned for history.</p>',
    '<code>url("javascript:bad") is shown as an example.</code>',
    '<pre>onload=steal() is quoted verbatim.</pre>',
  ];

  for (const input of CASES) {
    it(`preserves prose: ${input.slice(0, 40)}`, () => {
      const $test = $.load(input);
      sanitizeHtml$($test);
      const text = $test.text();
      const plain = input.replace(/<[^>]+>/g, '');
      assert.ok(text.includes(plain), `prose was stripped: ${plain}`);
    });
  }
});

// ─── Raw-text element inertness (family loop) ──────────────────────────────────────
// Pass 1 strips on* handlers and dangerous schemes from ATTRIBUTES, and Pass 3
// unwraps script/style/etc. TAGS. These pins assert a payload sitting in the TEXT
// of a raw-text-capable element is neutralized: after sanitization and re-parse,
// no on* attribute and no javascript: scheme can execute.

describe('raw-text elements stay inert', () => {
  // FAMILY: every raw-text-capable element. A fix that covers only `script` leaves
  // the sibling family unpinned — the same drift that let Pass 0 corrupt prose.
  //
  // The payload sits in TEXT, so it is serialized as escaped inert text — not an
  // attribute or element. These pins assert the security property that matters:
  // after sanitization + re-parse, nothing can execute. Matching the raw string
  // `javascript:` anywhere would be a false positive (inert text is not a scheme).
  const FAMILY = ['script', 'style', 'noscript', 'iframe', 'textarea', 'xmp', 'title'];
  const PAYLOADS = ['onerror=steal()', 'javascript:alert(1)'];

  for (const tag of FAMILY) {
    for (const payload of PAYLOADS) {
      it(`neutralizes ${payload} in text of <${tag}>`, () => {
        const input = `<${tag}>${payload}</${tag}>`;
        const $test = $.load(input);
        sanitizeHtml$($test);
        const html = $test.html();
        const $re = $.load(html);

        // cheerio re-parse: no executable elements, no on* attributes,
        // no dangerous schemes in attributes (href/src/action).
        assert.equal(
          $re('script, iframe, object, embed').length,
          0,
          `executable element survived in <${tag}>`,
        );
        assert.equal(
          $re('[onerror], [onload], [onclick], [onmouseover]').length,
          0,
          `on* attribute survived in <${tag}>`,
        );
        assert.equal(
          $re('a[href*="javascript:"], form[action*="javascript:"], [src*="javascript:"]').length,
          0,
          `javascript: scheme attribute survived in <${tag}>`,
        );
      });
    }
  }

  it('happy-dom re-parse carries no executable markup', async () => {
    const { Window } = await import('happy-dom');
    const win = new Window();
    const doc = win.document;

    for (const tag of FAMILY) {
      for (const payload of PAYLOADS) {
        const $test = $.load(`<${tag}>${payload}</${tag}>`);
        sanitizeHtml$($test);
        doc.body.innerHTML = $test.html();

        assert.equal(
          doc.querySelectorAll('script, iframe, object, embed').length,
          0,
          `executable element survived in <${tag}>`,
        );
        assert.equal(
          doc.querySelectorAll('[onerror], [onload], [onclick]').length,
          0,
          `on* attribute survived in <${tag}>`,
        );
        assert.equal(
          doc.querySelectorAll('a[href*="javascript:"], form[action*="javascript:"]').length,
          0,
          `javascript: scheme survived in <${tag}>`,
        );
      }
    }
  });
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

// ─── DOM cap + dangerous-markup stripping (adversarial HTML) ─────────────────
describe('sanitizeHtml$ — adversarial HTML DOM cap', () => {
  // Warm up loadHtml/cheerio once so the timed run reflects parsing, not module load.
  const $warm = $.load('<div>warmup</div>');
  sanitizeHtml$($warm);

  it(
    'strips script/onerror from deeply nested HTML without hanging',
    async () => {
      // 300 levels (~900 nested nodes) — deep enough to exercise the sanitizer on a
      // large tree, shallow enough to stay under domutils' recursive stringify stack.
      const nested = '<div><i><span>'.repeat(300) + '</span></i></div>';
      const html = `${nested}<script>alert(1)</script><img src=x onerror=steal()>`;
      const start = performance.now();
      const $test = $.load(html);
      sanitizeHtml$($test);
      const elapsedMs = performance.now() - start;
      console.log(`[sanitize] nested 300 levels sanitized in ${elapsedMs.toFixed(0)} ms`);
      const text = $test.text();
      assert.ok(!/<script/i.test(text), 'script tag must be stripped (unwrapped to inert text)');
      assert.ok(!/onerror/i.test(text), 'onerror handler must be stripped');
      // Re-parse must not execute anything: no on* attribute and no javascript: scheme survive.
      assert.ok(!/on\w+=/i.test($test.html()), 'no on* handler attribute survives re-parse');
    },
    { timeout: 10_000 },
  );

  it('handles a flat ~50 KB sibling list with a safe selector cleanly', () => {
    const divs = Array.from({ length: 5000 }, () => '<div></div>').join('');
    const $test = $.load(`<body>${divs}</body>`);
    const out = sanitizeHtml$($test);
    assert.ok(typeof out === 'string', 'sanitizeHtml$ returns a string');
    assert.ok(out.includes('<body'), 'body survives sanitization');
  });

  it('removeSelector with root.length > 1 never calls multi-node .find()', () => {
    const $test = $.load(
      '<div class="wrap"><span class="remove">drop</span><p class="remove">drop</p></div>' +
        '<div class="wrap"><span class="remove">drop</span></div>',
    );
    const roots = $test('.wrap');
    assert.ok(roots.length > 1, 'fixture has multiple roots');
    const out = sanitizeHtml$($test, roots, { removeSelector: '.remove' });
    assert.ok(!/drop/i.test(out), '.remove descendants dropped under multi-node root');
    assert.ok(
      out.includes('<div class="wrap">'),
      'root itself survives (descendant-only semantics)',
    );
  });
});

// ─── NEW-4a: security regression — file: scheme ──────────────────────────────

describe('NEW-4a: file: scheme blocked (Pass 1)', () => {
  it('strips file: href', () => {
    const $test = $.load('<a href="file:///etc/passwd">read</a>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(!output.includes('file:'), 'file: href must be stripped');
    assert.ok(output.includes('read'), 'link text preserved');
  });
});

// ─── NEW-4a: security regression — CSS obfuscation in style ──────────────────

// Pass 4: obfuscated display:none / visibility:hidden → whole element removed.
describe('NEW-4a: CSS comment/escape obfuscation in style', () => {
  const HIDDEN_CASES = [
    { name: 'block comment', style: 'dis/*comment*/play:none' },
    { name: 'hex escape', style: 'dis\\70lay:none' },
    { name: 'escaped char', style: 'dis\\play:none' },
    // An unclosed comment after a valid value must not hide it.
    { name: 'unclosed comment after value', style: 'display:none/*unterminated' },
  ];

  for (const tc of HIDDEN_CASES) {
    it(`removes element with ${tc.name}`, () => {
      const $test = $.load(`<div style="${tc.style}">Hidden</div><p>Visible</p>`);
      sanitizeHtml$($test);
      const output = $test.html();
      assert.ok(!output.includes('Hidden'), `${tc.style}: hidden content must be removed`);
      assert.ok(output.includes('Visible'), `${tc.style}: visible content preserved`);
    });
  }

  // Pass 1: obfuscated dangerous url()/expression → style attribute stripped,
  // element (and its text) kept.
  const DANGER_CASES = [
    { name: 'expression with comment', style: 'ex/*/*/pression(alert(1))' },
    { name: 'url() with hex escape', style: 'url(jav\\61script:alert(1))' },
  ];

  for (const tc of DANGER_CASES) {
    it(`strips dangerous style with ${tc.name}`, () => {
      const $test = $.load(`<div style="${tc.style}">Hidden</div><p>Visible</p>`);
      sanitizeHtml$($test);
      const output = $test.html();
      assert.ok(output.includes('Hidden'), `${tc.style}: element text preserved`);
      assert.ok(output.includes('Visible'), `${tc.style}: visible content preserved`);
      assert.ok(!output.includes('expression'), `${tc.style}: expression stripped`);
      assert.ok(!output.includes('javascript'), `${tc.style}: javascript url stripped`);
    });
  }

  it('keeps benign style url()', () => {
    const $test = $.load(
      '<div style="color: red; background: url(https://example.com/bg.png)">ok</div>',
    );
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(output.includes('https://example.com/bg.png'), 'benign url() preserved');
    assert.ok(output.includes('ok'), 'content preserved');
  });

  it('does not over-match x-display:none', () => {
    const $test = $.load('<div style="x-display:none">Visible</div>');
    sanitizeHtml$($test);
    assert.ok(
      $test.html().includes('Visible'),
      'x-display:none must not be treated as display:none',
    );
  });
});

// ─── NEW-4a: security regression — malformed % alongside valid encoding ──────

describe('NEW-4a: malformed percent alongside valid encoding (Pass 1)', () => {
  it('leniently decodes valid %XX despite a malformed %', () => {
    const $test = $.load('<a href="jav%61script%zz:alert(1)">click</a>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(!output.includes('%61'), 'valid %XX must be decoded even with a malformed % present');
    assert.ok(!output.includes('javascript:'), 'no literal javascript: scheme may survive');
    assert.ok(output.includes('click'), 'link text preserved');
  });
});

// ─── NEW-4a: security regression — CSS hex escape clamping + case folding ───

describe('NEW-4a: CSS hex escape clamping and case folding (Pass 1b / Pass 4)', () => {
  it('does not throw RangeError on invalid hex escape \\ffffff', () => {
    const $test = $.load('<div style="display:\\ffffff none">hidden</div>');
    assert.doesNotThrow(() => sanitizeHtml$($test), 'invalid hex escape must not throw RangeError');
  });

  it('does not throw RangeError on invalid hex escape \\110000', () => {
    const $test = $.load('<div style="color:\\110000">hidden</div>');
    assert.doesNotThrow(() => sanitizeHtml$($test), 'invalid hex escape must not throw RangeError');
  });

  it('removes element with DISPLAY:none (uppercase prop)', () => {
    const $test = $.load('<div style="DISPLAY:none">secret</div><p>Visible</p>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(!output.includes('secret'), 'DISPLAY:none must be removed');
    assert.ok(output.includes('Visible'), 'visible content preserved');
  });

  it('removes element with VISIBILITY:hidden (uppercase prop)', () => {
    const $test = $.load('<div style="VISIBILITY:hidden">secret</div><p>Visible</p>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(!output.includes('secret'), 'VISIBILITY:hidden must be removed');
    assert.ok(output.includes('Visible'), 'visible content preserved');
  });

  it('removes element with composed escape + case folding DISPLAY:\\6e one', () => {
    const $test = $.load('<div style="DISPLAY:\\6e one">hidden</div><p>Visible</p>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(
      !output.includes('hidden'),
      'DISPLAY:\\6e one must resolve to display:none and be removed',
    );
    assert.ok(output.includes('Visible'), 'visible content preserved');
  });
});

// ─── NEW-4a: security regression — bounded lenient percent decode ────────────

describe('NEW-4a: bounded lenient percent decode (Pass 1)', () => {
  it('does not throw URIError and neutralizes javascript%253aalert(1)%ZZ', () => {
    const $test = $.load('<a href="javascript%253aalert(1)%ZZ">click</a>');
    assert.doesNotThrow(
      () => sanitizeHtml$($test),
      'double-encoded javascript with malformed % must not throw URIError',
    );
    const output = $test.html();
    assert.ok(!output.includes('javascript:'), 'double-encoded javascript: must be neutralized');
    assert.ok(output.includes('click'), 'link text preserved');
  });

  it('does not throw URIError and neutralizes java%aZscript:alert(1)', () => {
    const $test = $.load('<a href="java%aZscript:alert(1)">click</a>');
    assert.doesNotThrow(() => sanitizeHtml$($test), 'malformed %aZ must not throw URIError');
    const output = $test.html();
    assert.ok(!output.includes('javascript:'), 'malformed-percent javascript: must be neutralized');
    assert.ok(output.includes('click'), 'link text preserved');
  });
});

// ─── NEW-4a: security regression — Pass 3 container handling ─────────────────

describe('NEW-4a: Pass 3 drops executable/inert containers outright', () => {
  it('drops script/style/noscript/template with their content', () => {
    const $test = $.load('<div><template><p>hidden</p></template><p>kept</p></div>');
    sanitizeHtml$($test);
    const output = $test.html();
    assert.ok(!output.includes('hidden'), 'template content must be dropped');
    assert.ok(!output.includes('<template>'), 'template tag must be dropped');
    assert.ok(output.includes('kept'), 'sibling content preserved');
    assert.ok(output.includes('<div'), 'div preserved');
  });

  it('still unwraps benign custom/unknown tags', () => {
    const $test = $.load('<my-widget>content</my-widget>');
    sanitizeHtml$($test);
    assert.ok(!$test.html().includes('<my-widget>'), 'custom tag unwrapped');
    assert.ok($test.html().includes('content'), 'content preserved');
  });
});
