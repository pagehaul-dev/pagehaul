// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';

const HTML = `<html><body><h1>Hi</h1></body></html>`;

// Field names that shadow Object.prototype methods on the result `fields`
// instance must be rejected, just like __proto__/constructor/prototype.
const SHADOWING = [
  'toString',
  'toLocaleString',
  'valueOf',
  'hasOwnProperty',
  'propertyIsEnumerable',
  'isPrototypeOf',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  '__proto__',
  'constructor',
  'prototype',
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

  // Exact-segment matching: a forbidden word as part of a larger segment must
  // NOT be rejected (e.g. item_toString, constructor_id, prototype_url).
  const BENIGN = ['item_toString', 'constructor_id', 'prototype_url', 'my_toString_field'];
  for (const field of BENIGN) {
    it(`accepts benign field name "${field}"`, () => {
      const result = parseExtractSpec(`${field}=h1|text`);
      assert.equal(result[0].field, field);
    });
  }

  it('rejects field name with trailing dot "a."', () => {
    assert.throws(
      () => parseExtractSpec('a.=h1|text'),
      /Invalid field name/i,
      'trailing dot segment must be rejected',
    );
  });

  it('rejects field name with consecutive dots "a..b"', () => {
    assert.throws(
      () => parseExtractSpec('a..b=h1|text'),
      /Invalid field name/i,
      'consecutive dots must be rejected',
    );
  });

  it('rejects dash-leading segment "a.-b"', () => {
    assert.throws(
      () => parseExtractSpec('a.-b=h1|text'),
      /Invalid field name/i,
      'dash-leading segment must be rejected',
    );
  });

  // Dotted paths: a forbidden segment anywhere in the path is rejected.
  it('rejects dotted path a.__proto__', () => {
    assert.throws(
      () => parseExtractSpec('a.__proto__=h1|text'),
      /Invalid field name/i,
      'dotted __proto__ segment must be rejected',
    );
  });

  it('still accepts valid field names', () => {
    const result = parseExtractSpec('myField=h1|text');
    assert.equal(result[0].field, 'myField');
    const result2 = parseExtractSpec('my-field.name=text|text');
    assert.equal(result2[0].field, 'my-field.name');
  });
});
