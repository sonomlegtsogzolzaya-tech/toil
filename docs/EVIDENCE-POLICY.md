# Evidence policy

A claim is a statement, not a score for a person. Speech confidence, emotion, hesitation, volume, or party affiliation never determine verdicts.

The first event is **provisional**, always insufficient evidence while research is pending. Grounded output uses five states: supported (REAL / Батлагдсан), mostly supported, misleading, contradicted (FAKE / Худал), and insufficient evidence. The UI also distinguishes pending checks and nonfactual statements. No fabricated percentage is shown.

Strong support/contradiction requires evidence with the matching stance and an official primary domain, or at least two independent tier 1/2 publisher domains. Conflicting support/contradiction is exposed as mixed. No evidence always yields insufficient. Domain tiers guide eligibility; they do not establish an article's factual accuracy.

Studio, Chrome, and printable reports show the linked domain's classification
and the cited page's stance toward the claim. Tier 1 is labeled as an official
institution domain. Domains without an assigned classification remain unclassified.

For Mongolian public finance, Toil prioritizes [the National Audit Office](https://audit.mn/audit/upcoming),
[the Ministry of Finance](https://www.mof.gov.mn/), and [Glass Accounts](https://shilendans.gov.mn/openData).
The evidence request distinguishes draft budgets, enacted appropriations, reported execution,
and audited execution. For foreign trade, it prioritizes [Customs statistics](https://gaali.mn/statistic)
and the national statistics portal, checking the period, unit, and commodity scope.

Live research must actually complete provider search. Gemini also requires a successful URL Context page retrieval, correlated to the actual tool request and exact safe URL before the final citation. Search snippets and model-only URLs cannot establish a strong verdict. Provider summaries are identified as AI paraphrases, not verbatim quotations. Normalized and original statements remain visible. Users inspect titles, domains, sources, dates, stances, gaps and revision numbers.

Set **Баримтын хугацааны хязгаар** in studio or Chrome extension settings before starting a recording. The studio keeps that date with the session and includes it in saves and exports. Historical cutoff applies to publication dates. For a live check with a cutoff, Toil reads explicit publication and modification metadata from selected official article pages already cited by the evidence provider. It accepts article metadata and page-matched [Schema.org publication dates](https://schema.org/datePublished). Definitive verdicts are withheld when a cited source lacks a verified date or reports publication or modification after the cutoff. A date in an article’s body, URL, or model answer alone does not qualify. This verifies publisher metadata for the page now available, not an archived copy of its contents.

Live checking can extract up to three verbatim assertions from one speech segment.
Quantity normalization uses decimal arithmetic for unambiguous Mongolian scales.
Ranges, ambiguous comma separators, and mixed spoken and digit-based compounds
are preserved. Both the original and the normalized wording go to evidence search.
The decoder rejects clipped words and Mongolian questions signaled by punctuation
or [question particles](https://toli.gov.mn/r). It can retain a separately quoted
assertion when the same wording also appears as a question. An independent
retrieval and entailment evaluation remains a pilot requirement. The 90-case
detection scaffold has no adjudicated factual verdicts.

Unmeasured extraction, evidence coverage, stability, relevance and freshness fields are `null`; no invented percentages or arbitrary midpoint confidence is stored. Speaker attribution zero means no identity attribution. Checkworthiness 1 records a deterministic detector decision, not a probability. Any future confidence metric must be calibrated before being marketed.
