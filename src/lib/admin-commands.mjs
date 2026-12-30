// SPDX-License-Identifier: MIT
// ─── ADMIN SUBCOMMAND HANDLERS ─────────────────────────────────────────────
// Extracted from cli-commands.mjs for cohesion. These handlers run before
// scrape setup — they don't need browser, proxy, or URL validation.
// Admin handlers use raw console.log/process.exit, NOT cli-utils.mjs helpers.

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import _nodePath from 'node:path';
import { redactUrlsInText } from './ssrf.mjs';

// ponytail: ESM modules don't have require — create it from import.meta.url
const _require = createRequire(import.meta.url);

// SEC: allowlist — rejects unknown browser names before exec
const INSTALLABLE = new Set(['chromium', 'chromium-headless-shell', 'firefox', 'webkit']);

/**
 * Run system diagnostics.
 * @param {object} cli - Parsed CLI flags (uses cli.online, cli.probe)
 */
export async function handleDoctor(cli) {
  const { runDoctor } = await import('./doctor.mjs');
  // SEC: --probe is a user-supplied URL that doctor will fetch. It crosses the same trust
  // boundary as any other outbound request in this codebase, so it goes through validateUrl —
  // otherwise `pagehaul doctor --probe http://169.254.169.254/` turns a diagnostic into an
  // SSRF probe of the host's metadata service.
  //
  // why `if (!(await validateUrl(...)))` and not a try/catch: validateUrl returns FALSE for a
  // blocked host — it only THROWS on DNS failure. An earlier draft wrapped the call in
  // try/catch and therefore passed every blocked host straight through to fetch; the guard
  // looked present in review and did nothing at runtime. This is the codebase-wide pattern
  // (browser-extract, bulk, serve-handlers' requireValidUrl); follow it.
  let probeUrl;
  if (cli.probe) {
    const { validateUrl, ssrfBlockedError } = await import('./ssrf.mjs');
    try {
      if (!(await validateUrl(cli.probe))) {
        // ssrfBlockedError returns a redacted STRING (not an Error), and already routes the
        // URL through redactUrl — wrapping it in redactUrlsInText is unnecessary, and an
        // earlier draft appended `.message` to it, printing "undefined" to the user.
        console.error(`--probe rejected: ${ssrfBlockedError(cli.probe)}`);
        process.exit(1);
      }
    } catch (err) {
      // DNS_LOOKUP_FAILED throws rather than returning false — fail closed, same as validateUrl.
      console.error(`--probe rejected: ${redactUrlsInText(err.message)}`);
      process.exit(1);
    }
    probeUrl = cli.probe;
  }
  await runDoctor({ online: !!cli.online, probeUrl });
}

/**
 * Show or locate config files.
 * @param {object} cli - Parsed CLI flags (uses cli.path, cli.raw)
 * @param {string[]} args - Raw positional args
 */
export async function handleConfig(cli, _args) {
  const fs = await import('node:fs');
  const pathMod = await import('node:path');
  const { loadConfig, DEFAULTS, resolveHomeDir } = await import('./config.mjs');
  const { redactProxy } = await import('./proxy.mjs');

  const findConfigFile = () => {
    const home = resolveHomeDir();
    const candidates = [
      pathMod.default.join(process.cwd(), 'scrape.config.json'),
      ...(home ? [pathMod.default.join(home, '.scrape', 'config.json')] : []),
    ];
    return candidates.find((c) => fs.default.existsSync(c));
  };

  if (cli.path) {
    const found = findConfigFile();
    if (found) {
      console.log(found);
    } else {
      console.error('No config file found (using defaults)');
    }
  } else if (cli.raw) {
    const found = findConfigFile();
    if (found) {
      console.error(
        'Warning: --raw output may contain sensitive values (proxy credentials, API keys)',
      );
      console.log(fs.default.readFileSync(found, 'utf8'));
    } else {
      console.error('No config file found (using defaults)');
    }
  } else {
    // why the load is HERE: --path and --raw locate and print the file; they
    // never read the resolved config. Loading it up front made both fatal on a
    // malformed config — i.e. it broke the commands you run BECAUSE the config
    // is broken, and the plain `config` listing with it.
    const config = loadConfig();
    const found = findConfigFile();
    console.log(`Config file: ${found || '(none — using defaults)'}`);
    console.log('Resolved config:');
    for (const [key] of Object.entries(DEFAULTS)) {
      const val = config[key];
      let display;
      if (key === 'proxy' && val) {
        display = redactProxy(val);
      } else if (Array.isArray(val) && val.length === 0) {
        display = '(none)';
      } else if (val === null || val === undefined) {
        display = '(default)';
      } else {
        display = String(val);
      }
      console.log(`  ${key.padEnd(14)}${display}`);
    }
    console.log('\nSource: CLI flags > scrape.config.json > ~/.scrape/config.json > defaults');
  }
}

