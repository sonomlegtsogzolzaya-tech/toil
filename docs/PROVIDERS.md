# Live providers

The studio uses the supplied project's audio capture, VAD, transcript contracts, evidence policy, and API proxy. Provider credentials belong in the server's private `.env`; the browser receives only configuration status and the local access token.

## Configuration

Copy `.env.example` to `.env` and supply the credentials for the services you select. The existing local setup launcher can configure Gemini. Restart the server after changing environment values.

| Variable                  | Purpose                                            | Default                                   |
| ------------------------- | -------------------------------------------------- | ----------------------------------------- |
| `AI_PROVIDER`             | Evidence research provider                         | `gemini` unless only OpenAI is configured |
| `STT_PROVIDER`            | Speech recognition, independent of evidence        | Chimege when its token is set, otherwise `AI_PROVIDER` |
| `GEMINI_API_KEY`          | Gemini evidence, speech, and Mongolian translation | Empty                                     |
| `GEMINI_MODEL`            | Gemini evidence and translation model              | `gemini-3.8-flash`                        |
| `GEMINI_TRANSCRIBE_MODEL` | Gemini live speech model                           | `gemini-3.5-transcribe-live`              |
| `CHIMEGE_API_KEY`         | Chimege token when `STT_PROVIDER=chimege`          | Empty                                     |
| `OPENAI_API_KEY`          | OpenAI evidence or speech when selected            | Empty                                     |
| `REQUEST_TIMEOUT_MS`      | Total HTTP budget, including a retry               | `25000`                                   |

On HTTP 429 or a server error, Toil can retry once. If the provider sends
`Retry-After`, the retry waits that long when it fits the request budget.
Otherwise Toil returns the provider error so the user can retry later.

Use Gemini for Mongolian, English, or automatic multilingual recognition. Use Chimege with the Mongolian language option. Chimege explicitly rejects English or automatic mode; it does not silently send unsupported language audio. A Chimege-only token does not enable Gemini research or translation.

Example server configuration for Chimege speech and Gemini research:

```dotenv
AI_PROVIDER=gemini
STT_PROVIDER=chimege
CHIMEGE_API_KEY=your_chimege_token
GEMINI_API_KEY=your_gemini_key
```

## Live verification

Open `SETUP-CHIMEGE.command` on macOS or `SETUP-CHIMEGE.cmd` on Windows to enter
the token privately. From a terminal, the same setup is
`node scripts/setup.mjs --chimege`. It selects Chimege for speech and preserves
the evidence provider settings. Start or restart Toil with a Gemini or OpenAI
evidence key. The Chimege token and evidence key are separate credentials.
Use `SETUP-GEMINI.command` on macOS or `SETUP-GEMINI.cmd` on Windows to enter
a Gemini key privately.

With Toil running, use a 1–15 second PCM16 WAV recording you are allowed to send
to the providers. For example, record someone saying “Монгол Улс 1961 онд
НҮБ-д элссэн.” and run:

```sh
node scripts/verify-live.mjs recording.wav --expect-text "Монгол Улс" --expect-verdict SUPPORTED
```

To verify Chimege before setting up evidence search, use:

```sh
node scripts/verify-live.mjs recording.wav --expect-text "Монгол Улс" --transcription-only
```

Full verification sends one clip through the same local WebSocket as the Chrome extension
and then calls live claim extraction and evidence search. It passes when the
transcript contains the expected phrase and a grounded result has a source and
the requested verdict. Use `--help` for usage. This command makes real provider
requests, so provider charges may apply. It prints status and verdict labels.
Provider keys and the transcribed text stay out of the terminal output.

## Gemini speech

The adapter uses the documented Live API WebSocket setup with `TEXT`, `inputAudioTranscription`, verbatim output, explicit activity start/end, and 16 kHz PCM16 input. Client capture remains 24 kHz; the server resamples it while preserving phase across packets. Supported hints include `mn-MN` and `en-US`; an empty list enables language detection. Session lifetime is capped at ten minutes. Restart listening when it expires.

Interim hypotheses replace the current preview. Only authoritative input transcription becomes a final caption. Model-generated replies never become user speech. A serialized turn queue prevents late final text being attached to the following sentence. Live speaker identity is unknown; the UI must not invent names or confidence.

