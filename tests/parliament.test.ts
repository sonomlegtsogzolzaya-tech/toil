import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaim } from '../packages/factcheck-core/src/index.js';
import { FactCheckResultSchema, type Claim } from '../packages/contracts/src/index.js';
import { decodeGeminiResponse, GeminiEvidenceProvider } from '../apps/api/src/providers/gemini.js';
import { decodeResponse } from '../apps/api/src/providers/openai.js';
import { loadConfig } from '../apps/api/src/config.js';
import {
  buildParliamentResearch,
  isExplicitSpeechAttribution,
  isParliamentSource,
  parliamentSourceCatalogue,
} from '../apps/api/src/providers/parliament.js';

const parliament = 'https://parliament.mn/meeting-info/321';
const statistics = 'https://www.nso.mn/statistics/inflation';
const widget =
  '<a href="https://www.google.com/search?q=parliament+transcript">Хуралдааны эх сурвалж</a>';
const claim = createClaim({
  text: 'Инфляц 2026 онд 4 хувь болсон.',
  sessionId: 'parliament-policy-test',
  mode: 'live',
  videoTimestampMs: 0,
})!;
type Item = { url: string; stance: 'supports' | 'contradicts' | 'context'; summaryMn: string };
const speech: Item = {
  url: parliament,
  stance: 'supports',
  summaryMn: 'Зөвхөн туршилтын зохиомол загварын хураангуй.',
};
function answer(evidence: Item[], verdict = 'SUPPORTED') {
  return {
    verdict,
    reasonMn: 'Туршилтын тайлбар.',
    explanationMn: 'Туршилтын тайлбар.',
    missingEvidence: [],
    evidence,
  };
}
function gemini(evidence: Item[], verdict = 'SUPPORTED', readable = true) {
  return {
    status: 'completed',
    steps: [
      {
        type: 'google_search_call',
        id: 'search',
        arguments: { queries: ['site:parliament.mn тэмдэглэл'] },
      },
      { type: 'google_search_result', call_id: 'search', result: [{ search_suggestions: widget }] },
      {
        type: 'url_context_call',
        id: 'read',
        arguments: { urls: evidence.map((item) => item.url) },
      },
      {
        type: 'url_context_result',
        call_id: 'read',
        result: evidence.map((item) => ({ url: item.url, status: readable ? 'success' : 'error' })),
      },
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text: JSON.stringify(answer(evidence, verdict)),
            annotations: evidence.map((item) => ({
              type: 'url_citation',
              url: item.url,
              title: 'Туршилтын эх сурвалж',
            })),
          },
        ],
      },
    ],
  };
}

test('Parliament catalogue uses verified official links, without claiming an API or a Mongolian ParlaMint corpus', () => {
  assert.equal(parliamentSourceCatalogue.origin, 'https://parliament.mn');
  assert.equal(parliamentSourceCatalogue.publicApiContractVerified, false);
  assert.equal(parliamentSourceCatalogue.archiveUrl, 'https://parliament.mn/news/list?category=371');
  for (const url of [
    'https://parliament.mn/meeting-info/321',
    'https://www.parliament.mn/nn/76838/',
    'https://old.parliament.mn/nc/219/',
  ])
    assert.equal(isParliamentSource(url), true);
  for (const url of [
    'https://paralamint.mn/',
    'https://parlamint.mn/',
    'https://parliament.mn.attacker.example/',
    'https://attacker.example/?site=parliament.mn',
    'https://user:secret@parliament.mn/',
    'http://parliament.mn/',
    'javascript:alert(1)',
  ])
    assert.equal(isParliamentSource(url), false);
});

test('Relevant parliamentary search hints stay query data and do not become evidence', () => {
  const political = { ...claim, normalizedClaim: 'УИХ-ын гишүүн 2026 онд 4 хувь гэж хэлсэн.' };
  const hints = buildParliamentResearch(political)!;
  assert.equal(hints.evidenceRole, 'context-only');
  assert.match(hints.queries[0], /^site:parliament\.mn /);
  assert.equal(buildParliamentResearch(claim), undefined);
});

