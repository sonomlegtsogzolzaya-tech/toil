# Toil 0.5 — Gemini-only cloud backend

The production image runs a lightweight Node.js server. Gemini performs audio transcription, claim extraction, translation and evidence-based fact-checking. No Python, PyTorch, model weights, ONNX model or GPU server is required. Chrome and the web studio capture short PCM chunks, send them over encrypted HTTPS/WSS and display results. Automatic local speaker embeddings are disabled; manual speaker labels and the existing UI remain available.

## Google Cloud Run

1. Sign in at https://console.cloud.google.com/run. Review the terms, select/create a project, and connect billing if required. A Gemini API key cannot provision servers.
2. Install the Google Cloud CLI or use Cloud Shell. Enable Cloud Run, Cloud Build, Artifact Registry and Secret Manager. Create a runtime service account whose Secret Manager access is limited to the two application secrets.
3. In Secret Manager create `toil-gemini` containing the Gemini API key and `toil-access` containing a different random 64-character token (`openssl rand -hex 32`). Never commit or include either secret in a Docker image, browser bundle, URL or extension archive. Enter only the Toil access token in the client.
4. Load the unpacked Chrome extension from `dist/extension`; copy its ID from `chrome://extensions`. The cloud server must allow the exact extension origin. Build/deploy from the sanitized project source.

With a billing-enabled project, appropriate account permissions and secrets:

```sh
gcloud config set project PROJECT_ID
gcloud run deploy toil --source . --region asia-northeast1 \
  --service-account toil-runtime@PROJECT_ID.iam.gserviceaccount.com \
  --allow-unauthenticated --port 8080 --cpu 1 --memory 512Mi \
  --min-instances 0 --max-instances 1 --concurrency 8 --timeout 3600 \
  --set-env-vars 'AI_PROVIDER=gemini,STT_PROVIDER=gemini,GEMINI_MODEL=gemini-3.8-flash,GEMINI_CLAIM_MODEL=gemini-3.5-flash-lite,GEMINI_AUDIO_MODEL=gemini-3.5-flash-lite,ALLOWED_ORIGINS=chrome-extension://EXTENSION_ID' \
  --set-secrets GEMINI_API_KEY=toil-gemini:1,TOL_API_TOKEN=toil-access:1
```

Cloud Run's public ingress is needed for normal Chrome HTTPS access, but inference endpoints require the separate Toil bearer token. After deployment use the URL displayed by Cloud Run, then add its exact HTTPS origin to the allowed origins:

```sh
gcloud run services update toil --region asia-northeast1 \
  --update-env-vars '^@^ALLOWED_ORIGINS=https://YOUR-SERVICE.run.app,chrome-extension://EXTENSION_ID'
```

Start with one CPU and 512 MiB; no GPU or loaded model is required. Scale memory/concurrency only after measuring actual traffic. Cloud Run and Gemini grounded search may incur charges. Confirm pricing and account quota before provisioning. See [Cloud Run hosting](https://cloud.google.com/run/docs/deploying), [secret configuration](https://cloud.google.com/run/docs/configuring/services/secrets), and [Gemini audio documentation](https://ai.google.dev/gemini-api/docs/audio).

## Clients and public API

- Studio: open the cloud HTTPS URL, then Settings → enter the separate Toil token → Connect.
- Chrome extension: open settings, enter the deployed HTTPS URL and separate Toil token. Do not enter the Gemini key.
- `GET /readyz`: 200 when credentials are configured (not a provider quota check).
- `GET /api/health`: capabilities, no secrets.
- `POST /api/transcribe`: authenticated, raw mono 16 kHz PCM16 WAV up to 15 seconds, returns actual `{text,durationMs}`; silence returns empty string, malformed input rejected. The audio is forwarded to Gemini from the server.
- `WSS /api/audio`: authenticates via the start message; the server sends committed utterance chunks to Gemini and returns transcript events.
- `POST /api/check/stream`: Gemini extracts and checks real claims; only provider-attested Google Search citations support a verdict.

```sh
curl --fail-with-body -H "Authorization: Bearer $TOIL_ACCESS_TOKEN" \
  -H 'Content-Type: audio/wav' \
  --data-binary @samples/10006407814778220908.wav \
  https://YOUR-SERVICE.run.app/api/transcribe
```

The Docker and Cloud Build upload contexts exclude private .env, local models, caches and Python source. A historical optional local speech implementation remains in the development source but is not used or included in the production container. For development run the Node server with GEMINI_API_KEY, STT_PROVIDER=gemini, and the documented model variables. No local inference process needs to run.

## Current verification

The authenticated Gemini model metadata request succeeded. A real Mongolian FLEURS WAV transcribed via the Gemini 3.5 Flash-Lite Interactions API (HTTP 200). Gemini claim extraction also returned a real Mongolian claim. The evidence search request for the test claim returned HTTP 429 quota exhausted, so no sourced verdict is claimed. Enable usable Gemini grounding quota/billing, then verify from the deployed cloud URL. Hosting is not complete until the cloud account onboarding, billing, deployment and public HTTPS tests are done.

### Optional Speechmatics Realtime integration prerequisites

The current server has no Speechmatics adapter. A hosted integration requires an account with available credits, a server-side API key in the hosting secret store, and outbound WebSocket access to a supported region, for example `wss://eu.rt.speechmatics.com/v2`. The server would authenticate with a bearer header, request Mongolian (`mn`), forward audio after the user starts capture, and map partial, final, error and end-of-stream events into Toil's session protocol. Validate disconnects, audio limits and final transcript delivery before enabling it. The advertised $100 is starter credit; ongoing usage consumes credits. [Languages](https://docs.speechmatics.com/speech-to-text/languages) · [Authentication](https://docs.speechmatics.com/get-started/authentication) · [Pricing](https://www.speechmatics.com/pricing)
