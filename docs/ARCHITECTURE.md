# Architecture — studio 0.2.0

This version builds on the supplied project's capture, contracts, evidence policy, providers, extension, and tests. The primary product is now a light, two-column Mongolian studio: source/player at left, stable transcript segments with attached translation and evidence at right. The extension remains an additional capture surface.

## Live data flow

```text
Explicit user Start
  ├─ Chrome tab: getDisplayMedia + shared tab audio
  ├─ Microphone: getUserMedia
  └─ Local file: HTMLMediaElement + MediaElementAudioSourceNode
          ↓
AudioWorklet → mono 24 kHz PCM16 frames
          ↓
Local voice gate → speech segments + bounded WebSocket transport
          ↓
/api/audio: origin/auth/connection/rate/size/lifetime checks
          ├─ Gemini Live → streaming replacement hypotheses + final input transcript
          ├─ Chimege → 16 kHz WAV utterance queue → ordered final transcript
          └─ Existing OpenAI transcription adapter
          ↓
Stable item ID + stable session timestamp + finalization
          ├─ POST /api/translate → Gemini → Mongolian translation or null
          └─ POST /api/check/stream → claim extraction + provisional event
                                      ↓
                         mandatory provider web search + citations
                                      ↓
                         structured response + evidence/cutoff policy
                                      ↓
                         sourced result attached to the same segment
```

A YouTube URL creates a privacy-enhanced embed. It does not grant access to iframe audio. The user must independently choose a supported audio input. Browser tab capture requires an explicit browser picker and Share tab audio. File playback starts after the speech proxy is ready, preventing the beginning of the upload from being intentionally dropped during connection setup. File processing is real time and uses the same audio path, rather than uploading or storing the entire original file.

## Ownership and boundaries

| Component                 | Responsibility                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/demo/main.ts`       | Studio state, source controls, transcript DOM, asynchronous processing, exports                 |
| `apps/demo/live.ts`       | Input permission, media lifecycle, worklet, VAD, socket, pause/resume, stable timestamps        |
| `apps/api/src/server.ts`  | API routing, origin/auth, request schema, translation route, local pairing, safe static headers |
| `apps/api/src/providers`  | Gemini/OpenAI evidence, speech proxy, Chimege utterance adapter, retry/timeout/cancellation     |
| `packages/contracts`      | Strict claim/result/check/translation/start schemas and transcript events                       |
| `packages/factcheck-core` | Conservative check-worthiness, normalized claims, evidence/cutoff rules                         |
| `packages/mongolian-nlp`  | Preserve raw words while normalizing quantities/entities for checking                           |
| `apps/extension`          | Original MV3/offscreen capture and optional overlay                                             |

The frontend is native TypeScript and DOM with local assets. The studio has no remote font requirement or analytics SDK. The server exposes credential presence separately for evidence, STT, and translation, never provider key values. STT is selected independently via `STT_PROVIDER`; Chimege credentials cannot silently enable Gemini evidence or translation.

## Sessions, ordering, and cancellation

`LiveCapture` keeps the existing constructor callbacks and adds tab/microphone options, file playback, pause/resume, and a media time offset. The first audio position assigned to a speech item remains unchanged through partial and final updates. File timestamps use the actual media clock. For external tabs the timeline is session elapsed time plus offset; it is not frame-accurate synchronization with a remote video. Pausing capture does not necessarily pause a video in another tab.

Pause commits a sufficiently voiced in-progress utterance, suspends local processing, and preserves the speech socket. Resume continues the same connection. Stop closes tracks, context and socket immediately. Uploaded media ending naturally flushes the final segment and waits a bounded time for its final caption. Browser permission results, media events, and socket replies carry a generation guard so an old capture cannot change a later session. Duplicate finalized text is suppressed; corrected final text remains a separate update for the same item.

Translation and evidence work run asynchronously after finalization; neither should block incoming transcript. Client work is bounded and old-session requests must be cancelled/ignored when a session changes. The server keeps separate translation and evidence request limits. Pairing revocation aborts pending HTTP work for that extension origin and closes its active speech sockets.

Audio and UI buffers are bounded. The client caps pending speech segments and WebSocket buffered bytes. Gemini serializes speech turns so late final input transcription cannot move onto a following utterance; model-generated text never becomes a transcript. Chimege sends official HTTP utterance requests sequentially, caps waiting turns and buffered duration, and aborts active requests on close. Gemini Live sessions are capped at ten minutes. Backpressure is a visible recoverable error, rather than unlimited memory growth.

## Provider behavior

Gemini speech receives phase-preserving 24→16 kHz resampled PCM. Chimege receives 16 kHz mono PCM16 WAV bytes at the documented `/v1.2/transcribe` endpoint using its Token header and plain-text response. Chimege has no invented streaming protocol or partial captions. It accepts only the Mongolian option; unsupported language settings fail explicitly.

Translation uses Gemini with a strict `{ translation: string | null }` model response. Mongolian input is a local no-op; foreign text is translated into Mongolian. The original transcript stays visible and does not become evidence merely because it has a translation. `/api/translate` validates input and output, enforces auth/rate limits, accepts cancellation, and reports its own `durationMs`.

Evidence research is a provider search pass plus deterministic policy checks. Gemini requires an actual completed Google Search call, provider citation membership, and associated safe search suggestions. The decoder does not trust URLs from model JSON alone. No search, unattested publication dates under a historical cutoff, unreliable support, or conflicting evidence cannot silently produce a strong verdict. Source paraphrases are not represented as direct quotations. Citation URL membership is not independent entailment verification.

The OpenAI adapter from the supplied project remains selectable. Provider selection never falls back to authored fixtures after a live failure. See [PROVIDERS.md](PROVIDERS.md) for the documented external contracts and configuration.

## Privacy and security

Provider keys remain in server environment variables/private `.env`. The local bootstrap may issue the existing operator token to the local studio; this token is distinct from any provider key. Exact origins, loopback restrictions, browser fetch metadata, request size limits, and optional pairing protect the local server boundary. Production additionally requires a 32-character operator token and HTTPS origins, with HTTPS/WSS provided by deployment infrastructure. Shared operator auth is not a public multi-tenant identity/billing system.

The server persists no content database or audio files. Aggregate counters, short-lived dedupe hashes, connection control state, and local pairing state are distinct from speech content. Uploaded original files remain local; only speech PCM and finalized text necessary for enabled providers leave the browser. External provider retention and user-downloaded exports follow their own policies.

Static CSP permits local scripts, local/blob media, and the single privacy-enhanced YouTube frame origin. Microphone and display capture are permitted for the studio's own origin; browser permission is still required. Source links are validated as public HTTPS, hostile strings are rendered safely, and provider error bodies/close reasons are not forwarded to clients.

## Validation boundary

Offline tests exercise request contracts, citation policy, WAV/resampling, ordered captions, rate limits, cancellation, malformed responses, pause/resume, stable item timestamps, upload finalization, and stale response isolation. They use mocks or local fixtures. Browser tests validate UI interactions and layouts separately.

No credentialed paid-provider speech session was run during this work. Mongolian/English recognition accuracy, WER, account model access, factual entailment accuracy, or real provider p50/p95 latency have not been measured. Session timestamps, measured translation request duration, and measured fact-check duration are different quantities. Production validation requires real recordings and adjudicated evidence cases with configured credentials.