test('A fully read parliamentary speech is context, never independent proof of its factual content', () => {
  const result = FactCheckResultSchema.parse(
    decodeGeminiResponse(gemini([speech]), claim, 'fixture'),
  );
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.evidence[0].stance, 'context');
  assert.equal(result.evidence[0].url, parliament);
  assert.match(result.evidence[0].provenanceNotes!, /дан|бие даан/);
  assert.match(result.conciseReasonMn, /юу хэлснийг/);
  assert.deepEqual(result.grounding?.searchSuggestionsHtml, [widget]);
});

test('Independent primary evidence can support a fact while the politician speech remains context', () => {
  const result = decodeGeminiResponse(
    gemini([
      speech,
      { url: statistics, stance: 'supports', summaryMn: 'Туршилтын бие даасан статистик.' },
    ]),
    claim,
    'fixture',
  );
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence.find((item) => item.url === parliament)?.stance, 'context');
  assert.equal(result.evidence.find((item) => item.url === statistics)?.stance, 'supports');
});

test('A contradictory political statement cannot create a mixed verdict against independent records', () => {
  const result = decodeGeminiResponse(
    gemini(
      [
        { ...speech, stance: 'contradicts' },
        { url: statistics, stance: 'supports', summaryMn: 'Туршилтын статистик.' },
      ],
      'MIXED_OR_MISLEADING',
    ),
    claim,
    'fixture',
  );
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
});

test('An explicit named-person quotation can establish only what was said on a read session transcript', () => {
  const attributed: Claim = {
    ...claim,
    originalText: 'А.Болд “Энэ бол зөвхөн туршилтын өгүүлбэр” гэж хэлсэн.',
    normalizedClaim: 'А.Болд “Энэ бол зөвхөн туршилтын өгүүлбэр” гэж хэлсэн.',
  };
  assert.equal(isExplicitSpeechAttribution(attributed), true);
  const result = decodeGeminiResponse(gemini([speech]), attributed, 'fixture');
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence[0].stance, 'supports');
  assert.match(result.evidence[0].provenanceNotes!, /зөвхөн нэр дурдсан хүн/);
  assert.equal(
    decodeGeminiResponse(gemini([speech], 'SUPPORTED', false), attributed, 'fixture').verdict,
    'INSUFFICIENT_EVIDENCE',
  );
  const broader = {
    ...attributed,
    originalText: attributed.originalText + ' Тиймээс энэ нь үнэн.',
  };
  assert.equal(isExplicitSpeechAttribution(broader), false);
  assert.equal(
    decodeGeminiResponse(gemini([speech]), broader, 'fixture').verdict,
    'INSUFFICIENT_EVIDENCE',
  );
  assert.equal(
    decodeGeminiResponse(
      gemini([{ ...speech, url: 'https://parliament.mn/news/example' }]),
      attributed,
      'fixture',
    ).verdict,
    'INSUFFICIENT_EVIDENCE',
  );
});

test('OpenAI evidence decoder applies the same parliamentary context boundary', () => {
  const raw = {
    status: 'completed',
    output: [
      {
        type: 'web_search_call',
        status: 'completed',
        action: { sources: [{ url: parliament, title: 'Туршилтын хуралдаан' }] },
      },
      {
        type: 'message',
        content: [{ type: 'output_text', text: JSON.stringify(answer([speech])) }],
      },
    ],
  };
  const result = decodeResponse(raw, claim, 'fixture');
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.evidence[0].stance, 'context');
});

test('Gemini research sends official discovery hints and speech limits through the existing bounded request', async () => {
  const political = { ...claim, normalizedClaim: 'УИХ-ын гишүүн 2026 онд 4 хувь гэж хэлсэн.' };
  const provider = new GeminiEvidenceProvider(
    loadConfig({ NODE_ENV: 'test', GEMINI_API_KEY: 'fixture-key' }),
    (async (_url, init) => {
      const request = JSON.parse(init!.body as string);
      assert.match(request.system_instruction, /politician saying a claim/);
      assert.equal(JSON.parse(request.input).parliamentResearch.source, 'https://parliament.mn');
      return Response.json(gemini([speech]));
    }) as typeof fetch,
  );
  assert.equal((await provider.check(political)).verdict, 'INSUFFICIENT_EVIDENCE');
});
