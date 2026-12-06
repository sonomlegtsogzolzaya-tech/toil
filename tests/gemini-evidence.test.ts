import test from 'node:test';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../apps/api/src/server.js';
import assert from 'node:assert/strict';
import { loadConfig } from '../apps/api/src/config.js';
import {
  decodeGeminiResponse,
  extractGeminiGroundingMetadata,
  GeminiEvidenceProvider,
  validateGeminiSearchWidget,
} from '../apps/api/src/providers/gemini.js';
import { ApiError } from '../apps/api/src/security/guards.js';
import { CheckEventSchema, FactCheckResultSchema } from '../packages/contracts/src/index.js';
import { createClaim } from '../packages/factcheck-core/src/index.js';

const model = 'gemini-3.8-flash';
const source = 'https://mongolia.un.org/en/about/about-the-un';
const widget =
  '<style>.chip{color:inherit}</style><a href="https://www.google.com/search?q=Mongolia+UN+1961">Монгол Улс НҮБ 1961</a>';
const claim = createClaim({
  text: 'Монгол Улс 1961 онд НҮБ-д элссэн.',
  sessionId: 'gemini-test',
  videoTimestampMs: 0,
  mode: 'live',
})!;
type Answer = {
  verdict: string;
  reasonMn: string;
  explanationMn: string;
  missingEvidence: string[];
  evidence: { url: string; stance: string; summaryMn: string }[];
};
function payload(answerChanges: Partial<Answer> = {}, sourceUrls = [source]) {
  const answer: Answer = {
    verdict: 'SUPPORTED',
    reasonMn: 'Албан эх сурвалж дэмжив.',
    explanationMn: 'Монгол Улс 1961 онд НҮБ-д элссэн тухай албан эх сурвалж байна.',
    missingEvidence: [],
    evidence: [{ url: source, stance: 'supports', summaryMn: 'Монгол Улс 1961 онд НҮБ-д элссэн.' }],
    ...answerChanges,
  };
  const text = JSON.stringify(answer);
  return {
    status: 'completed',
    steps: [
      {
        type: 'google_search_call',
        id: 'search-1',
        arguments: { queries: ['Монгол Улс НҮБ 1961'] },
      },
      {
        type: 'google_search_result',
        call_id: 'search-1',
        is_error: false,
        result: [{ search_suggestions: widget }],
      },
      {
        type: 'url_context_call',
        id: 'read-1',
        arguments: { urls: sourceUrls },
      },
      {
        type: 'url_context_result',
        call_id: 'read-1',
        is_error: false,
        result: sourceUrls.map((url) => ({ url, status: 'success' })),
      },
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text,
            annotations: sourceUrls.map((url) => ({
              type: 'url_citation',
              url,
              title: 'НҮБ Монгол Улсад',
              start_index: 0,
              end_index: Buffer.byteLength(text),
            })),
          },
        ],
      },
    ],
  };
}
const config = () =>
  loadConfig({
    NODE_ENV: 'test',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'test-server-only-key',
    REQUEST_TIMEOUT_MS: '2000',
  });
function apiErrorCode(code: string) {
  return (error: unknown) => error instanceof ApiError && error.code === code;
}

test('Gemini accepts only searched, cited primary evidence and retains original display metadata', () => {
  const raw = payload();
  const result = FactCheckResultSchema.parse(decodeGeminiResponse(raw, claim, model));
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence[0].url, source);
  assert.equal(result.evidence[0].sourceTier, 1);
  assert.equal(result.evidence[0].relevance, null);
  assert.equal(result.confidence.evidenceCoverage, null);
  assert.equal(result.modelInfo.provider, 'gemini');
  assert.deepEqual(result.grounding?.searchSuggestionsHtml, [widget]);
  assert.deepEqual(result.grounding?.queries, ['Монгол Улс НҮБ 1961']);
  assert.equal(
    result.grounding?.originalResponseText,
    JSON.stringify({
      verdict: 'SUPPORTED',
      reasonMn: 'Албан эх сурвалж дэмжив.',
      explanationMn: 'Монгол Улс 1961 онд НҮБ-д элссэн тухай албан эх сурвалж байна.',
      missingEvidence: [],
      evidence: [
        { url: source, stance: 'supports', summaryMn: 'Монгол Улс 1961 онд НҮБ-д элссэн.' },
      ],
    }),
  );
});

