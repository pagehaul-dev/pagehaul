// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';

const HTML = `<html><body><h1>Hi</h1></body></html>`;

// Field names that shadow Object.prototype methods on the result `fields`
// instance must be rejected, just like __proto__/constructor/prototype.
const SHADOWING = [
  'toString',
  'valueOf',
  'hasOwnProperty',
  'propertyIsEnumerable',
  'isPrototypeOf',
];

describe('parseExtractSpec — prototype-shadowing field names (regression)', () => {
  for (const field of SHADOWING) {
    it(`rejects field name "${field}"`, () => {
      assert.throws(
        () => parseExtractSpec(`${field}=h1|text`),
        /Invalid field name/i,
        `"${field}" must be rejected to prevent prototype-shadowing`,
      );
    });
    it(`extractStructured rejects field name "${field}"`, () => {
      assert.throws(
        () => extractStructured(HTML, `${field}=h1|text`, 'https://example.com'),
        /Invalid field name/i,
        `extractStructured must reject "${field}"`,
      );
    });
  }

  it('still accepts valid field names', () => {
    const result = parseExtractSpec('myField=h1|text');
    assert.equal(result[0].field, 'myField');
    const result2 = parseExtractSpec('my-field.name=text|text');
    assert.equal(result2[0].field, 'my-field.name');
  });
});
