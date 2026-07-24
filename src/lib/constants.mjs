// SPDX-License-Identifier: MIT
// why: shared numeric constants — single source of truth to prevent drift
export const MAX_HOPS = 10;
export const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB — OOM prevention
