// SPDX-License-Identifier: MIT
// MCP tool registry shim — re-exports the full surface of the split modules
// so consumers (mcp-protocol.mjs, mcp.mjs, tests) are unchanged:
//   TOOLS, TOOL_HANDLERS, _frameContent, _truncateJsonFields,
//   _structuralTruncateJson, safeId, rpcResult, rpcError, config
//
// Split: mcp-tool-defs.mjs (TOOLS + JSON-RPC helpers + config) +
//        mcp-tool-handlers.mjs (TOOL_HANDLERS + _ssrfGuard).
export * from './mcp-tool-defs.mjs';
export * from './mcp-tool-handlers.mjs';
