// SPDX-License-Identifier: MIT
// ─── SHELL COMPLETIONS ────────────────────────────────────────────────────────
// Generates bash/zsh/fish completion scripts from SUBCOMMANDS and SUBCOMMAND_FLAGS in args.mjs.

import { SUBCOMMANDS, SUBCOMMAND_FLAGS } from './args.mjs';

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
    --format)   COMPREPLY=( $(compgen -W "markdown html json" -- "\${cur}") ); return 0 ;;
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
    --format)   compadd markdown html json ;;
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

# Flag values
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l tier -a "ultralight light balanced heavy auto"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l format -a "markdown html json"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l browser -a "auto chromium chrome firefox edge"
complete -c pagehaul -n "__fish_seen_subcommand_from scrape crawl extract" -l wait-until -a "domcontentloaded load networkidle"

# Flags (all subcommands)
complete -c pagehaul -l tier -d "Scraping tier"
complete -c pagehaul -l format -d "Output format"
complete -c pagehaul -l timeout -d "Request timeout (ms)"
complete -c pagehaul -l proxy -d "Proxy URL"
complete -c pagehaul -l browser -d "Browser engine"
complete -c pagehaul -l out -d "Output file"
complete -c pagehaul -l verbose -d "Show tier selection info"
complete -c pagehaul -l quiet -d "Suppress non-error output"
complete -c pagehaul -l help -d "Show help"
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