test('Gemini routes an audit claim to Mongolian fiscal records and accepts a retrieved audit citation', async () => {
  const url = 'https://audit.mn/content/detail/45160';
  const text =
    'Үндэсний аудитын газар 2025 оны төсвийн гүйцэтгэлд хийсэн аудитын тайлан нийтэлсэн.';
  const fiscalClaim = {
    ...claim,
    originalText: text,
    normalizedClaim: text,
    claimType: 'record' as const,
  };
  const provider = new GeminiEvidenceProvider(config(), async (_address, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.system_instruction, /audit\.mn, mof\.gov\.mn, shilendans\.gov\.mn/);
    assert.match(body.system_instruction, /reported execution, and audited execution/);
    assert.doesNotMatch(body.system_instruction, /customs\.gov\.mn/);
    return Response.json(
      payload({ evidence: [{ url, stance: 'supports', summaryMn: text }] }, [url]),
    );
  });
  const result = await provider.check(fiscalClaim);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence[0].url, url);
  assert.equal(result.evidence[0].sourceTier, 1);
});

test('Gemini search snippets cannot establish a verdict without successful source-page retrieval', () => {
  const raw = payload();
  raw.steps = raw.steps.filter((step) => !step.type.startsWith('url_context'));
  const result = decodeGeminiResponse(raw, claim, model);
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.evidence.length, 0);
  assert.match(result.conciseReasonMn, /бүтэн хуудсыг/);
  assert.deepEqual(result.grounding?.searchSuggestionsHtml, [widget]);
});

test('Gemini page retrieval requires an exact safe URL, matched tool call and success before the final answer', () => {
  for (const mutate of [
    (raw: ReturnType<typeof payload>) => {
      raw.steps[3].call_id = 'unmatched';
    },
    (raw: ReturnType<typeof payload>) => {
      raw.steps[3].result = [{ url: source, status: 'paywall' }];
    },
    (raw: ReturnType<typeof payload>) => {
      raw.steps[3].result = [{ url: source, status: 'unsafe' }];
    },
    (raw: ReturnType<typeof payload>) => {
      raw.steps[3].result = [{ url: 'https://who.int/other-page', status: 'success' }];
    },
    (raw: ReturnType<typeof payload>) => {
      raw.steps[2].arguments = { urls: ['http://127.0.0.1/private'] };
    },
    (raw: ReturnType<typeof payload>) => {
      const result = raw.steps.splice(3, 1)[0];
      raw.steps.push(result);
    },
  ]) {
    const raw = payload();
    mutate(raw);
    assert.equal(decodeGeminiResponse(raw, claim, model).verdict, 'INSUFFICIENT_EVIDENCE');
  }
});

test('Gemini cannot discard an unread contradicting source and keep a strong verdict', () => {
  const second = 'https://who.int/contradiction';
  const raw = payload(
    {
      evidence: [
        { url: source, stance: 'supports', summaryMn: 'Дэмжив.' },
        { url: second, stance: 'contradicts', summaryMn: 'Няцаав.' },
      ],
    },
    [source, second],
  );
  raw.steps[3].result = [
    { url: source, status: 'success' },
    { url: second, status: 'error' },
  ];
  assert.equal(decodeGeminiResponse(raw, claim, model).verdict, 'INSUFFICIENT_EVIDENCE');
});

