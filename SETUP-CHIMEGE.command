#!/bin/zsh
cd "$(dirname "$0")" || exit 1
toil_setup_node="$(command -v node)"
if [[ -z "$toil_setup_node" && -x "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" ]]; then
  toil_setup_node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
fi
if [[ -z "$toil_setup_node" ]]; then
  echo 'Install Node.js 22 or newer, then open this file again.'
  read -r '?Press Return to close.'
  exit 1
fi
"$toil_setup_node" scripts/setup.mjs --chimege "$@"
toil_setup_status=$?
if [[ -t 0 ]]; then
  read -r '?Press Return to close.'
fi
exit "$toil_setup_status"
