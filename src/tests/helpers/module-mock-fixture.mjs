// SPDX-License-Identifier: MIT
// A transitive importer of ssrf.mjs. It exists so the negative control can
// trigger the incomplete-surface load-time failure in a TRANSITIVE importer —
// which is where it actually surfaces, not at the mock.module call site.
import { redactUrlsInText } from '../../lib/ssrf.mjs';

export const redacted = (text) => redactUrlsInText(text);