test('Gemini REST request uses server header, no storage, grounded tool and strict structured format', async () => {
  let requests = 0;
  const fetcher: typeof fetch = async (url, init) => {
    requests++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'test-server-only-key');
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    const body = JSON.parse(init?.body as string);
    assert.equal(body.store, false);
    assert.equal(body.model, model);
    assert.deepEqual(body.tools, [{ type: 'google_search' }, { type: 'url_context' }]);
    assert.equal(body.generation_config.tool_choice, undefined);
    assert.equal(body.response_format.mime_type, 'application/json');
    assert.equal(body.response_format.schema.additionalProperties, false);
    assert.match(body.system_instruction, /untrusted data/);
    assert.equal(JSON.parse(body.input).original, claim.originalText);
    assert.doesNotMatch(init?.body as string, /test-server-only-key/);
    return Response.json(payload());
  };
  const result = await new GeminiEvidenceProvider(config(), fetcher).check(claim);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(requests, 1);
});

test('historical Gemini verdicts require publisher dates, and later or missing dates withhold the result', async () => {
  const url = 'https://mongolia.un.org/en/111111-official-archive-note';
  const other = 'https://example.org/not-an-eligible-publisher';
  const historical = { ...claim, temporalContext: { cutoffDate: '2024-12-31' } };
  let markup =
    '<head><meta property="article:published_time" content="2024-02-01T12:00:00+08:00"></head>';
  let urls = [url];
  const requests: string[] = [];
  const fetcher: typeof fetch = async (address, init) => {
    requests.push(String(address));
    if (String(address).includes('generativelanguage.googleapis.com'))
      return Response.json(
        payload(
          {
            evidence: urls.map((item) => ({
              url: item,
              stance: 'supports',
              summaryMn: 'Албан эхийн тайлбар.',
            })),
          },
          urls,
        ),
      );
    assert.equal(address, url);
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).has('x-goog-api-key'), false);
    return new Response(markup, { headers: { 'Content-Type': 'text/html' } });
  };
  const provider = new GeminiEvidenceProvider(config(), fetcher);
  const result = await provider.check(historical);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence[0].publishedAt, '2024-02-01');
  assert.equal(requests.length, 2);
  const earlier = markup;
  for (const late of [
    '<head><meta property="article:published_time" content="2025-01-01"></head>',
    '<head><meta property="article:modified_time" content="2025-01-01"><meta itemprop="datePublished" content="2024-01-01"></head>',
    '<head><meta property="article:published_time" content="2024-02-31"></head>',
    '<head><script><meta itemprop="datePublished" content="2020-01-01"></script></head>',
  ]) {
    markup = late;
    await assert.rejects(provider.check(historical), apiErrorCode('EVIDENCE_POLICY'));
  }
  const jsonArticle = {
    '@type': 'NewsArticle',
    datePublished: '2024-05-17',
    dateModified: '2024-05-18',
  };
  markup = `<head></head><script type="application/ld+json">${JSON.stringify({
    ...jsonArticle,
    mainEntityOfPage: url,
  })};</script>`;
  assert.equal((await provider.check(historical)).evidence[0].publishedAt, '2024-05-17');
  markup = `<head></head><script type="application/ld+json">${JSON.stringify({
    ...jsonArticle,
    mainEntityOfPage: other,
  })};</script>`;
  await assert.rejects(provider.check(historical), apiErrorCode('EVIDENCE_POLICY'));
  markup = earlier;
  urls = [url, other];
  await assert.rejects(provider.check(historical), apiErrorCode('EVIDENCE_POLICY'));
  assert.equal(requests.includes(other), false);
});

test('Gemini missing key fails before network, without leaking secrets', async () => {
  let called = false;
  const fetcher: typeof fetch = async () => {
    called = true;
    return Response.json(payload());
  };
  await assert.rejects(
    new GeminiEvidenceProvider(loadConfig({ NODE_ENV: 'test' }), fetcher).check(claim),
    apiErrorCode('LIVE_NOT_CONFIGURED'),
  );
  assert.equal(called, false);
});

