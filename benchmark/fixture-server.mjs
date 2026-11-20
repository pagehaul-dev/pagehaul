#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/fixture-server.mjs
 *
 * Minimal static file server for the clean-room audit fixture set.
 * Binds 127.0.0.1:17717 (pinned; never 0.0.0.0 &mdash; pagehaul hard rule:
 * server bind defaults to 127.0.0.1, never 0.0.0.0 without --host).
 * Serves benchmark/fixtures only; no directory traversal, no npm dependencies.
 *
 * Usage: node benchmark/fixture-server.mjs   # Ctrl-C to stop
 */

import { createServer } from "node:http";
import { statSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";

const HOST = "127.0.0.1";
const PORT = 17717;
const ROOT = join(import.meta.dirname, "fixtures");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".txt": "text/plain",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** Resolve a URL path to a file under ROOT, rejecting traversal. Returns null when unsafe. */
function resolveTarget(urlPath) {
  const parts = urlPath.replace(/^\/+/, "").split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === ".")) return null;
  return join(ROOT, ...parts);
}

const server = createServer((req, res) => {
  let urlPath;
  try {
    urlPath = new URL(req.url, "http://" + HOST).pathname;
  } catch {
    res.statusCode = 400;
    res.setHeader("Content-Type", "text/plain");
    res.end("bad request");
    return;
  }
  const target = resolveTarget(urlPath);
  if (!target) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "text/plain");
    res.end("forbidden");
    return;
  }
  let targetFile = target;
  let stat;
  try {
    stat = statSync(target);
  } catch {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain");
    res.end("not found: " + urlPath);
    return;
  }
  // Directory request -> serve index.html inside it.
  if (stat.isDirectory()) {
    targetFile = join(target, "index.html");
    try {
      stat = statSync(targetFile);
    } catch {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain");
      res.end("not found: " + urlPath);
      return;
    }
  }
  if (!stat.isFile()) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain");
    res.end("not found: " + urlPath);
    return;
  }
  let body;
  try {
    body = readFileSync(targetFile);
  } catch {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain");
    res.end("not found: " + urlPath);
    return;
  }
  res.statusCode = 200;
  res.setHeader(
    "Content-Type",
    TYPES[extname(targetFile)] || "application/octet-stream",
  );
  res.setHeader("Content-Length", String(body.byteLength));
  res.end(body);
});

server.listen(PORT, HOST, () => {
  console.log(
    `fixture server listening on http://${HOST}:${PORT}/ (serving ${ROOT})`,
  );
});