Official contract: [Google Live transcription](https://ai.google.dev/gemini-api/docs/live-api/live-transcribe). Current model IDs: [Google model catalog](https://ai.google.dev/gemini-api/docs/models).

## Chimege speech

Chimege's documented endpoint is HTTP `POST https://api.chimege.com/v1.2/transcribe`. This implementation sends a 16 kHz mono PCM16 WAV file as `application/octet-stream` with the `Token` and `Punctuate: true` headers and reads a UTF-8 plain-text transcript. Chimege is utterance processing, so it emits final captions after each request rather than simulated interim captions.

`MAX_AUDIO_MINUTES` defaults to 30. For a long Chimege session it can be set up
to 180 in the server’s private `.env`. The studio and Chrome extension end
capture at that limit and finish the last buffered utterance and pending
checks. The studio’s **Сонсголыг дуусгах** button also stops capture and lets
buffered speech and pending checks finish. The completed results stay
available for review or export. To exercise the limit in Chrome against
simulated providers, run `TOL_TEST_AUDIO_LIMIT=1 npm run test:e2e:chimege`.
The normal test runs the manual finish path.

The studio and Chrome extension commit utterances at a pause or after six seconds of continuous speech. This lets the first check start while the speaker is still talking. A continuous recording may produce more transcription requests than a longer chunk limit. The server preserves each client commit as one transcript item; it rejects an uncommitted utterance longer than fifteen seconds rather than creating extra item IDs. Audio frames are contiguous across hard boundaries, with no waveform samples intentionally dropped. For short continuous boundaries, the studio and extension can check one verbatim quote across adjacent chunks and use the earlier chunk’s timestamp. A pause or a seek controlled by the studio file player breaks the link. Boundary-word accuracy is unverified; no heuristic text deletion or overlap deduplication is applied without word alignments. Requests run in order, with at most eight waiting turns and twenty seconds of buffered audio including the active request. A full queue stops with a visible error. Resetting the session or closing the page aborts the active request and drops the queue. Empty or sub-100 ms speech is discarded.

Official contract and token provisioning: [Chimege API manual](https://docs.api.chimege.com/v1.2/en/).

### Local speaker grouping

Run `node scripts/setup-speakers.mjs` once and restart Toil. The setup installs
Sherpa-ONNX 2.0.1 and verifies the checksum of the WeSpeaker VoxCeleb ResNet-34
model. It needs an internet connection and a Node.js installation with npm. Set
`SPEAKER_GROUPING=off` to disable it.

The worker compares acoustic features of Chimege utterances on the Toil server.
Groups reset with every audio session. Short, quiet or ambiguous turns may be
left ungrouped, and overlapping speakers can still be misclassified. This model
estimates which turns belong together. Names come from the user. Chimege
continues transcribing if the speaker worker is unavailable.

Sherpa-ONNX is Apache-2.0. The WeSpeaker VoxCeleb ResNet-34 weights are released
under CC BY 4.0 by the WeSpeaker authors. [Sherpa-ONNX runtime](https://github.com/k2-fsa/sherpa-onnx) · [WeSpeaker model attribution](https://github.com/wenet-e2e/wespeaker/blob/master/docs/pretrained.md) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Mongolian translation

`translateText` sends foreign transcript text to the Gemini Interactions endpoint with a strict translation response schema and `store: false`. Selecting Mongolian returns `null` without a provider request. Automatic mode also permits `null` when the input is already Mongolian. The caller should keep the original transcript visible and attach the translation separately. Translation never changes the source transcript or serves as evidence.

Official API: [Gemini Interactions overview](https://ai.google.dev/gemini-api/docs/interactions-overview).

## Evidence research

Official Mongolian parliamentary discovery and speech provenance are integrated through the source catalogue and conservative context policy. See [Parliamentary sources and limits](PARLIAMENT-SOURCES.md). A speech can establish what was said in a narrowly scoped attribution claim; its factual content still needs independent corroboration.

Gemini research combines `google_search` discovery and `url_context` page reading in one bounded Interactions request. An accepted source must have a successful URL Context retrieval for its exact safe URL, correlated to an earlier tool call, before the final answer. It must also have a final citation annotation. Search snippets and a model's unsupported claim that it read a page do not qualify. A missing, failed, unsafe, paywalled, late, or mismatched retrieval produces insufficient evidence; unread contradicting sources cannot be silently dropped to retain a strong verdict. Associated Google Search suggestions are preserved.

URL Context may use an indexed copy or a live fetch. Its response does not attest when a page was published. For historical cutoffs, the local server reads explicit date metadata from a limited set of already-cited official article URLs over HTTPS. It refuses redirects and withholds a definitive verdict when the date remains unverified. Opaque Google redirect links remain unranked and cannot become an official source merely because the model supplies a trusted publisher name. The research prompt requests direct publisher pages. Retrieval success establishes access, not correctness; source ranking and evidence policy still apply, and AI summaries are not direct quotations or measured accuracy scores.

Official grounding contract: [Google Search grounding](https://ai.google.dev/gemini-api/docs/google-search).
Page reading contract: [URL Context guide](https://ai.google.dev/gemini-api/docs/url-context) and [URL Context call/result reference](https://ai.google.dev/api/interactions-api).

## Reliability and verification

HTTP requests have a fixed timeout, a response size ceiling, one bounded retry for rate limits/server errors, cancellation, and refused redirects. Provider errors are replaced by short safe messages; upstream bodies and close reasons are not sent to clients. Neither raw audio nor private provider keys are persisted by these adapters.

Offline tests verify request structure, resampling and WAV headers, ordered captions, bounded queues, cancellation, Mongolian no-op translation, malformed responses, WebSocket routing, and source retrieval attestations. They cover snippet-only results, paywalls, unsafe URLs, unmatched tool IDs, late retrieval, and unread contradictions. These are local fixtures and mocked responses. No credentialed provider request or measured recognition accuracy is claimed. Validate with representative Mongolian and English recordings and your account permissions/quota before production. Recognition at chunk boundaries is still a model-quality limitation; the app preserves contiguous PCM frames and avoids heuristic text deduplication that could erase a real repeated phrase.

Run verification from the project folder:

```powershell
node scripts/test.mjs
node node_modules/typescript/bin/tsc --noEmit
```
