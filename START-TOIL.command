#!/bin/zsh
cd "$(dirname "$0")" || exit 1
toil_node="$(command -v node)"
if [[ -z "$toil_node" && -x "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" ]]; then
  toil_node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
fi
if [[ -z "$toil_node" ]]; then
  echo 'Install Node.js 22 or newer, then open this file again.'
  read -r '?Press Return to close.'
  exit 1
fi
if [[ -f node_modules/.package-map.json && ( ! -r node_modules/zod/package.json || ! -r node_modules/ws/package.json ) ]]; then
  "$toil_node" RESTORE-DEPENDENCIES.mjs || exit 1
fi
exec "$toil_node" scripts/start.mjs --no-open "$@"
