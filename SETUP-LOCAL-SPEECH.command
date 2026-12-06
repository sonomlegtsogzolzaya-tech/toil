#!/bin/zsh
cd "$(dirname "$0")" || exit 1
toil_python="$(command -v python3.12)"
if [[ -z "$toil_python" && -x "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3.12" ]]; then
  toil_python="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3.12"
fi
if [[ -z "$toil_python" ]]; then toil_python="$(command -v python3)"; fi
if [[ -z "$toil_python" ]]; then
  echo 'Install Python 3.12, then run this setup again.'
  read -r '?Press Return to close.'
  exit 1
fi
TOIL_PYTHON="$toil_python" sh scripts/setup-speech.sh || exit 1
echo 'Local speech setup is complete. Open START-TOIL.command next.'
read -r '?Press Return to close.'