/**
 * Generate shell completion script.
 * @param {object} cli - Parsed CLI flags (uses cli.url as shell fallback)
 * @param {string[]} args - Raw positional args
 */
export async function handleCompletion(cli, args) {
  const shell = cli.url || args.find((a) => !a.startsWith('-') && a !== 'completion');
  if (!shell || !['bash', 'zsh', 'fish'].includes(shell)) {
    console.error('Usage: pagehaul completion <shell>');
    console.error('Supported shells: bash, zsh, fish');
    process.exit(1);
  }
  const { generateCompletions } = await import('./completions.mjs');
  const script = generateCompletions(shell);
  console.log(script);
  console.error(`# Install: pagehaul completion ${shell} >> appropriate-config-file`);
}

/**
 * Resolve the patchright-core CLI entrypoint without trusting a subpath.
 *
 * `require.resolve('patchright-core/cli.js')` fails on patchright-core >=1.61.1 with
 * ERR_PACKAGE_PATH_NOT_EXPORTED: the file is on disk and is the package's `bin`, but
 * `exports` no longer maps the subpath. `./package.json` IS still exported, so the
 * `bin` field is the authoritative, version-independent way to find the entrypoint —
 * it is exactly what npm links into `node_modules/.bin`.
 *
 * Throws MODULE_NOT_FOUND if the package is genuinely absent, so callers can tell
 * "not installed" from "installed but unresolvable".
 *
 * @param {NodeRequire} req - a `createRequire` instance scoped to this module
 * @returns {string} absolute path to the patchright-core CLI
 */
export function _resolvePatchrightCli(req) {
  const path = _nodePath;
  const pkgJsonPath = req.resolve('patchright-core/package.json');
  const bin = req('patchright-core/package.json').bin;
  // `bin` is a string when the package has one entry, a name->path map when it has many
  const rel = typeof bin === 'string' ? bin : bin?.['patchright-core'];
  if (!rel) {
    const err = new Error('patchright-core declares no `patchright-core` bin entry');
    err.code = 'ERR_NO_BIN_ENTRY';
    throw err;
  }
  // path.join emits backslashes on Windows; normalize to forward slashes so the
  // resolved CLI works identically on Windows, macOS, and Linux. execFileSync and
  // fs.accept forward slashes on Windows, and the callers/tests assert on the
  // forward-slash `cli.js` ending.
  return path.join(path.dirname(pkgJsonPath), rel).replace(/\\/g, '/');
}

/**
 * Install Chromium or Firefox via patchright-core CLI.
 * @param {object} cli - Parsed CLI flags (uses cli.browser, cli.help)
 */
