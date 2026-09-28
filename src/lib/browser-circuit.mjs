// SPDX-License-Identifier: MIT
// ─── Browser Circuit Breaker ──────────────────────────────────────────────────
// Per-engine circuit breaker: 3 failures → OPEN, 60s cooldown, HALF_OPEN probe

/** @type {Map<string, {state: 'CLOSED'|'OPEN'|'HALF_OPEN', failures: number, lastTrip: number, halfOpenProbeInFlight: boolean}>} */
const _circuitBreakers = new Map();

/**
 * Check if an engine's circuit breaker allows a launch.
 * @param {string} engineName
 * @returns {boolean} true if launch is allowed
 */
export function checkCircuitBreaker(engineName) {
  const cb = _circuitBreakers.get(engineName);
  if (!cb || cb.state === 'CLOSED') return true;
  if (cb.state === 'OPEN') {
    if (Date.now() - cb.lastTrip <= 60_000) return false;
    // Cooldown elapsed. Fall THROUGH to the HALF_OPEN admission below rather
    // than returning true here: returning early skipped the latch entirely, so
    // the first probe after every cooldown was admitted untracked and N
    // concurrent scrapes all launched Chromium at once — a memory-budget
    // violation against the 2.7GB ceiling, and exactly what the latch exists
    // to prevent.
    cb.state = 'HALF_OPEN';
    cb.halfOpenProbeInFlight = false;
  }
  // HALF_OPEN: only one probe per engine
  if (cb.halfOpenProbeInFlight) return false;
  cb.halfOpenProbeInFlight = true;
  return true;
}

/**
 * Record a browser failure for an engine.
 * @param {string} engineName
 */
export function recordBrowserFailure(engineName) {
  let cb = _circuitBreakers.get(engineName);
  if (!cb) cb = { state: 'CLOSED', failures: 0, lastTrip: 0, halfOpenProbeInFlight: false };
  cb.failures++;
  if (cb.failures >= 3) {
    cb.state = 'OPEN';
    cb.lastTrip = Date.now();
  }
  _circuitBreakers.set(engineName, cb);
}

/**
 * Release a HALF_OPEN probe latch without recording a verdict.
 *
 * checkCircuitBreaker sets halfOpenProbeInFlight when it admits a probe, but
 * that latch is only cleared by recordBrowserSuccess (which deletes the entry)
 * or by the OPEN -> HALF_OPEN transition 60s later. A probe that ends in a
 * non-infrastructure error records neither — launchScrape only trips the breaker
 * for infra errors, and only records success on the happy path — so the latch
 * stayed set and checkCircuitBreaker returned false forever, wedging a healthy
 * engine behind BROWSER_UNAVAILABLE / "No browser installed".
 *
 * Callers must invoke this once the probe concludes, whatever the outcome.
 * @param {string} engineName
 */
export function releaseHalfOpenProbe(engineName) {
  const cb = _circuitBreakers.get(engineName);
  if (cb && cb.halfOpenProbeInFlight) cb.halfOpenProbeInFlight = false;
}

/**
 * Record a browser success for an engine (resets breaker).
 * @param {string} engineName
 */
export function recordBrowserSuccess(engineName) {
  _circuitBreakers.delete(engineName);
}

/** Infrastructure error patterns that trip the circuit breaker */
const _INFRA_ERROR_PATTERNS =
  /timeout|crashed|out of memory|AbortError|Navigation timeout|has been closed|Target (?:page|context)|ERR_TIMED_OUT/i;

/**
 * Check if an error is an infrastructure error (should trip breaker).
 * @param {Error} err
 * @returns {boolean}
 */
export function isInfrastructureError(err) {
  return _INFRA_ERROR_PATTERNS.test(err?.message || '');
}

/** Test-only: reset all circuit breakers */
export function _resetCircuitBreakers() {
  _circuitBreakers.clear();
}

/** Test-only: get circuit breaker state for an engine */
export function _getCircuitBreaker(engineName) {
  return _circuitBreakers.get(engineName);
}
