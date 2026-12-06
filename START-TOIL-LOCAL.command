#!/bin/zsh
cd "$(dirname "$0")" || exit 1
exec ./START-TOIL.command --local-speech