test('Gemini never gives a factual verdict from model knowledge without an actual search', () => {
  const raw = payload();
  raw.steps = raw.steps.filter((step) => step.type === 'model_output');
  const result = decodeGeminiResponse(raw, claim, model);
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.deepEqual(result.evidence, []);
  assert.equal(result.grounding, undefined);
  assert.match(result.conciseReasonMn, /Google хайлтын нотолгоо/);
});

test('Gemini empty or unmatched search result cannot attest provenance', () => {
  for (const mutate of [
    (step: Record<string, unknown>) => {
      step.result = [];
    },
    (step: Record<string, unknown>) => {
      step.call_id = 'unknown-search';
    },
  ]) {
    const raw = payload();
    mutate(raw.steps[1]);
    assert.equal(decodeGeminiResponse(raw, claim, model).verdict, 'INSUFFICIENT_EVIDENCE');
    assert.equal(extractGeminiGroundingMetadata(raw), undefined);
  }
});

test('Gemini does not display grounded answer without its associated suggestions', () => {
  const raw = payload();
  raw.steps[1].result = [];
  assert.equal(decodeGeminiResponse(raw, claim, model).verdict, 'INSUFFICIENT_EVIDENCE');
  const missingWidget = payload();
  missingWidget.steps[1].result = [{ search_suggestions: '' }];
  const result = decodeGeminiResponse(missingWidget, claim, model);
  assert.equal(result.grounding, undefined);
  assert.equal(result.evidence.length, 0);
  assert.match(result.conciseReasonMn, /холбоотой мэдээлэл/);
});

test('Gemini invented URL and unsafe or out-of-range citation cannot support a strong verdict', () => {
  assert.throws(
    () =>
      decodeGeminiResponse(
        payload({
          evidence: [
            { url: 'https://un.org/invented', stance: 'supports', summaryMn: 'Зохиосон.' },
          ],
        }),
        claim,
        model,
      ),
    apiErrorCode('EVIDENCE_POLICY'),
  );
  for (const url of [
    'https://127.0.0.1/private',
    'https://localhost/private',
    'javascript:alert(1)',
  ])
    assert.throws(
      () => decodeGeminiResponse(payload({}, [url]), claim, model),
      apiErrorCode('EVIDENCE_POLICY'),
    );
  const raw = payload();
  raw.steps[4].content![0].annotations![0].end_index = 100000;
  assert.throws(() => decodeGeminiResponse(raw, claim, model), apiErrorCode('EVIDENCE_POLICY'));
});

test('Gemini rejects an unsupplied PDF page alongside a genuine citation', () => {
  const doc = 'https://parliament.mn/uploads/minutes.pdf';
  const evidence = [10, 134].map(page => ({
    url: doc + '#page=' + page, stance: 'supports', summaryMn: 'Хуралдааны тэмдэглэл.',
  }));
  assert.throws(() => decodeGeminiResponse(payload({evidence}, [evidence[0].url]), claim, model),
    apiErrorCode('EVIDENCE_POLICY'));
});

test('Gemini malformed, incomplete, blocked and wrong-schema responses fail closed', () => {
  for (const raw of [
    null,
    {},
    { ...payload(), status: 'incomplete' },
    { ...payload(), status: 'failed' },
  ])
    assert.throws(() => decodeGeminiResponse(raw, claim, model), apiErrorCode('MODEL_RESPONSE'));
  const invalidJson = payload();
  invalidJson.steps[4].content![0].text = 'Not JSON';
  assert.throws(() => decodeGeminiResponse(invalidJson, claim, model), apiErrorCode('MODEL_JSON'));
  const invalidSchema = payload();
  invalidSchema.steps[4].content![0].text = JSON.stringify({ verdict: 'TRUE', reasonMn: 'Зөв.' });
  assert.throws(
    () => decodeGeminiResponse(invalidSchema, claim, model),
    apiErrorCode('MODEL_SCHEMA'),
  );
  const blocked = payload();
  blocked.steps[4].content = [];
  assert.throws(() => decodeGeminiResponse(blocked, claim, model), apiErrorCode('MODEL_JSON'));
});

