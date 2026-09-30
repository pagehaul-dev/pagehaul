// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml } from '../../lib/format.mjs';

describe('adversarial: encoding edge cases', () => {
  it('handles UTF-8 multibyte characters (emoji)', () => {
    const input = '<p>Hello 🌍 🚀 💯 — world</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('🌍'), 'emoji preserved');
    assert.ok(result.includes('🚀'), 'rocket preserved');
    assert.ok(result.includes('💯'), '100 preserved');
  });

  it('handles CJK characters', () => {
    const input = '<p>日本語テスト 中文测试 한국어 테스트</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('日本語'), 'Japanese preserved');
    assert.ok(result.includes('中文'), 'Chinese preserved');
    assert.ok(result.includes('한국어'), 'Korean preserved');
  });

  it('handles Arabic text', () => {
    const input = '<p>مرحبا بالعالم</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('مرحبا'), 'Arabic preserved');
  });

  it('handles mixed scripts in one document', () => {
    const input = '<p>Hello مرحبا 你好 Привет</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('Hello'), 'Latin preserved');
    assert.ok(result.includes('مرحبا'), 'Arabic preserved');
    assert.ok(result.includes('你好'), 'Chinese preserved');
    assert.ok(result.includes('Привет'), 'Cyrillic preserved');
  });

  it('handles BOM (byte order mark) at start', () => {
    // U+FEFF = BOM
    const input = '﻿<p>Content after BOM</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('Content after BOM'), 'content after BOM preserved');
  });

  it('handles null character (U+0000) gracefully', () => {
    const input = '<p>before\x00after</p>';
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('before'), 'content before null preserved');
  });

  it('handles RTL text without corruption', () => {
    const input = '<p>مرحبا بالعالم — Hello World</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('مرحبا'), 'Arabic text preserved in RTL context');
    assert.ok(result.includes('Hello World'), 'Latin text preserved in RTL context');
  });

  it('handles combined emoji (ZWJ sequences)', () => {
    // 👨‍👩‍👧‍👦 = man + ZWJ + woman + ZWJ + girl + ZWJ + boy
    const input = '<p>Family: 👨‍👩‍👧‍👦</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('👨‍👩‍👧‍👦'), 'ZWJ emoji preserved intact');
  });

  it('handles HTML entities for multibyte chars', () => {
    const input = '<p>&#x1F600; &#x4E2D; &#x0639;</p>';
    const result = cleanHtml(input);
    // Decoded: 😀 中 ع
    assert.ok(result.includes('😀'), 'hex entity emoji decoded');
    assert.ok(result.includes('中'), 'hex entity CJK decoded');
  });

  it('handles mixed encoding noise without crashing', () => {
    const input = '<p>UTF-8: café résumé naïve — emoji 🎉 — CJK 你好</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('café'), 'accented Latin preserved');
    assert.ok(result.includes('résumé'), 'accented preserved');
    assert.ok(result.includes('🎉'), 'emoji preserved');
    assert.ok(result.includes('你好'), 'CJK preserved');
  });

  it('handles surrogate pairs near BMP boundary', () => {
    // U+10000 (LINEAR B SYLLABLE B008 A) — first char outside BMP
    const input = '<p>𐀀</p>';
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string');
    assert.ok(result.length > 0);
  });
});
