# Mongolian parliamentary sources

Research date: 2026-11-11. This integration identifies real official discovery links and enforces how retrieved parliamentary material may be used. It does not claim to have imported a complete corpus or verified a public API contract.

## Which site?

The requested spellings `paralamint.mn` and `parlamint.mn` could not be opened with the research tool, and exact-domain searches did not identify a relevant service. That does not establish that either domain is unregistered. They are not used by the adapter.

The official source identified is [Монгол Улсын Их Хурал — parliament.mn](https://parliament.mn/). Search results expose parliamentary records, while direct opens of the current JavaScript website did not consistently expose readable content in this environment. A direct server-side attempt also failed DNS resolution here. The app therefore does not claim that a working public transcript API was tested.

Verified discovery examples:

| Link                                                                                               | What was identified                                                                                     |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Session 321](https://parliament.mn/meeting-info/321)                                              | An indexed session record dated 2026-06-04 with 238 speech entries, including named speakers.           |
| [Detailed transcript archive](https://old.parliament.mn/nc/219/)                                   | The official archive category for detailed meeting transcripts, with year categories and dated records. |
| [2026-03-16 transcript page](https://www.parliament.mn/nn/76838/)                                  | An indexed official detailed-transcript page with an attachment.                                        |
| [2026-04-17 transcript PDF](https://www.parliament.mn/files/d70e2de895864ba49926fc586eb49c93/?d=1) | A published plenary-session transcript document.                                                        |

These links are discovery records, not evidence that every attachment is currently accessible or that a particular claim appears in them. A specific claim still requires the actual page to be read and cited.

## ParlaMint is a different resource

[CLARIN's ParlaMint project](https://www.clarin.eu/parlamint) describes comparable parliamentary corpora across 29 European countries and autonomous regions and links to its corpus releases. A Mongolian `ParlaMint-MN` corpus was not established in this research. Toil does not relabel official Mongolian transcripts as a ParlaMint dataset or invent an ingestion/download endpoint.

## Implemented behavior

`apps/api/src/providers/parliament.ts` exports a source catalogue, relevant search hints, and an evidence policy. Both Gemini and OpenAI research requests include the parliamentary source policy. Claims that mention parliamentary activity or have a legal/policy/record scope receive bounded official-site search hints. Hints themselves are query data, never retrieved evidence.

Gemini continues to require its existing correlated successful URL Context retrieval and final citation. No new arbitrary URL fetcher, scraper, public API endpoint, API credential, source download, or persistent corpus is introduced. The existing model-provider credentials remain necessary for live AI research. Catalogue links require no parliament account.

A retrieved parliamentary page normally remains `stance: context`, with its provenance visible. A politician repeating a factual assertion does not independently corroborate that assertion. Draft legislation is not treated as enacted law. A speech contradicting an independent statistic cannot by itself manufacture a mixed verdict. Strong factual verdicts still require the applicable independent primary evidence and the existing date/source policy.

There is a narrow exception for explicit positive attribution: a named speaker plus a quotation ending in “гэж хэлсэн/мэдэгдсэн/ярьсан/онцолсон”, or an equivalent English named-person quotation. A retrieved official `/meeting-info/<id>` session record may support only the claim that those words were said. Its provenance explicitly says that this does not establish the truth of the quoted statement. A further factual assertion appended to the quotation removes the exception. The adapter never treats a missing quotation as proof that a person never said it, and never infers an unknown live speaker's identity.

Parliamentary news, archive index pages, unclassified files and draft pages remain context even for quotation attribution. The model must still verify the actual speaker and quotation against the read session. This is provider-assisted evidence analysis, not an independently audited speaker/quote matching engine.

## Verification

Local synthetic fixtures cover exact-domain checks, spoofed domains, official search hints, speech-only abstention, independent corroboration, political contradiction, the narrow attribution exception, unread-page rejection, and both provider decoders. Fixture statements and mocked records are not claims about a real politician or the contents of Session 321. No credentialed live model call or working Parliament API request is claimed.