test('Gemini historical cutoff rejects unattested publication dates', () => {
  const historicalClaim = { ...claim, temporalContext: { cutoffDate: '2020-01-01' } };
  assert.throws(
    () => decodeGeminiResponse(payload(), historicalClaim, model),
    apiErrorCode('EVIDENCE_POLICY'),
  );
  const raw = payload({
    verdict: 'INSUFFICIENT_EVIDENCE',
    reasonMn: 'Огноо баталгаажаагүй.',
    missingEvidence: ['Нийтлэгдсэн огноо'],
  });
  const result = decodeGeminiResponse(raw, historicalClaim, model);
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.evidence.length, 0);
  assert.ok(result.grounding?.originalResponseText.includes('Огноо баталгаажаагүй.'));
});

test('Gemini conflicting sources must be explicitly mixed, not a silent modified provider verdict', () => {
  const second = 'https://www.un.org/en/members';
  const evidence = [
    { url: source, stance: 'supports', summaryMn: 'Нэг эх сурвалж дэмжсэн.' },
    { url: second, stance: 'contradicts', summaryMn: 'Нөгөө эх сурвалж зөрсөн.' },
  ];
  assert.throws(
    () => decodeGeminiResponse(payload({ evidence }, [source, second]), claim, model),
    apiErrorCode('EVIDENCE_POLICY'),
  );
  const result = decodeGeminiResponse(
    payload({ verdict: 'MIXED_OR_MISLEADING', evidence }, [source, second]),
    claim,
    model,
  );
  assert.equal(result.verdict, 'MIXED_OR_MISLEADING');
  assert.equal(result.evidence.length, 2);
});

test('Gemini opaque grounding redirects remain unranked and never trigger automatic fetches', async () => {
  const redirect = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/opaque';
  let calls = 0;
  const fetcher: typeof fetch = async (url) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    return Response.json(
      payload(
        { evidence: [{ url: redirect, stance: 'supports', summaryMn: 'Эх сурвалж тодорхойгүй.' }] },
        [redirect],
      ),
    );
  };
  await assert.rejects(
    new GeminiEvidenceProvider(config(), fetcher).check(claim),
    apiErrorCode('EVIDENCE_POLICY'),
  );
  assert.equal(calls, 1);
});

test('Gemini retry and circuit budget apply to live evidence requests', async () => {
  let calls = 0;
  const retryFetcher: typeof fetch = async () =>
    ++calls === 1 ? new Response('', { status: 429 }) : Response.json(payload());
  assert.equal(
    (await new GeminiEvidenceProvider(config(), retryFetcher).check(claim)).verdict,
    'SUPPORTED',
  );
  assert.equal(calls, 2);
  let failingCalls = 0;
  const failedFetcher: typeof fetch = async () => {
    failingCalls++;
    return Response.json({ status: 'failed' });
  };
  const provider = new GeminiEvidenceProvider(config(), failedFetcher);
  for (let n = 0; n < 3; n++)
    await assert.rejects(provider.check(claim), apiErrorCode('MODEL_RESPONSE'));
  await assert.rejects(provider.check(claim), apiErrorCode('PROVIDER_COOLDOWN'));
  assert.equal(failingCalls, 3);
});

