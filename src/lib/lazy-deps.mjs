// SPDX-License-Identifier: MIT
// Shared lazy dependency loaders — loaded once, shared across modules.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let _cheerio = null;
export function getCheerio() {
  return _cheerio || (_cheerio = require('cheerio'));
}

let _domPurify = null;
export function getDomPurify() {
  if (!_domPurify) {
    const { Window } = require('happy-dom');
    const DOMPurify = require('dompurify');
    _domPurify = DOMPurify(new Window());
  }
  return _domPurify;
}
