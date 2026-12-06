# Third-party reference inventory

Date: 2026-10-01. This inventory identifies the supplied reference and its integrations. It is separate from the dependency/SBOM inventory of the newly authored ТОЛЬ AI code.

## InTruth reference

- Author: **Risha Panigrahi**.
- Original project: [InTruth / intruth-factcheck](https://github.com/rpanigrahi222/intruth-factcheck).
- Published reference license: [LICENSE](https://github.com/rpanigrahi222/intruth-factcheck/blob/master/LICENSE).
- Local archive: `intruth-factcheck-master.zip`.
- Archive SHA-256: `931dcbc4db0a88a2cd8be8d251c1f296a0b14531cca6b9c8467b1692c7bf5462`.
- Local extension manifest version: `1.3.0`.
- Local Git revision: not included in the ZIP; no commit provenance is asserted.
- Purpose in this work: behavioral and runtime/security audit.
- Distribution status: source, prompts, CSS, HTML, icons, and backend integrations are not included in the ТОЛЬ AI implementation or release bundle.
- Permission status: no written commercial permission supplied; custom personal/educational/research license with commercial restriction, notice preservation, and public attribution requirements. See [LEGAL-NOTICE.md](LEGAL-NOTICE.md).

The attribution above is provided to identify the audited work. It does not imply that the author sponsors or endorses ТОЛЬ AI.

## Components observed in the supplied archive

| Component | Archive evidence | Observed role | Disposition in new product |
|---|---|---|---|
| Anthropic HTTP API | `realtime-factcheck/src/background/service-worker-ex.js:225` | Text evaluation, with a user key sent from the browser. | No implementation copied. New provider choices require separate server-side configuration and provider terms. |
| Deepgram WebSocket API | `realtime-factcheck/src/offscreen/offscreen-ex.js:61–:76` | Streaming transcription using an externally issued token. | No implementation/token path copied. |
| Author's Vercel backend | Worker line 4; offscreen line 13 | Search proxy, transcription tokens, and bias lookup. | Never used by the new runtime. Backend source and service terms are not present in the archive. |
| Serper search integration | Worker lines 130–181 | Search through the author's backend. | No requests made during audit; no credentials or service access inherited. |
| MBFC-associated CSV | `README.md:3` links a third-party data repository. | The README attributes source-bias tags to this dataset. | Dataset not bundled, downloaded, or used by ТОЛЬ AI. Its redistribution rights were not established by the supplied archive. |
| Google Fonts / Inter | Both popup and overlay CSS line 1 | Remote font import. | Not copied/downloaded/bundled. Use independently chosen system/bundled fonts with their own documented license. |
| Three PNG icons | `realtime-factcheck/assets/icon16.png`, `icon48.png`, `icon128.png` | Reference extension icons. | Inventoried only; excluded from the new product. No separate permissive asset license was supplied. |
| Chrome extension/browser APIs | Manifest and runtime files | Tab capture, storage, offscreen processing, messaging. | Platform interoperability is reimplemented from public API requirements, with newly authored code. |

## Archive file inventory

The following list is complete for the supplied ZIP; file hashes are in the internal audit JSON.

```text
LICENSE
README.md
realtime-factcheck/.gitignore
realtime-factcheck/manifest.json
realtime-factcheck/assets/icon16.png
realtime-factcheck/assets/icon48.png
realtime-factcheck/assets/icon128.png
realtime-factcheck/src/background/service-worker-ex.js
realtime-factcheck/src/content/lexical-features.js
realtime-factcheck/src/content/overlay.css
realtime-factcheck/src/content/overlay.js
realtime-factcheck/src/content/session-export.js
realtime-factcheck/src/offscreen/offscreen-ex.js
realtime-factcheck/src/offscreen/offscreen.html
realtime-factcheck/src/popup/popup.css
realtime-factcheck/src/popup/popup.html
realtime-factcheck/src/popup/popup.js
```

No lockfile or npm dependency declaration exists in this reference. That absence does not prove every service, font, dataset, or asset is freely reusable. The new application's actual resolved packages and licenses must be inventoried from its own install/build, independently of this reference list.