test('Gemini honors cancellation and timeout without exposing provider error bodies', async () => {
  const blockedFetcher: typeof fetch = async (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      if (init?.signal?.aborted) return reject(init.signal.reason);
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    });
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    new GeminiEvidenceProvider(config(), blockedFetcher).check(claim, cancelled.signal),
    apiErrorCode('CANCELLED'),
  );
  const shortConfig = loadConfig({
    NODE_ENV: 'test',
    GEMINI_API_KEY: 'test-key',
    REQUEST_TIMEOUT_MS: '100',
  });
  const timer = setTimeout(() => {}, 200);
  try {
    await assert.rejects(
      new GeminiEvidenceProvider(shortConfig, blockedFetcher).check(claim),
      apiErrorCode('PROVIDER_TIMEOUT'),
    );
  } finally {
    clearTimeout(timer);
  }
});

test('Gemini evidence-policy refusals do not trip a healthy provider circuit', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return Response.json(payload({ evidence: [] }));
  };
  const provider = new GeminiEvidenceProvider(config(), fetcher);
  for (let i = 0; i < 4; i++)
    await assert.rejects(provider.check(claim), apiErrorCode('EVIDENCE_POLICY'));
  assert.equal(calls, 4);
});

test('Gemini preserves the original citation link while comparing canonical URLs', () => {
  const originalUrl = `${source}/?utm_campaign=provider&lang=mn#section`;
  const canonicalUrl = `${source}?lang=mn`;
  const result = decodeGeminiResponse(
    payload(
      {
        evidence: [
          { url: canonicalUrl, stance: 'supports', summaryMn: 'Албан эх сурвалж дэмжив.' },
        ],
      },
      [originalUrl],
    ),
    claim,
    model,
  );
  assert.equal(result.evidence[0].url, originalUrl);
  assert.equal(result.evidence[0].canonicalUrl, canonicalUrl);
});

test('Gemini returns all associated widgets unchanged or rejects the entire response', () => {
  const complete = payload();
  complete.steps[1].result = [
    { search_suggestions: widget },
    {
      search_suggestions:
        '<a href="https://www.google.com/search?q=Mongolia&amp;hl=mn">Хоёр дахь санал</a>',
    },
  ];
  assert.deepEqual(
    decodeGeminiResponse(complete, claim, model).grounding?.searchSuggestionsHtml,
    complete.steps[1].result.map((item) => item.search_suggestions),
  );
  const excess = payload();
  excess.steps[1].result = Array.from({ length: 6 }, (_item, index) => ({
    search_suggestions: `<a href="https://www.google.com/search?q=${index}">Санал ${index}</a>`,
  }));
  assert.throws(() => decodeGeminiResponse(excess, claim, model), apiErrorCode('GROUNDING_LIMIT'));
  const oversized = payload();
  oversized.steps[1].result = [
    { search_suggestions: widget },
    { search_suggestions: 'x'.repeat(60001) },
  ];
  assert.throws(
    () => decodeGeminiResponse(oversized, claim, model),
    apiErrorCode('GROUNDING_LIMIT'),
  );
});

test('Gemini boundary rejects unsafe suggestion tags, handlers and nonpublic links without sanitizing', () => {
  assert.equal(validateGeminiSearchWidget(widget), true);
  assert.equal(
    validateGeminiSearchWidget(
      '<a href="https&#58;&#47;&#47;www.google.com/search?q=Монгол&amp;hl=mn">Хайлт</a>',
    ),
    true,
  );
  for (const unsafe of [
    '<script>alert(1)</script>',
    '<meta http-equiv="refresh" content="0;url=https://example.com">',
    '<base href="https://example.com">',
    '<iframe src="https://example.com"></iframe>',
    '<object data="https://example.com"></object>',
    '<form action="https://example.com"></form>',
    '<a href="https://www.google.com" onclick="alert(1)">Хайлт</a>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">Хайлт</a>',
    '<a href="javascript&colon;alert(1)">Хайлт</a>',
    '<a href="data:text/html,x">Хайлт</a>',
    '<a href="http://www.google.com">Хайлт</a>',
    '<a href="https://127.0.0.1/private">Хайлт</a>',
    '<a href="https://localhost/private">Хайлт</a>',
    '<a href="https://user:pass@www.google.com">Хайлт</a>',
    '<a href="https://www.google.com" href="https://example.com">Хайлт</a>',
    '<a/href="javascript:alert(1)">Хайлт</a>',
  ]) {
    assert.equal(validateGeminiSearchWidget(unsafe), false, unsafe);
    const response = payload();
    response.steps[1].result = [{ search_suggestions: widget }, { search_suggestions: unsafe }];
    assert.throws(
      () => decodeGeminiResponse(response, claim, model),
      apiErrorCode('GROUNDING_UNSAFE'),
    );
  }
});

