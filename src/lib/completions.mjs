// SPDX-License-Identifier: MIT
// ─── SHELL COMPLETIONS ────────────────────────────────────────────────────────
// Generates bash/zsh/fish completion scripts from SUBCOMMANDS and SUBCOMMAND_FLAGS in args.mjs.

import { SUBCOMMANDS, SUBCOMMAND_FLAGS } from './args.mjs';
import { VALID_FORMATS } from './constants.mjs';

// why: derive unique flags from SUBCOMMAND_FLAGS — single source of truth, no drift
const ALL_FLAGS = [...new Set(Object.values(SUBCOMMAND_FLAGS).flat())].map((f) => `--${f}`);
ALL_FLAGS.push('--help');

function generateBash() {
  const subs = [...SUBCOMMANDS].join(' ');
  return `# pagehaul bash completions
_pagehaul() {
  local cur prev subcmds
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  subcmds="${subs}"

  # Complete subcommands (first arg)
  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "\${subcmds}" -- "\${cur}") )
    return 0
  fi

  # Complete flag values
  case "\${prev}" in
    --tier)     COMPREPLY=( $(compgen -W "ultralight light balanced heavy auto" -- "\${cur}") ); return 0 ;;
    --format)   COMPREPLY=( $(compgen -W "${VALID_FORMATS.join(' ')}" -- "\${cur}") ); return 0 ;;
    --browser)  COMPREPLY=( $(compgen -W "auto chromium chrome firefox edge" -- "\${cur}") ); return 0 ;;
    --wait-until) COMPREPLY=( $(compgen -W "domcontentloaded load networkidle" -- "\${cur}") ); return 0 ;;
  esac

  # Complete flags (-- prefix)
  if [[ "\${cur}" == --* ]]; then
    COMPREPLY=( $(compgen -W "${ALL_FLAGS.join(' ')}" -- "\${cur}") )
  fi
}
complete -F _pagehaul pagehaul
`;
}

function generateZsh() {
  const subs = [...SUBCOMMANDS].join(' ');
  return `# pagehaul zsh completions
_pagehaul() {
  local -a commands
  commands=(${subs})

  if (( CURRENT == 2 )); then
    compadd -a commands
    return
  fi

  local cur="\${words[CURRENT]}"
  local prev="\${words[CURRENT-1]}"

  case "\${prev}" in
    --tier)     compadd ultralight light balanced heavy auto ;;
    --format)   compadd ${VALID_FORMATS.join(' ')} ;;
    --browser)  compadd auto chromium chrome firefox edge ;;
    --wait-until) compadd domcontentloaded load networkidle ;;
    --*)        ;;
  esac

  if [[ "\${cur}" == --* ]]; then
    local -a flags=(${ALL_FLAGS.join(' ')})
    compadd -a flags
  fi
}
compdef _pagehaul pagehaul
`;
}

function generateFish() {
  const subList = [...SUBCOMMANDS].map((s) => `-a "${s}"`).join(' ');
  return `# pagehaul fish completions
complete -c pagehaul -f

# Subcommands
complete -c pagehaul -n "__fish_use_subcommand" ${subList}

# Flag values (subcommand-scoped)
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l tier -a "ultralight light balanced heavy auto" -d "Scraping tier"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l format -a "${VALID_FORMATS.join(' ')}" -d "Output format"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l browser -a "auto chromium chrome firefox edge" -d "Browser engine"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l wait-until -a "domcontentloaded load networkidle" -d "Page load strategy"

# Flags (all subcommands)
complete -c pagehaul -l timeout -d "Request timeout (ms)"
complete -c pagehaul -l proxy -d "Proxy URL"
complete -c pagehaul -l out -d "Output file"
complete -c pagehaul -l selector -d "CSS selector for extraction"
complete -c pagehaul -l no-cache -d "Skip disk cache"
complete -c pagehaul -l no-rate-limit -d "Skip rate limiting"
complete -c pagehaul -l verbose -d "Show tier selection info"
complete -c pagehaul -l quiet -d "Suppress non-error output"
complete -c pagehaul -l help -d "Show help"

# Crawl-specific flags
complete -c pagehaul -n "__fish_seen_subcommand_from crawl" -l crawl-depth -d "Max link-follow depth"
complete -c pagehaul -n "__fish_seen_subcommand_from crawl" -l crawl-max-pages -d "Max pages to fetch"
complete -c pagehaul -n "__fish_seen_subcommand_from crawl" -l checkpoint -d "Enable checkpoint saves"
complete -c pagehaul -n "__fish_seen_subcommand_from crawl" -l throttle -d "Per-domain delay (ms)"
complete -c pagehaul -n "__fish_seen_subcommand_from crawl" -l no-check-robots -d "Respect robots.txt"

# Scrape-specific flags
complete -c pagehaul -n "__fish_seen_subcommand_from scrape" -l screenshot -d "Screenshot output path"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape" -l solve-cf -d "Attempt Cloudflare solving"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape" -l block-webrtc -d "Block WebRTC"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape" -l canvas-noise -d "Add canvas fingerprint noise"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape" -l google-search -d "Use Google search UA"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape" -l session -d "Session ID for persistence"

# Map-specific flags
complete -c pagehaul -n "__fish_seen_subcommand_from map" -l sitemap -d "Sitemap URL"
`;
}

export function generateCompletions(shell) {
  switch (shell) {
    case 'bash':
      return generateBash();
    case 'zsh':
      return generateZsh();
    case 'fish':
      return generateFish();
    default:
      return '';
  }
}
