# Toil — self-hosted Mongolian speech

## Keyless studio on Mac

Double-click `START-TOIL-LOCAL.command` or run `node scripts/start.mjs --local-speech`. Open http://127.0.0.1:8788. This separate launch ignores the private .env file, selects the installed local model, and starts with cloud credentials disabled. The usual studio still uses its own settings on port 8787. The Python speech service binds to loopback on port 8790.

Choose a source and press **Эхлэх**. The recognition language is fixed to **Монгол**. Use **+** to check a typed claim against the built-in official records. General web research needs the separately configured regular studio.

A fresh Mac requires Node 22+, Python 3.11/3.12, the project dependencies, and the installed checkpoint. Run `sh scripts/setup-speech.sh` for the speech dependencies and weights, then `corepack pnpm install --frozen-lockfile` and `node scripts/build.mjs` for a source checkout. Normal keyless launch uses offline weights. Set `STT_DEVICE=cpu` for CPU or leave it at auto for Apple MPS when supported.

## Model provenance and exact upstream architecture

The requested [tugstugi/mongolian-speech-recognition](https://github.com/tugstugi/mongolian-speech-recognition) documents training a CNN + bidirectional LSTM + character CTC model (CRNN), and also contains QuartzNet and other architectures. Its README describes the single-speaker MBSpeech dataset and training, but no compatible trained CRNN weights were found in its releases. The original repository's code is fetched at a pinned commit by setup rather than redistributed. Check upstream data/code usage terms before redistribution.

For real recognition without training from scratch, setup downloads the same author's distinct [Mongolian wav2vec2 model](https://huggingface.co/tugstugi/wav2vec2-large-xlsr-53-mongolian) (Apache-2.0 model card; training on Common Voice Mongolian). This is **not** a CRNN checkpoint. Both models have locally implemented inference paths; wav2vec2 is the default. Recognition can be imperfect, especially with noise or short cut-off fragments. No fabricated transcriptions are generated.

To train the original CRNN, obtain the [MBSpeech dataset](https://github.com/tugstugi/mongolian-speech-recognition/tree/master/datasets) with permission to use it. Provide a directory containing `metadata.csv` (pipe-delimited filename stem, seconds, Mongolian transcript) and `wavs/<filename>.wav`. A compatible, appropriately licensed labeled Mongolian corpus converted to this format also works. The modern training command uses the original model and vocabulary, 32-bin log-mel audio, CTC loss, Adam and a deterministic holdout. Training runs on CPU for CTC compatibility; it is not a quick demo setup. Evaluate on independent speakers and report WER/CER before use.

```sh
.venv/bin/python apps/speech/train_crnn.py --dataset /path/to/MBSpeech-1.0 --epochs 50 --output .models/crnn.pt
STT_ARCHITECTURE=crnn STT_MODEL_PATH=.models/crnn.pt STT_PROVIDER=local node scripts/start.mjs
```

The CRNN route requires actual trained weights and rejects missing or incompatible checkpoints. No claim is made that a trained CRNN checkpoint exists or that the full training has been completed.

## Verify with real audio

Use a real Mongolian human speech recording in PCM16 WAV, 1–15 seconds, and a phrase known independently from the recording. Public Mongolian development examples are available from [Google FLEURS](https://huggingface.co/datasets/google/fleurs), configuration `mn_mn`. Check its dataset terms. Do not use synthetic or fixture transcriptions as evidence of recognition quality.

```sh
node scripts/verify-live.mjs --local-speech /path/to/real.wav --expect-text 'бодит хэллэг' --transcription-only
```

Omit `--transcription-only` to additionally require working external evidence search. The verification tool checks for a source-backed result rather than manufacturing one. The historic example fixtures are for regression tests only, not live demonstrations.

For a dataset reference TSV and a directory of PCM16 samples:

```sh
.venv/bin/python apps/speech/verify_samples.py --wav-directory samples --references samples/references.tsv
node tests/e2e/local-real-audio.mjs samples/10006407814778220908.wav 'хамгийн өргөн'
node tests/e2e/local-real-audio.mjs samples/10006407814778220908.wav 'хамгийн өргөн' --microphone
```

### Recorded validation on this Mac

Four independent human recordings from FLEURS `mn_mn` development data were recognized by the actual local model on MPS: 0.17–1.31 seconds of inference per 8.5–9.8-second recording; aggregate WER 57.6%. The sample is too small for a general accuracy claim. CPU inference on the first 8.64-second recording took 0.53 seconds and gave the same recognized text. Silence, malformed audio, and missing checkpoint (503, not a fake transcript) handling passed. The Node API's real WebSocket verification matched the independently known phrase `дэлхий дээрх хамгийн` in the first recording. The actual Chrome file upload and microphone capture path (recording replay into browser's test microphone, not a physical microphone) displayed recognized captions containing `хамгийн өргөн`; both passed. All 146 automated tests passed (many are simulated provider unit tests, not speech accuracy measurements).

An actual end-to-end external evidence verdict still requires a usable evidence API credential. No evidence credential was configured for this validation; the full verification command refused to send audio for a verdict test rather than fabricate a result. The original CRNN passed a model architecture forward-pass smoke check but has not been trained.