export async function handleBrowserInstall(cli) {
  if (cli.help) {
    console.log('Usage: pagehaul browser-install [options]');
    console.log('');
    console.log('Install browsers for pagehaul browser tiers (balanced/heavy).');
    console.log('');
    console.log('Options:');
    console.log(
      '  --browser <name>   Browser to install (default: chromium chromium-headless-shell)',
    );
    console.log(
      '                     Supported: chromium, chromium-headless-shell, firefox, webkit',
    );
    console.log('  --help             Show this help');
    console.log('');
    console.log('Examples:');
    console.log('  pagehaul browser-install                   # Install Chromium (default)');
    console.log('  pagehaul browser-install --browser=firefox  # Install Firefox');
    return;
  }

  // SEC: resolve patchright-core CLI directly — never `npx patchright` (unpinned)
  let cliPath;
  try {
    cliPath = _resolvePatchrightCli(_require);
  } catch (err) {
    // why two messages: `exports` governs subpath RESOLUTION, not what npm installs.
    // A package can be present and installed-as-a-bin while `require.resolve` refuses
    // its subpath — which is exactly patchright-core >=1.61.1 (dropped './cli.js' from
    // `exports`, file still on disk). The old bare catch called that "not found" and
    // told users to install a package they already had.
    if (err?.code === 'MODULE_NOT_FOUND') {
      console.error('patchright-core not found. Install it first: npm install patchright-core');
    } else {
      console.error(
        `patchright-core is installed but its CLI could not be resolved (${err?.code ?? 'unknown'}). ` +
          'Reinstall it with: npm install patchright-core',
      );
    }
    process.exit(1);
  }

  // Parse --browser flag (default: chromium + chromium-headless-shell for headless: "shell")
  const rawBrowser = cli.browser || 'chromium chromium-headless-shell';
  const browsers = rawBrowser.split(/\s+/).filter(Boolean);

  // SEC: validate against allowlist before exec
  const invalid = browsers.filter((b) => !INSTALLABLE.has(b));
  if (invalid.length > 0) {
    console.error(`Invalid browser: ${invalid.join(', ')}`);
    console.error(`Supported: ${[...INSTALLABLE].join(', ')}`);
    process.exit(1);
  }

  console.log(`Installing: ${browsers.join(', ')}...`);
  try {
    execFileSync(process.execPath, [cliPath, 'install', ...browsers], {
      stdio: 'inherit',
      timeout: 300_000, // 5 min max
    });
  } catch (err) {
    console.error(`Installation failed: ${redactUrlsInText(err.message)}`);
    process.exit(1);
  }

  // Verify installation by running detection
  const { detectBrowsers } = await import('./detect.mjs');
  const { _resetDetectionCache } = await import('./detect.mjs');
  _resetDetectionCache();
  const found = detectBrowsers();
  if (found.length > 0) {
    console.log('');
    console.log('Detected browsers:');
    for (const b of found) {
      const coherence = b.fingerprintCoherent ? ' (fingerprint coherence)' : '';
      console.log(`  ${b.icon} ${b.name} — ${b.path}${coherence}`);
    }
  } else {
    console.warn('');
    console.warn('No browsers detected after install. Check your system configuration.');
  }
}

/**
 * Initialize scrape.config.json from example template.
 * Uses import.meta.url to locate the example — must be called from the admin-commands module context.
 */
export async function handleInit(options = {}) {
  const fs = await import('node:fs');
  const pathMod = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const targetPath = pathMod.default.join(process.cwd(), 'scrape.config.json');
  const dryRun = options.dryRun || options['dry-run'] || false;

  try {
    // why one level, not three: the example ships at the PACKAGE ROOT — `files[]`
    // in package.json lists `scrape.config.json.example` alongside `scrape.mjs`, so
    // it sits next to the entrypoint, one level above this module (`lib/`). Counting
    // three levels resolved to the repo root in the dev tree (which happens to carry
    // its own copy, so it looked right) and to `node_modules/` in the packed layout,
    // where it does not exist on ANY install. Counting levels is wrong in both.
    const pkgRoot = pathMod.default.join(
      pathMod.default.dirname(fileURLToPath(import.meta.url)),
      '..',
    );
    const examplePath = pathMod.default.join(pkgRoot, 'scrape.config.json.example');

    if (!fs.default.existsSync(examplePath)) {
      console.error(
        'Example config not found. See https://github.com/pagehaul-dev/pagehaul#configuration',
      );
      process.exit(1);
    }

    if (dryRun) {
      console.log(`[dry-run] Would create ${targetPath}`);
      console.log(
        '[dry-run] Would wire pagehaul into MCP client configs (Claude Code, Cursor, Windsurf).',
      );
      return;
    }

    // SEC: restrict config permissions — scrape.config.json may contain proxy credentials
    const fd = fs.default.openSync(targetPath, 'wx', 0o600);
    fs.default.writeSync(fd, fs.default.readFileSync(examplePath));
    fs.default.closeSync(fd);
  } catch (err) {
    if (err.code === 'EEXIST') {
      console.error('scrape.config.json already exists. Delete it first to reinitialize.');
      process.exit(1);
    }
    throw err;
  }

  console.log('Created scrape.config.json in current directory.\n');
  console.log('Key settings:');
  console.log('  tier        Which scraping engine to use (default: auto)');
  console.log('              auto = try HTTP first, escalate to browser if needed');
  console.log('              ultralight/light = HTTP only (fast, low RAM)');
  console.log('              balanced/heavy = Chromium (handles JS sites, more RAM)\n');
  console.log('  format      Output format (default: markdown)');
  console.log('              markdown = LLM-friendly text');
  console.log('              json = structured data with metadata');
  console.log('              html = raw cleaned HTML\n');
  console.log('  browser     Which browser for balanced/heavy tiers (default: auto)');
  console.log('              auto = find installed browser automatically\n');
  console.log('  proxy       Proxy URL for requests (default: none)');
  console.log('              Format: http://host:port or socks5://host:port\n');
  console.log("Edit scrape.config.json to customize. Most users don't need to — defaults work.");
  console.log('Docs: https://github.com/pagehaul-dev/pagehaul#configuration');

  // Wire MCP client configs so AI agents can use pagehaul immediately.
  // Non-interactive without --yes: print the entry and skip out-of-cwd writes.
  if (!options.yes && !process.stdin.isTTY) {
    console.log('Skipping MCP client wiring (non-interactive; pass --yes to write).');
    console.log('Add to your MCP client config:');
    console.log(JSON.stringify({ command: 'npx', args: ['-y', '-p', 'pagehaul', 'pagehaul-mcp'] }));
    return;
  }
  await _wireMcpClients();
}

