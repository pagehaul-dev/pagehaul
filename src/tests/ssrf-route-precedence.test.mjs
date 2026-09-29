// SPDX-License-Identifier: MIT
/**
 * Pins the page-level resource blocker falling THROUGH the route chain so the
 * context-level SSRF interceptor actually runs.
 *
 * why: `setupSsrfRoute` registers its interceptor at CONTEXT level
 * (browser-extract.mjs:30) and the resource blocker at PAGE level (:156).
 * Playwright/patchright precedence: page routes outrank context routes, and
 * `route.continue()` "will immediately send the request to the network, other
 * matching handlers won't be invoked" (types.d.ts:20712-20715). So the blocker's
 * non-matching branch used to route every subresource straight to the network
 * with the SSRF check never run — a subresource-only SSRF bypass, not opt-in
 * (browser-tiers.mjs:18,25 sets blockPatterns for balanced/heavy by default, so
 * auto-escalation into a browser tier triggered it with no flag).
 *
 * These pins are mock-free and browser-free: the handler touches only
 * `route.request().resourceType()`, `route.abort()`, and `route.fallback()`, so
 * a fake route object is the whole surface. That is precisely why the handler
 * was extracted to a named export — a pin on a re-typed copy would be the
 * "green that does not check" this campaign exists to kill.
 *
 * What these pins do NOT prove: the vendor precedence claim itself. That was
 * settled empirically against a live patchright 1.61.1 browser (page.route +
 * continue() → context handler never saw the request; fallback() → it did).
 * These pins pin THIS handler's behaviour, and they go RED without a browser —
 * a pin that needs the vendor reinstalled to fail will silently stop failing.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { makeResourceBlocker } from '../lib/browser-extract.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BROWSER_EXTRACT = join(HERE, '..', 'lib', 'browser-extract.mjs');

/** Resource types the blocker aborts outright. */
const BLOCKED_TYPES = ['image', 'media', 'font', 'stylesheet'];
/** Resource types that must fall through to the SSRF interceptor. */
const PASSTHROUGH_TYPES = ['script', 'xhr', 'fetch', 'document', 'websocket'];

/**
 * Minimal stand-in for a Playwright Route. Records which terminal call the
 * handler made, which is the whole observable surface the handler touches.
 */
function makeFakeRoute(resourceType) {
  return {
    calls: [],
    request: () => ({ resourceType: () => resourceType }),
    abort: function abort() {
      this.calls.push('abort');
      return Promise.resolve();
    },
    continue: function _continue() {
      this.calls.push('continue');
      return Promise.resolve();
    },
    fallback: function fallback() {
      this.calls.push('fallback');
      return Promise.resolve();
    },
  };
}

/**
 * Drive a two-link chain the way Playwright does: link 1 is the page-level
 * handler under test, link 2 is a stand-in for the context-level SSRF
 * interceptor. If link 1 short-circuits with continue(), link 2 never runs.
 *
 * @param {(route: object) => Promise<void>} link1
 * @param {object} route
 * @returns {string[]} names of the links that ran, in order
 */
async function runChain(link1, route) {
  const ran = [];
  await link1(route);
  ran.push('link1');
  if (route.calls.at(-1) === 'fallback') {
    ran.push('link2');
  }
  return ran;
}

test('Pin A: the chain terminates at the context SSRF handler, not merely that fallback() was called', async () => {
  // why: `fallback()` is a fallthrough, NOT a guarantee. A handler that matched
  // first and called continue() would skip the SSRF handler again. So this
  // asserts the TERMINAL link is link 2, not just that fallback was invoked.
  const blocker = makeResourceBlocker(['**/*']);

  for (const type of PASSTHROUGH_TYPES) {
    const route = makeFakeRoute(type);
    const ran = await runChain(blocker, route);
    assert.deepEqual(
      ran,
      ['link1', 'link2'],
      `resourceType ${type} must fall through to the context SSRF handler`,
    );
    assert.equal(route.calls.at(-1), 'fallback', `${type} must end on fallback()`);
  }
});

test('Pin A control arm: a continue() handler stops at link 1 and never reaches link 2', async () => {
  // why: without this arm, Pin A is satisfied by a chain that reaches link 2
  // unconditionally — the control is what proves the assertion discriminates.
  const continueHandler = (route) => route.continue();

  const route = makeFakeRoute('script');
  const ran = await runChain(continueHandler, route);

  assert.deepEqual(ran, ['link1'], 'continue() must short-circuit the chain');
  assert.equal(route.calls.at(-1), 'continue');
});

test('blocked resource types are aborted, never sent to the network', async () => {
  // why: abort() never reaches the network, so these need no SSRF fallthrough —
  // and regressing them to fallback() would leak the very subresources blocked.
  const blocker = makeResourceBlocker(['**/*']);

  for (const type of BLOCKED_TYPES) {
    const route = makeFakeRoute(type);
    await blocker(route);
    assert.deepEqual(route.calls, ['abort'], `${type} must abort`);
  }
});

test("Pin B: makeResourceBlocker's own body uses fallback() and zero route.continue()", () => {
  // why: scoped to the BLOCKER, not the file. An earlier draft asserted
  // `route.continue()` appears zero times in browser-extract.mjs — that is wrong
  // and was never satisfiable: setupSsrfRoute's own context handler MUST end in
  // route.continue() (:51), which is the terminal link Pin A asserts. Scoping to
  // the file made the pin RED both before and after the fix, so it could not
  // distinguish broken from fixed.
  const source = readFileSync(BROWSER_EXTRACT, 'utf8');
  const body = source.slice(source.indexOf('export function makeResourceBlocker'));
  assert.notEqual(body, source, 'makeResourceBlocker must exist as a named export');

  // Delimit the export's own body — the task's extraction guarantee.
  const scoped = body.slice(0, body.indexOf('\n}'));
  assert.notEqual(scoped, '', "failed to delimit makeResourceBlocker's body");

  assert.ok(
    scoped.includes('route.fallback()'),
    'makeResourceBlocker must call route.fallback() to defer to the SSRF handler',
  );
  assert.equal(
    (scoped.match(/route\.continue\(\)/g) ?? []).length,
    0,
    'makeResourceBlocker must NOT call route.continue() — it short-circuits the SSRF handler',
  );
});

test('Pin C (family): browser-extract is the only page-route registrar, and cdp.mjs registers none', () => {
  // why: the sibling family is 2, not 5. This is the property that would let the
  // bypass recur — cdp.mjs reaches SSRF only via the context-level
  // setupSsrfRoute it imports, so it never applies blockPatterns at all today.
  // Scanned with readdirSync rather than an `rg` subprocess: no external-tool
  // dependency in the test PATH, and a missing rg must not fail-open to an
  // empty (vacuously passing) list.
  const LIB = join(HERE, '..', 'lib');
  const registrars = readdirSync(LIB)
    .filter((f) => f.endsWith('.mjs'))
    .filter((f) => /\.route\(/.test(readFileSync(join(LIB, f), 'utf8')))
    .map((f) => `lib/${f}`)
    .sort();

  assert.deepEqual(
    registrars,
    ['lib/browser-extract.mjs'],
    'a new page-route registrar would need the same fallback() treatment',
  );

  const cdp = readFileSync(join(LIB, 'cdp.mjs'), 'utf8');
  assert.equal(
    /\.route\(/.test(cdp),
    false,
    'cdp.mjs must not register a page route (it would bypass the context SSRF handler)',
  );
});
