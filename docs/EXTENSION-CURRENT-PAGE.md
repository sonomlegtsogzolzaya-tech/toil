# Toil extension — current-page workflow

Open the YouTube, parliament, or news page itself, play the material, and click
the pinned **Toil** toolbar icon. The popup detects the current tab, page title,
site, and visible media; there is no video URL field. Choose **Энэ tab-ийг сонсох**
for real audio, or explicitly choose the labelled example mode to inspect the UI
without audio or provider calls.

Choose **Сонсголыг дуусгах** in the page panel or toolbar popup to end audio capture and check
the last words already captured. The panel shows **Дуусгаж байна** until those
results are ready. Finish the current live recording before starting another.
Closing the panel or navigating away cancels pending work.

For live use, start the local studio with `START-TOIL.cmd`, configure provider
keys on the server, and use the studio's six-digit code in the extension settings
to pair the local server. Provider API keys never go into the extension. The
extension checks server readiness before creating its audio-capture document;
missing credentials or pairing produce an actionable error. Chimege sessions
automatically use Mongolian speech. The saved speech preference remains
available for other providers.

For Mongolian transcription, set `CHIMEGE_API_KEY` in the server's private
`.env`. If `STT_PROVIDER` is already set to another provider, change it to
`chimege`, then restart Toil. Live evidence search uses the server's separate
Gemini or OpenAI configuration.

With the optional local speaker model installed, Chimege sessions show groups
such as **Яригч 1** and **Яригч 2** in **Яриа** and on the associated evidence
cards. Use **Яригч сонгох** during capture to label new utterances manually. Changing the selection closes the current speech segment so subsequent audio starts a segment with the new choice. Select **Автоматаар ялгах** to return to automatic labeling. Click the speaker on a verdict card or transcript line to see the
utterance and enter a name. You can also click a name already used in the
session. The name appears on existing and future turns in that voice group.
Clearing the name restores its numbered label. For an ungrouped turn,
**Яригчийг тэмдэглэх** labels that turn and its verdicts.

A single finalized utterance can produce up to three factual claims. Each has its
own evidence and verdict. For live checks, the configured evidence provider
receives the current transcript, up to four earlier turns, and the tab title
captured as the utterance starts. The title helps establish the topic. Only
spoken words can become claims, and verdicts need independent evidence. A repeat
with wording such as “манай улс” can be checked again when its context changes.
If a Chimege statement crosses a timed audio split, the extension can check
the verbatim quote across both chunks. The verdict seeks to the start of the
earlier chunk. A pause, changed page title, seek between chunk starts, or two
different known speaker groups prevents combining the chunks.
If a check fails, select **Дахин оролдох** beside the line in the transcript. Toil retries with the original context while listening continues.
As new checks appear, the feed keeps your place and leaves evidence you have
opened available to read. **Анхаарах** shows completed verdicts that need
attention.

## Optional automatic panel

Automatic appearance is **off by default**. The popup's per-site switch requests
access only to that selected site. Settings also offer YouTube, `parliament.mn`,
and selected Mongolian news-site groups. Other sites can be added from their own
current-tab popup. The choice persists locally; the extension stores selected
site patterns, rather than a browsing-history list or complete visited URLs.

After consent, Chrome dynamically registers a top-frame content script on those
granted sites. A visible HTML video/audio element or recognized video embed opens
the panel. Detection handles late-added players and same-page navigation. A paused
player may also be detected: automatic appearance does not mean audio is playing.
Disabling the setting unregisters automatic scripts; effective host permissions
are checked by the background worker, including after Chrome revokes a grant.

**Automatic panel appearance never starts audio capture.** The idle panel says no
audio is being sent and directs the user to the toolbar action. Chrome requires
the user to invoke the extension before `tabCapture`; an observer, navigation
event, content script, or saved preference cannot substitute for that action.
Chrome 116+ supports obtaining the stream ID in the extension service worker and
consuming it in an offscreen document. Audio playback is restored through the
existing local AudioContext passthrough. See the official
[tabCapture API](https://developer.chrome.com/docs/extensions/reference/api/tabCapture),
[recording guide](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture),
[dynamic content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts),
and [optional permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions).

## Video timestamps

When a page exposes a playable audio or video element, Toil remembers its
position at the start of each captured utterance. Click the timestamp on a
transcript line or verdict to seek back there. The overlay shows verdicts
with the latest playback position first. The timestamp is preserved if the
video is moved while a check is pending. For a page without an accessible
player clock, Toil shows elapsed capture time instead.

## Print a report

Choose **Экспорт → PDF болгон хэвлэх** in the overlay, or open a saved session
and click **PDF болгон хэвлэх**. Toil opens a report tab with verdicts in
playback order and links to supporting sources. Select **Save as PDF** in
Chrome's print dialog. In the live Gemini export menu, select one
Google-grounded verdict to print with its associated search suggestions.

## Saved sessions

In the overlay, use **Экспорт → Энэ төхөөрөмжид хадгалах**. Open **Хадгалсан
сонсгол** from the toolbar popup to review or delete a saved session after the
video tab closes. Toil keeps up to ten saved sessions in this Chrome profile.
Each save includes the recent finalized transcript, speaker labels, and
eligible verdicts. Google-grounded verdicts are available for individual export
during the live session. The overlay's clear action clears the current session.
Delete saved sessions individually from the library.

## Isolation and lifecycle

- Capture ownership and every transcript/evidence delivery are bound to Chrome's
  **document ID** and the selected media page. Switching to another video in the
  same tab stops capture, cancels pending checks, and clears the visible feed.
  Changes to YouTube timestamps and ordinary anchors within the same document
  keep the current session active. Sessions you have saved remain available.
- Content scripts receive sanitized display settings and effective site grants
  from the worker. They never read `chrome.storage.session` or receive the access
  token. The session storage access level is not widened.
- Closing a panel suppresses immediate reopening on that URL. A new SPA video
  can open a fresh automatic panel. Persisted page restoration resumes detection,
  while audio still needs the explicit toolbar start.
- Chrome internal pages and the Chrome Web Store are unsupported. Cross-origin
  embeds are detected through their outer frame metadata, without reading their
  private DOM. Unrecognized embeds and restricted/DRM audio can require the
  manual toolbar action or may be unavailable under Chrome's rules.

## Validation

Run `npm run check` to validate the source, build and automated tests. Then run
`npm run test:e2e:chimege` to exercise the actual Toil server and Chrome
extension together in an isolated profile. The test pairs with a real studio
code, captures audio from the tab, verifies the WAV sent to Chimege, extracts
two Mongolian claims while uninterrupted audio is still playing, and verifies both a readable cited source and an
insufficient-evidence result. It then ends capture during playback and verifies
that the last utterance and its verdict appear. It simulates only the external providers'
responses. The output is `test-results/chimege-browser-pipeline.json`.

`TOL_CAPTURE_FIXTURE=1 node tests/e2e/extension.mjs` uses a local audio sink to
test the overlay, optional site grants, media timing, capture cleanup, saved
sessions and reports. The studio browser tests run with `npm run test:e2e`.

The browser tests exercise software behavior with synthetic audio. Use
[Live verification](PROVIDERS.md#live-verification) with configured credentials
to check real transcription and evidence service behavior.
