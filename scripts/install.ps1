<#
.SYNOPSIS
    pagehaul — Install script for Windows (PowerShell)
.DESCRIPTION
    Installs pagehaul globally via npm and optionally installs Playwright browsers.
.NOTES
    Requires: Node.js >= 22.12.0, PowerShell 5.1+ or PowerShell Core 6+
#>

param(
    [switch]$InstallBrowsers,
    [switch]$SkipNpmInstall,
    [string]$NpmRegistry = "https://registry.npmjs.org"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

# Check Node.js version
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js not found. Please install Node.js >= 22.12.0 from https://nodejs.org/"
    exit 1
}

$nodeVersion = node --version
if ($nodeVersion -match '^v(\d+)\.(\d+)') {
    $major = [int]$matches[1]
    $minor = [int]$matches[2]
    if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 12)) {
        Write-Error "Node.js $nodeVersion detected. pagehaul requires Node.js >= 22.12.0"
        Write-Error "Upgrade from https://nodejs.org/"
        exit 1
    }
    Write-Host "Node.js $nodeVersion OK"
} else {
    Write-Warning "Could not parse Node.js version: $nodeVersion"
}

# Install pagehaul globally
if (-not $SkipNpmInstall) {
    Write-Host "Installing pagehaul globally..."
    npm install -g pagehaul --registry $NpmRegistry
    Write-Host "pagehaul installed successfully"
}

# Verify installation
try {
    $version = pagehaul --version 2>&1
    Write-Host "pagehaul version: $version"
} catch {
    Write-Warning "pagehaul command not found in PATH. You may need to restart your shell or add npm global prefix to PATH."
    Write-Host "npm global prefix: $(npm prefix -g)"
}

# Install Playwright browsers if requested
if ($InstallBrowsers) {
    Write-Host "Installing Playwright browsers (Chromium + Firefox)..."
    try {
        npx playwright install chromium firefox --with-deps
        Write-Host "Browsers installed successfully"
    } catch {
        Write-Warning "Failed to install browsers. Run manually: npx playwright install chromium firefox --with-deps"
    }
}

Write-Host ""
Write-Host "Installation complete!"
Write-Host "Try: pagehaul scrape https://example.com"
Write-Host "MCP config: { `"command`": `"npx`", `"args`": [`"-y`", `"-p`", `"pagehaul`", `"pagehaul-mcp`"] }"