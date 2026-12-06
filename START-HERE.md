# Toil 0.5 — Сонс. Нягтал.

**Үүлэн архитектур / Cloud architecture.** Gemini performs Mongolian speech transcription, claim extraction, translation and evidence-based checking entirely on the server. The cinematic UI and Chrome extension remain unchanged; neither runs an AI model on the device.

## Cloud launch

Follow [CLOUD-DEPLOY.md](CLOUD-DEPLOY.md) to create a Cloud Run service. The backend is a small Node.js container; no Python, GPU or model download is needed. Keep the Gemini key in Secret Manager, and share only the separate Toil access token with authorized clients.

After successful deployment:

1. Open the HTTPS service URL.
2. In the studio connection settings, enter the Toil access token and connect.
3. Load `dist/extension` in Chrome (Developer mode → Load unpacked), enter the same HTTPS server URL and Toil token in its settings.
4. Select a recording, microphone or browser tab and start listening. Mongolian captions, extracted claims and sourced verdicts arrive from the cloud.

## Development/test only

The packaged API and web studio can also be tested locally using Gemini's **remote** API; this is not a deployed cloud instance. Copy `.env.example` to `.env`, set the private Gemini key, then run:

```sh
node scripts/start.mjs --no-open
```

For source changes, Node 22+ and locked dev dependencies are needed:

```sh
corepack pnpm install --frozen-lockfile
node scripts/check.mjs
```

The four real Mongolian test clips in `samples` are licensed FLEURS recordings. Verify the production API with the command in [CLOUD-DEPLOY.md](CLOUD-DEPLOY.md). No fixture verdict is used in live sessions. The prior self-hosted PyTorch route is historical and is not used in cloud production.
