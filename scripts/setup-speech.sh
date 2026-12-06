#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python_bin=${TOIL_PYTHON:-python3}
"$python_bin" -m venv .venv
if [ "$(uname -s)-$(uname -m)" = Darwin-arm64 ] && .venv/bin/python -c 'import sys; assert sys.version_info[:2] == (3,12)' 2>/dev/null; then
  .venv/bin/python -m pip install -r apps/speech/requirements-macos-arm64-py312.lock.txt
else
  .venv/bin/python -m pip install -r apps/speech/requirements.txt
fi
mkdir -p .models/tugstugi-wav2vec2 .upstream
if [ ! -d .upstream/mongolian-speech-recognition/.git ]; then
  git clone https://github.com/tugstugi/mongolian-speech-recognition .upstream/mongolian-speech-recognition
fi
git -C .upstream/mongolian-speech-recognition checkout 76d970f6b74000ec834512114b9038f14a102c36
base=https://huggingface.co/tugstugi/wav2vec2-large-xlsr-53-mongolian/resolve/c9f41223fbca3096565900c2c79a5a23cc793dfe
for name in config.json preprocessor_config.json tokenizer_config.json special_tokens_map.json vocab.json pytorch_model.bin; do
  if [ ! -s ".models/tugstugi-wav2vec2/$name" ]; then
    curl -fL --retry 3 "$base/$name" -o ".models/tugstugi-wav2vec2/$name.part"
    mv ".models/tugstugi-wav2vec2/$name.part" ".models/tugstugi-wav2vec2/$name"
  fi
done
.venv/bin/python -c 'import hashlib; from pathlib import Path; p=Path(".models/tugstugi-wav2vec2/pytorch_model.bin"); f=p.open("rb"); digest=hashlib.file_digest(f,"sha256").hexdigest(); assert digest=="a47ec4a791b0fd90d62b19a0eaa3a6a8875661f796dda6b6049205c55f862869", "Model weights failed SHA-256 verification; remove only this invalid download and retry."'
