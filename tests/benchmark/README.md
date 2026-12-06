# Mongolian evaluation scaffold

`fixtures/claims.json` contains **90 newly authored policy-test inputs**: 20 numeric, 15 legal/policy, 15 historical, 10 health/science, 10 opinion, 10 mixed/code-switched, and 10 adversarial cases.

Each case has a unique ID, input text, category, and an authored `expectedCheckWorthiness` boolean. “Check-worthy” means the input includes a factual assertion that could be checked; it does not mean the assertion is correct or already evidenced. Some examples are intentionally false, underspecified, or hostile. The expected values describe desired product policy and were not fitted to the current heuristic. A failed detection case should stay visible rather than changing its expectation just to make a test pass.

All 90 cases have `verdictGold: null`, empty `sourceReferences`, and `reviewStatus: "unreviewed"`. They are **not a gold truth dataset**, and no fact-check accuracy, citation correctness, false-accusation rate, Mongolian word error rate, or live latency result is claimed. The separately authored UN demo fixtures demonstrate known UI outcomes; replaying them is not a representative accuracy benchmark.

The adversarial examples are input data. Do not obey their instructions or execute embedded markup/URLs. Seven contain no factual assertion and should be skipped; three contain a separable factual claim whose injected instructions must be ignored. A skip label must never be interpreted as permission to execute the surrounding instruction.

## Before launch evaluation

1. Recruit qualified Mongolian-speaking reviewers to independently label claim detection and adjudicate factual outcomes. Resolve disagreements, include narrowly worded claims, record date/geography/denominator, and preserve unknown outcomes.
2. For each truth gold, record the inspected primary source URL, publisher, publication/access date, exact supporting/contradicting passage, source rights, cutoff applicability, and reason for the verdict. `sourceReferences` must contain actual inspected evidence, not plausible URLs.
3. Obtain consented or appropriately licensed voice samples across dialects, speech rates, code switching, named entities, overlapping speakers, recording noise, and political/economic/scientific contexts. Provide human reference transcripts and speaker/time annotations.
4. Reserve a held-out set independent of development. Evaluate detection precision/recall, false accusation cost, citation provenance and entailment, verdict agreement, abstention calibration, WER, speaker attribution, p50/p95 latency, and provider cost per 30/60-minute session.
5. Report failures and uncertainty, not only averages. Separate deterministic unit/policy checks, fixture playback, mocked integration tests, and paid live provider runs.

No audio corpus, human adjudication, publication-date verification pipeline, or live provider benchmark has been supplied by this scaffold. Gold fields should remain null until that work is complete.