/**
 * Detect common MCP client config files and offer to add pagehaul to them.
 * Covers Claude Code (global + project), Cursor, and Windsurf.
 * Non-interactive: prints instructions for manual setup if no config is found.
 */
async function _wireMcpClients() {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const pathMod = await import('node:path');

  const home = os.homedir();
  const mcpEntry = {
    command: 'npx',
    args: ['-y', '-p', 'pagehaul', 'pagehaul-mcp'],
  };

  // Known MCP client config locations and their JSON structure
  const clients = [
    {
      name: 'Claude Code',
      path: pathMod.default.join(home, '.claude.json'),
      key: 'mcpServers',
      format: 'flat',
    },
    {
      name: 'Cursor',
      path: pathMod.default.join(home, '.cursor', 'mcp.json'),
      key: 'mcpServers',
      format: 'flat',
    },
    {
      name: 'Windsurf',
      path: pathMod.default.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      key: 'mcpServers',
      format: 'flat',
    },
  ];

  let found = 0;
  for (const client of clients) {
    let config;
    try {
      config = JSON.parse(fs.default.readFileSync(client.path, 'utf8'));
    } catch {
      continue; // file doesn't exist or is invalid JSON
    }

    found++;
    if (config[client.key]?.pagehaul) {
      console.log(`\n✅ ${client.name}: pagehaul MCP server already configured in ${client.path}`);
      continue;
    }

    if (!config[client.key] || typeof config[client.key] !== 'object') {
      config[client.key] = {};
    }
    config[client.key].pagehaul = mcpEntry;

    try {
      fs.default.writeFileSync(client.path, JSON.stringify(config, null, 2) + '\n', 'utf8');
      console.log(`\n✅ ${client.name}: added pagehaul MCP server to ${client.path}`);
    } catch (err) {
      console.log(
        `\n⚠️  ${client.name}: could not write ${client.path} (${redactUrlsInText(err.message)})`,
      );
      console.log(
        `   Add manually: "pagehaul": { "command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"] }`,
      );
    }
  }

  if (found === 0) {
    console.log('\n--- MCP Client Setup ---');
    console.log('No MCP client configs found. To use pagehaul with AI agents, add this to your');
    console.log('MCP client config (Claude Code: ~/.claude.json, Cursor: ~/.cursor/mcp.json):');
    console.log('');
    console.log(JSON.stringify({ mcpServers: { pagehaul: mcpEntry } }, null, 2));
    console.log('');
    console.log('Or use the one-liner: npx -y -p pagehaul pagehaul-mcp');
  }
}
