# Chrome capture and extension lifecycle

The unpacked extension requires desktop Chrome 116 or newer. It uses a user-opened popup, `activeTab`, `scripting`, `tabCapture`, `offscreen`, and `storage`. The popup detects the current tab without a pasted URL. Automatic panel appearance is off by default and requires an explicit per-site host grant; it never starts audio. Internal browser pages, Chrome Web Store, and other protected pages cannot be captured/injected. See [current-page setup and opt-in behavior](EXTENSION-CURRENT-PAGE.md).

## Start and audio transport

1. Open a normal HTTP(S) page with video or audio. Open the extension toolbar popup and choose **Энэ tab-ийг сонсох**. The title and site are detected from the current page.
2. Grant access to the configured backend host when prompted. Settings accept HTTPS origins, with HTTP exceptions for `localhost` and `127.0.0.1` during local development. A Chrome host permission covers that host's ports; the transport still uses the exact configured port.
3. After checking backend readiness, the service worker creates an offscreen document and obtains a `tabCapture.getMediaStreamId()` for that same selected tab. Chrome 116+ permits the offscreen document to consume that worker-created ID. Missing pairing or provider credentials produce an error before the capture document is created.
4. `getUserMedia` obtains only tab audio. The media source connects directly to the output to preserve audible playback, because tab capture otherwise silences the tab.
5. An AudioWorklet mixes channels to mono, resamples to 24 kHz, and emits 20 ms PCM16 little-endian frames. Its own audio output is silent, avoiding double playback.
6. A local amplitude gate retains 200 ms of onset, ends a segment after 700 ms of silence, and caps continuous segments at 15 seconds. Segments with less than 160 ms of detected speech are cleared. The gate is a lightweight noise filter; it is not a trained speech detector and may need threshold tuning in noisy material.
7. The offscreen document connects to `/api/audio`, authenticates with `{type:"start",language,token?}`, sends binary PCM frames, and commits segments. No provider API key is exposed to the extension. The optional backend access token lives only in `chrome.storage.session`.
8. Delta/final transcription events appear in the panel. Final utterances enter a bounded two-request check queue and POST to `/api/check/stream`. NDJSON provisional and grounded results update the same claim. Video timestamps are read from the page's current playing media at final transcription; these mark recognition completion and are not word-aligned timestamps. Cross-origin embedded media can fall back to elapsed capture time.

## Runtime message contract

Extension pages/content send `{target:"background",type:...}` with `start` (`mode:"demo"|"live"`), `stop`, `get-state`, `check-text` (`text`, `videoTimestampMs`), `delete-data`, or `open-options`. Only the extension popup may request `start`; content scripts cannot initiate capture. `get-page-context` serves the popup, `get-panel-configuration` gives content sanitized settings and currently granted site patterns, and `set-auto-sites` registers or unregisters opted-in detection scripts.

`get-state` returns `{ok:true,state,events,settings,ownsSession}`. A content sender receives history only when both its tab ID and Chrome document ID match the capture owner. Every `show` and capture `event` delivery targets that document ID through `tabs.sendMessage` options. Event types are `transcript`, `claim`, `status`, `level`, and `clear`; see `src/shared/protocol.ts`. Offscreen events additionally require the exact offscreen sender URL, current session ID, and unchanged operation generation. Content never reads `chrome.storage.session` and never receives the bearer token or provider keys; its session storage access level remains restricted.

## Stop, errors, and deletion

Stop cancels queued/in-flight checks, timers, all audio tracks, the worklet, audio context, socket, and offscreen document. Visible results may remain in memory for review/export until deletion; no transcript or raw audio is persisted in extension storage. Closing/deleting the panel can send `delete-data`, which also clears extension session/local storage, token, settings, and visible history. Opening a new session clears the previous history. The service worker may discard history when Chrome suspends it.

Tab removal or top-level navigation stops the session and clears its history so a new document cannot replay the old transcript. Closing a panel suppresses reopening on the same URL; an opted-in new SPA video can show a fresh panel. Persisted page restoration resumes detection, never audio. On a worker restart any orphaned offscreen capture is explicitly stopped; the user restarts capture rather than silently continuing a lost session. The offscreen document sends a lightweight heartbeat while active. A five-second transport-backlog cap stops slow connections, and a 20-second setup timeout reports missing/unavailable upstream speech service. Microphone capture, background tabs chosen without user action, automatic capture after restart, and local disk audio recordings are not used by the extension.

The **Эхлээд танилцах** demo requires neither audio capture nor API credentials. Its authored claims and results are prominently labeled as examples. Live mode requires a configured working API and upstream transcription key; a UI simulation does not verify live audio or Mongolian recognition quality. Test real speech on Windows Chrome with varied speakers before deployment.

## Verification

Release 0.4 passed **107 unit/integration tests**, lint, TypeScript, and builds. The focused extension regressions cover endpoint validation, site matching, sanitized configuration, revoked host grants, no automatic capture, document-bound history and delivery, navigation cleanup, gate onset/silence/segment caps/reset, worklet resampling at 24/44.1/48 kHz, and deletion.

The actual Chrome run of `TOL_CAPTURE_FIXTURE=1 node tests/e2e/extension.mjs` exited successfully. It checked current-page detection, real dynamic registration, late-added media, SPA close/reopen, disable/removal, readable overlay typography, drag/resize/fullscreen/minimize, and erase. It then captured synthetic tab audio through the real offscreen AudioWorklet and delivered **61,440 PCM bytes and one committed segment** to a local WebSocket sink; Stop released the offscreen document. The persisted-page check dispatches persisted `pagehide`/`pageshow` fixtures; it does not assert real browser BFCache eligibility. See `test-results/capture-e2e.json` and extension screenshots.

The studio browser suite also passed 21 checks. No paid provider was called. These results verify browser capture and transport behavior, not actual speech recognition, Mongolian accuracy, live evidence accuracy, or provider latency.

Official references: [Chrome tab capture with offscreen documents](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture), [tabCapture API](https://developer.chrome.com/docs/extensions/reference/api/tabCapture), [runtime permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions), [match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns).
