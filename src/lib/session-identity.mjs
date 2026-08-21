// SPDX-License-Identifier: MIT
// ─── SESSION IDENTITY WITH ERROR SCORING ─────────────────────────────────────
// Source: Crawlee session.ts, Scrapling proxy_rotation.py.
// Session = identity (cookies + UA + proxy binding). Error scoring retires
// bad sessions automatically. Prevents wasting requests on blocked identities.

const DEFAULT_MAX_ERROR_SCORE = 3;
const DEFAULT_MAX_USAGE = 50;
const ERROR_DECAY = 0.5; // markGood decays score by this amount

/**
 * Create a session identity with error scoring.
 * @param {Object} [opts]
 * @param {string} [opts.id] - Session identifier
 * @param {string} [opts.proxyUrl] - Proxy URL binding
 * @param {string} [opts.userAgent] - User agent binding
 * @param {number} [opts.maxErrorScore] - Max error score before retirement
 * @param {number} [opts.maxUsage] - Max usage count before retirement
 * @returns {Object} Session with markGood/markBad/isRetired/isUsable
 */
export function createSession(opts = {}) {
  const {
    id = `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    proxyUrl = null,
    userAgent = null,
    maxErrorScore = DEFAULT_MAX_ERROR_SCORE,
    maxUsage = DEFAULT_MAX_USAGE,
  } = opts;

  let errorScore = 0;
  let usageCount = 0;
  let retired = false;
  let retiredReason = null;

  return {
    get id() {
      return id;
    },
    get proxyUrl() {
      return proxyUrl;
    },
    get userAgent() {
      return userAgent;
    },
    get errorScore() {
      return errorScore;
    },
    get usageCount() {
      return usageCount;
    },
    get retired() {
      return retired;
    },
    get retiredReason() {
      return retiredReason;
    },

    /**
     * Mark a successful request. Decays error score and increments usage.
     * @returns {boolean} true if session is still usable after marking
     */
    markGood() {
      usageCount++;
      errorScore = Math.max(0, errorScore - ERROR_DECAY);
      if (usageCount >= maxUsage) {
        retired = true;
        retiredReason = `max usage (${maxUsage})`;
      }
      return !retired;
    },

    /**
     * Mark a failed request. Increments error score.
     * @param {string} [reason] - Reason for failure (e.g. '403', '429')
     * @returns {boolean} true if session is still usable after marking
     */
    markBad(reason = 'unknown') {
      usageCount++;
      errorScore++;
      if (errorScore >= maxErrorScore) {
        retired = true;
        retiredReason = `max error score (${reason})`;
      } else if (usageCount >= maxUsage) {
        retired = true;
        retiredReason = `max usage (${maxUsage})`;
      }
      return !retired;
    },

    /**
     * Check if session can be used for a new request.
     * @returns {boolean}
     */
    isUsable() {
      return !retired && errorScore < maxErrorScore && usageCount < maxUsage;
    },

    /**
     * Force-retire this session.
     * @param {string} reason
     */
    retire(reason = 'manual') {
      retired = true;
      retiredReason = reason;
    },
  };
}

/**
 * Session pool — manages a collection of sessions with rotation.
 * Returns the next usable session, retiring exhausted ones.
 */
export class SessionPool {
  constructor(opts = {}) {
    this._sessions = [];
    this._maxSessions = opts.maxSessions || 10;
    this._sessionOpts = opts.sessionOpts || {};
  }

  /**
   * Get next usable session, or create a new one if under capacity.
   * @returns {Object|null} Session or null if pool is exhausted
   */
  next() {
    // Return first usable session
    for (const s of this._sessions) {
      if (s.isUsable()) return s;
    }
    // Create new if under capacity
    if (this._sessions.length < this._maxSessions) {
      const s = createSession(this._sessionOpts);
      this._sessions.push(s);
      return s;
    }
    return null; // all sessions exhausted
  }

  /**
   * Remove retired sessions from the pool.
   * @returns {number} Number of sessions removed
   */
  sweep() {
    const before = this._sessions.length;
    this._sessions = this._sessions.filter((s) => s.isUsable());
    return before - this._sessions.length;
  }

  /** @returns {number} Active session count */
  get size() {
    return this._sessions.filter((s) => s.isUsable()).length;
  }

  /** @returns {Object[]} All sessions (including retired) */
  all() {
    return [...this._sessions];
  }
}