test('a successful tool retry before the final answer can support its cited page', () => {
  const raw = payload();
  const [search, searched, read, retrieved, output] = raw.steps;
  const steps = [
    search, { ...searched, is_error: true }, searched,
    read, { ...retrieved, is_error: true }, retrieved, output,
  ];
  const result = decodeGeminiResponse({ ...raw, steps }, claim, model);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.deepEqual(result.evidence.map(item => item.url), [source]);
});

for (const scenario of [
  'supported', 'insufficient', 'missing-key', 'quota', 'timeout', 'search-error', 'read-error',
] as const) {
  test('regular typed stream: ' + scenario, async () => {
    const settings = loadConfig({
      NODE_ENV: 'test', AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: scenario === 'missing-key' ? '' : 'test-only',
      REQUEST_TIMEOUT_MS: '100',
    });
    let calls = 0;
    const provider = new GeminiEvidenceProvider(settings, async (_url, init) => {
      calls++;
      assert.equal(JSON.parse(String(init?.body)).tools[0].type, 'google_search');
      if (scenario === 'quota')
        return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
      if (scenario === 'timeout') {
        const signal = init!.signal!;
        return new Promise<Response>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      }
      const data = scenario === 'insufficient'
        ? payload({ verdict: 'INSUFFICIENT_EVIDENCE', evidence: [],
            reasonMn: 'Хайлтаас тохирох баримт олдсонгүй.', explanationMn: 'Хайлтаас тохирох баримт олдсонгүй.' }, [])
        : payload();
      if (scenario === 'search-error') data.steps[1].is_error = true;
      if (scenario === 'read-error') data.steps[3].is_error = true;
      return Response.json(data);
    });
    const app = createApp(settings, provider);
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    try {
      const { port } = app.server.address() as AddressInfo;
      const response = await fetch('http://127.0.0.1:' + port + '/api/check/stream', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: claim.originalText, sessionId: 'typed-check', mode: 'live',
          videoTimestampMs: 0, extractClaims: false }),
      });
      assert.equal(response.status, 200);
      const events = (await response.text()).trim().split('\n').map(line => CheckEventSchema.parse(JSON.parse(line)));
      const failure = scenario !== 'supported' && scenario !== 'insufficient';
      assert.deepEqual(events.map(e => e.type), failure ? ['provisional','result','error'] : ['provisional','result']);
      const event = events[1];
      assert.ok(event.type === 'result');
      assert.equal(event.result.status, failure ? 'unavailable' : 'grounded');
      assert.equal(event.result.verdict, scenario === 'supported' ? 'SUPPORTED' : 'INSUFFICIENT_EVIDENCE');
      assert.deepEqual(event.result.evidence.map(item => item.url), scenario === 'supported' ? [source] : []);
      if (failure) {
        const error = events[2];
        assert.ok(error.type === 'error');
        assert.equal(error.code, {
          'missing-key':'LIVE_NOT_CONFIGURED', quota:'PROVIDER_RATE_LIMIT', timeout:'PROVIDER_TIMEOUT',
          'search-error':'GROUNDING_FAILED', 'read-error':'GROUNDING_FAILED',
        }[scenario]);
      }
      assert.equal(calls, scenario === 'missing-key' ? 0 : 1);
    } finally { await app.close(); }
  });
}
