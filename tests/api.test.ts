import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../apps/api/src/server.js';
import { loadConfig } from '../apps/api/src/config.js';
import {
  ApiError,
  authorized,
  SessionDeduper,
  WindowLimiter,
} from '../apps/api/src/security/guards.js';
import { CircuitBreaker, fetchWithBudget } from '../apps/api/src/providers/resilience.js';
import { decodeResponse, OpenAIEvidenceProvider } from '../apps/api/src/providers/openai.js';
import { createClaim, insufficientResult } from '../packages/factcheck-core/src/index.js';
import { GeminiEvidenceProvider } from '../apps/api/src/providers/gemini.js';
import { decodeExtractedClaims } from '../apps/api/src/providers/claim-extraction.js';
import { type EvidenceProvider } from '../apps/api/src/providers/openai.js';
import { demoClaims, demoResult } from '../packages/test-fixtures/src/index.js';
const c = createClaim({
  text: demoClaims[0],
  sessionId: 'model-test',
  videoTimestampMs: 0,
  mode: 'live',
})!;
const source = 'https://mongolia.un.org/en/about/about-the-un';
function modelPayload(overrides: Record<string, unknown> = {}) {
  return {
    status: 'completed',
    output: [
      {
        type: 'web_search_call',
        status: 'completed',
        action: { sources: [{ url: source, title: 'UN in Mongolia' }] },
      },
      {
        type: 'message',
        content: [
          {
            type: 'output_text',
            text: JSON.stringify({
              verdict: 'SUPPORTED',
              reasonMn: 'Албан эх сурвалж дэмжив.',
              explanationMn: 'Албан эх сурвалж дэмжив.',
              missingEvidence: [],
              evidence: [
                { url: source, stance: 'supports', summaryMn: 'Монгол Улс 1961 онд НҮБ-д элссэн.' },
              ],
              ...overrides,
            }),
          },
        ],
      },
    ],
  };
}
async function start(env: NodeJS.ProcessEnv = {}, provider?: EvidenceProvider) {
  const config = loadConfig({ NODE_ENV: 'test', ...env }),
    app = createApp(config, provider);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const address = app.server.address() as { port: number };
  return { ...app, url: `http://127.0.0.1:${address.port}` };
}
const request = (sessionId = 'test', text = demoClaims[0], mode = 'demo') => ({
  text,
  sessionId,
  videoTimestampMs: 1200,
  mode,
});
function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('configuration refuses insecure production and non-loopback development', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }));
  assert.throws(() => loadConfig({ HOST: '0.0.0.0' }));
  assert.throws(() => loadConfig({ ALLOWED_ORIGINS: '*' }));
  const config = loadConfig({
    NODE_ENV: 'production',
    TOL_API_TOKEN: 'x'.repeat(32),
    ALLOWED_ORIGINS: 'https://tol.example',
  });
  assert.equal(authorized('x'.repeat(32), config), true);
  assert.equal(authorized('y'.repeat(32), config), false);
  assert.equal(authorized(undefined, config), false);
});
test('limiter expires buckets, scopes sessions and deletion actually removes hashes', () => {
  const limiter = new WindowLimiter(2, 100);
  assert.equal(limiter.take('a', 0), true);
  assert.equal(limiter.take('a', 0), true);
  assert.equal(limiter.take('a', 0), false);
  assert.equal(limiter.take('a', 101), true);
  const cache = new SessionDeduper(100);
  assert.ok(cache.reserve('tenant-a', 's', 'claim', 0));
  assert.equal(cache.reserve('tenant-a', 's', 'claim', 0), null);
  assert.ok(cache.reserve('tenant-b', 's', 'claim', 0));
  cache.clear('tenant-a', 's');
  assert.equal(cache.size, 1);
  assert.ok(cache.reserve('tenant-a', 's', 'claim', 0));
  assert.ok(cache.reserve('tenant-b', 's', 'claim', 101));
});
test('model source provenance must come from actual completed web search output', () => {
  assert.equal(decodeResponse(modelPayload(), c, 'test').verdict, 'SUPPORTED');
  const invented = modelPayload({
    evidence: [{ url: 'https://www.un.org/invented', stance: 'supports', summaryMn: 'Зохиомол' }],
  });
  assert.equal(decodeResponse(invented, c, 'test').verdict, 'INSUFFICIENT_EVIDENCE');
  const noSearch = modelPayload();
  noSearch.output = noSearch.output.filter((x) => x.type !== 'web_search_call');
  assert.throws(() => decodeResponse(noSearch, c, 'test'), /хайлтын/);
});
test('malformed model JSON and unsupported taxonomy fail closed', () => {
  const bad = modelPayload();
  bad.output[1].content![0].text = 'not json';
  assert.throws(() => decodeResponse(bad, c, 'test'), /JSON/);
  assert.throws(
    () => decodeResponse(modelPayload({ verdict: 'DEFINITELY_TRUE' }), c, 'test'),
    /бүтэц/,
  );
  assert.throws(
    () => decodeResponse({ ...modelPayload(), status: 'incomplete' }, c, 'test'),
    /бүрэн биш/,
  );
});
test('unverified source dates never pass a historical cutoff', () => {
  const dated = { ...c, temporalContext: { cutoffDate: '2024-01-01' } };
  const result = decodeResponse(modelPayload(), dated, 'test');
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.evidence.length, 0);
});
test('live provider requests mandatory web search, zero response storage and strict schema', async () => {
  let observed: Record<string, unknown> | undefined;
  const fetcher: typeof fetch = async (_url, init) => {
    observed = JSON.parse(init!.body as string);
    return new Response(JSON.stringify(modelPayload()), { status: 200 });
  };
  const provider = new OpenAIEvidenceProvider(
    loadConfig({ OPENAI_API_KEY: 'test-secret' }),
    fetcher,
  );
  const precedingTurns = ['Монгол Улсын НҮБ-ын гишүүнчлэлийн тухай ярьж байна.'];
  const sourceTitle = 'Монгол Улс ба НҮБ';
  const result = await provider.check(c, undefined, { precedingTurns, sourceTitle });
  assert.equal(JSON.parse(String(observed!.input)).sourceTitle, sourceTitle);
  assert.deepEqual(JSON.parse(String(observed!.input)).precedingTurns, precedingTurns);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(observed!.tool_choice, 'required');
  assert.equal(observed!.store, false);
  assert.deepEqual(observed!.include, ['web_search_call.action.sources']);
});
test('OpenAI directs Mongolian trade claims to customs records and applies source provenance', async () => {
  const url = 'https://gaali.mn/statistic';
  const originalText = 'Гаалийн цахим үйлчилгээний систем гадаад худалдааны статистик нийтэлдэг.';
  const tradeClaim = {
    ...c,
    originalText,
    normalizedClaim: originalText,
    claimType: 'record' as const,
  };
  const provider = new OpenAIEvidenceProvider(
    loadConfig({ NODE_ENV: 'test', OPENAI_API_KEY: 'fixture' }),
    async (_address, init) => {
      const body = JSON.parse(String(init?.body));
      assert.match(body.instructions, /customs\.gov\.mn, gaali\.mn, 1212\.mn/);
      assert.match(body.instructions, /physical quantity from customs value/);
      const model = modelPayload({
        evidence: [{ url, stance: 'supports', summaryMn: originalText }],
      });
      model.output[0].action!.sources[0].url = url;
      return Response.json(model);
    },
  );
  const result = await provider.check(tradeClaim);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence[0].url, url);
  assert.equal(result.evidence[0].sourceTier, 1);
});
test('OpenAI historical checks read date metadata directly from the listed publisher', async () => {
  const url = 'https://mongolia.un.org/en/111111-official-archive-note';
  const historical = { ...c, temporalContext: { cutoffDate: '2025-03-01' } };
  const raw = modelPayload({
    evidence: [{ url, stance: 'supports', summaryMn: 'Албан тэмдэглэлийг уншсан.' }],
  });
  raw.output[0].action!.sources[0].url = url;
  const provider = new OpenAIEvidenceProvider(
    loadConfig({ NODE_ENV: 'test', OPENAI_API_KEY: 'fixture' }),
    async (address, init) => {
      if (address === 'https://api.openai.com/v1/responses') return Response.json(raw);
      assert.equal(address, url);
      assert.equal(new Headers(init?.headers).has('authorization'), false);
      return new Response('<head><meta content="2025-02-15" itemprop="datePublished"></head>', {
        headers: { 'Content-Type': 'text/html' },
      });
    },
  );
  const result = await provider.check(historical);
  assert.equal(result.verdict, 'SUPPORTED');
  assert.equal(result.evidence[0].publishedAt, '2025-02-15');
});
test('timeout cancels in-flight provider fetch without returning a claim verdict', async () => {
  const fetcher: typeof fetch = async (_url, init) =>
    new Promise<Response>((_resolve, reject) =>
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }),
    );
  // Keep the event loop alive while AbortSignal.timeout's unref timer is pending.
  const timer = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(
      fetchWithBudget(fetcher, 'https://example.com', {}, 20),
      (error: unknown) => error instanceof ApiError && error.code === 'PROVIDER_TIMEOUT',
    );
  } finally {
    clearTimeout(timer);
  }
});
test('transient HTTP provider error retries at most once; authentication errors do not retry', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return new Response('{}', { status: 503 });
  };
  await assert.rejects(fetchWithBudget(fetcher, 'https://example.com', {}, 2000));
  assert.equal(calls, 2);
  calls = 0;
  const denied: typeof fetch = async () => {
    calls++;
    return new Response('{}', { status: 401 });
  };
  await assert.rejects(fetchWithBudget(denied, 'https://example.com', {}, 2000));
  assert.equal(calls, 1);
});
test('Retry-After beyond the provider budget preserves the rate-limit error and sends no follow-up', async () => {
  for (const header of ['60', new Date(Date.now() + 60000).toUTCString()]) {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      return new Response(null, { status: 429, headers: { 'Retry-After': header } });
    };
    await assert.rejects(
      fetchWithBudget(fetcher, 'https://example.com', {}, 2000),
      (error: unknown) => error instanceof ApiError && error.code === 'PROVIDER_RATE_LIMIT',
    );
    assert.equal(calls, 1);
  }
});
test('Cancelling a provider request during Retry-After prevents the follow-up', async () => {
  const controller = new AbortController();
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return new Response(null, { status: 503, headers: { 'Retry-After': '1' } });
  };
  const timer = setTimeout(() => controller.abort(), 25);
  try {
    await assert.rejects(
      fetchWithBudget(fetcher, 'https://example.com', {}, 2000, controller.signal),
      (error: unknown) => error instanceof ApiError && error.code === 'CANCELLED',
    );
    assert.equal(calls, 1);
  } finally {
    clearTimeout(timer);
  }
});
test('circuit breaker opens after repeated failures and recovers after cooldown', () => {
  const breaker = new CircuitBreaker(2, 100);
  breaker.failure(0);
  breaker.check(1);
  breaker.failure(0);
  assert.throws(() => breaker.check(50));
  breaker.check(101);
  breaker.success();
  breaker.check(102);
});
test('HTTP demo pipeline, duplicate isolation, delete, malformed body and CORS', async () => {
  const app = await start();
  try {
    const response = await post(`${app.url}/api/check`, request());
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.result.verdict, 'SUPPORTED');
    assert.equal(body.result.demo, true);
    assert.equal(body.claim.videoTimestampMs, 1200);
    assert.equal(
      (await (await post(`${app.url}/api/check`, request())).json()).reason,
      'duplicate',
    );
    assert.equal((await fetch(`${app.url}/api/session/test`, { method: 'DELETE' })).status, 200);
    assert.equal(
      (await (await post(`${app.url}/api/check`, request())).json()).result.verdict,
      'SUPPORTED',
    );
    assert.equal((await post(`${app.url}/api/check`, { text: '' })).status, 400);
    assert.equal(
      (await post(`${app.url}/api/check`, request('other'), { Origin: 'https://evil.example' }))
        .status,
      403,
    );
  } finally {
    await app.close();
  }
});
test('HTTP stream gives provisional before sourced final and custom demo claim remains unknown', async () => {
  const app = await start();
  try {
    const response = await post(`${app.url}/api/check/stream`, request());
    const lines = (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(lines[0].type, 'provisional');
    assert.equal(lines[0].result.verdict, 'INSUFFICIENT_EVIDENCE');
    assert.equal(lines[1].type, 'result');
    assert.equal(lines[1].result.verdict, 'SUPPORTED');
    const arbitrary = await (
      await post(`${app.url}/api/check`, request('new', 'Монгол Улс 100 сая хүнтэй.'))
    ).json();
    assert.equal(arbitrary.result.verdict, 'INSUFFICIENT_EVIDENCE');
  } finally {
    await app.close();
  }
});
test('a claim can cross a continuous audio boundary and cannot reuse old words alone', () => {
  const input = {
    ...request('spanning', 'Улаанбаатар хот юм. Шинэ өгүүлбэр.', 'live'),
    mode: 'live' as const,
    continuation: {
      text: 'Өмнөх тайлбар. Монгол Улсын нийслэл нь',
      utteranceId: 'earlier-audio',
      videoTimestampMs: 500,
    },
  };
  const crossing = 'Монгол Улсын нийслэл нь Улаанбаатар хот юм.';
  const claims = decodeExtractedClaims(
    JSON.stringify({
      claims: [
        { quote: 'Өмнөх тайлбар.', kind: 'record' },
        { quote: crossing, kind: 'record' },
        { quote: 'Шинэ өгүүлбэр.', kind: 'record' },
      ],
    }),
    input,
  );
  assert.deepEqual(
    claims.map((claim) => [claim.originalText, claim.utteranceId, claim.videoTimestampMs]),
    [
      [crossing, 'earlier-audio', 500],
      ['Шинэ өгүүлбэр.', undefined, 1200],
    ],
  );
  const invented = JSON.stringify({
    claims: [{ quote: 'Монгол Улсын нийслэл нь Дархан хот юм.', kind: 'record' }],
  });
  assert.throws(() => decodeExtractedClaims(invented, input), /ялгаж/);
  assert.throws(
    () =>
      decodeExtractedClaims(JSON.stringify({ claims: [{ quote: crossing, kind: 'record' }] }), {
        ...input,
        continuation: undefined,
      }),
    /ялгаж/,
  );
});
test('live checking excludes clipped questions and word fragments but checks reported assertions', async () => {
  const assertion = 'Монгол Улс 1961 онд НҮБ-д элссэн';
  const clippedNumber = '25 сая төгрөг зарцуулсан';
  const checked: string[] = [];
  const app = await start(
    {},
    {
      async extract(data) {
        const quote = data.text.includes('125') ? clippedNumber : assertion;
        return decodeExtractedClaims(JSON.stringify({ claims: [{ quote, kind: 'record' }] }), data);
      },
      async check(claim) {
        checked.push(claim.originalText);
        return demoResult(claim);
      },
    },
  );
  try {
    const stream = async (text: string) => {
      const response = await post(`${app.url}/api/check/stream`, {
        ...request('quoted-assertions', text, 'live'),
        extractClaims: true,
      });
      assert.equal(response.status, 200);
      return (await response.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    };
    for (const question of [`${assertion} үү`, `${assertion}?`, `“${assertion} үү?”`])
      assert.deepEqual(await stream(question), [{ type: 'skipped', reason: 'not-check-worthy' }]);
    assert.deepEqual(await stream('Нийт 125 сая төгрөг зарцуулсан.'), [
      { type: 'skipped', reason: 'not-check-worthy' },
    ]);

    const events = await stream(`${assertion} үү? Сайд «${assertion}» гэж хариулсан.`);
    assert.deepEqual(
      events.map(({ type }) => type),
      ['provisional', 'result'],
    );
    assert.equal(events[1].claim.originalText, assertion);
    assert.equal(events[1].result.verdict, 'SUPPORTED');
    assert.deepEqual(checked, [assertion]);
  } finally {
    await app.close();
  }
});
test('identical contextual quotes can refer to different countries in one session', async () => {
  const quote = 'Манай улс 1961 онд НҮБ-д элссэн.';
  const explicit = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
  const mongolia = ['Бид Монгол Улсын тухай ярьж байна.'];
  const canada = ['Бид Канад улсын тухай ярьж байна.'];
  const checked: string[][] = [];
  const app = await start(
    {},
    {
      async extract(data) {
        return decodeExtractedClaims(
          JSON.stringify({ claims: [{ quote: data.text, kind: 'historical' }] }),
          data,
        );
      },
      async check(claim, _signal, context) {
        checked.push([claim.originalText, ...(context?.precedingTurns ?? [])]);
        return insufficientResult(claim, 'Туршилтын дүгнэлт.');
      },
    },
  );
  try {
    async function types(text: string, precedingTurns: string[]) {
      const response = await post(`${app.url}/api/check/stream`, {
        ...request('context-repeats', text, 'live'),
        extractClaims: true,
        precedingTurns,
      });
      assert.equal(response.status, 200);
      return (await response.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).type);
    }
    assert.deepEqual(await types(quote, mongolia), ['provisional', 'result']);
    assert.deepEqual(await types(quote, mongolia), ['skipped']);
    assert.deepEqual(await types(quote, canada), ['provisional', 'result']);
    assert.deepEqual(await types(explicit, mongolia), ['provisional', 'result']);
    assert.deepEqual(await types(explicit, canada), ['skipped']);
    assert.deepEqual(checked, [
      [quote, ...mongolia],
      [quote, ...canada],
      [explicit, ...mongolia],
    ]);
  } finally {
    await app.close();
  }
});
test('live utterances yield separate verbatim claims and retry only failed checks', async () => {
  const first = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
  const second = 'Улаанбаатар бол Монгол Улсын нийслэл.';
  const input = {
    ...request('extraction', `${first} ${second} Сайхан байна.`, 'live'),
    mode: 'live' as const,
    extractClaims: true,
    precedingTurns: ['Гадаад харилцааны тухай ярьж байна.'],
    sourceTitle: 'НҮБ-ын гишүүнчлэлийн тухай хэлэлцүүлэг',
  };
  const answer = JSON.stringify({
    claims: [
      { quote: second, kind: 'record' },
      { quote: first, kind: 'historical' },
    ],
  });
  const calls: string[] = [];
  let failSecond = true;
  const app = await start(
    {},
    {
      async extract(data) {
        assert.equal(data.sourceTitle, input.sourceTitle);
        return decodeExtractedClaims(answer, data);
      },
      async check(claim, _signal, context) {
        calls.push(claim.originalText);
        assert.deepEqual(context, {
          precedingTurns: [...input.precedingTurns, input.text],
          sourceTitle: input.sourceTitle,
        });
        if (failSecond && claim.originalText === second)
          throw new ApiError(502, 'FIXTURE_FAILURE', 'Туршилтын алдаа.');
        return insufficientResult(claim, 'Туршилтын дүгнэлт.');
      },
    },
  );
  async function events() {
    const response = await post(`${app.url}/api/check/stream`, input);
    return (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  }
  try {
    const firstAttempt = await events();
    assert.deepEqual(
      firstAttempt.map(({ type }) => type),
      ['provisional', 'provisional', 'result', 'result', 'error'],
    );
    assert.deepEqual(
      firstAttempt.slice(0, 2).map(({ claim }) => claim.originalText),
      [first, second],
    );
    assert.equal(firstAttempt[0].claim.videoTimestampMs, input.videoTimestampMs);
    assert.equal(firstAttempt.find(({ result }) => result?.status === 'unavailable')?.result.verdict, 'INSUFFICIENT_EVIDENCE');
    failSecond = false;
    const retry = await events();
    assert.deepEqual(
      retry.map(({ type }) => type),
      ['provisional', 'result'],
    );
    assert.equal(retry[1].claim.originalText, second);
    assert.deepEqual(calls, [first, second, second]);
    assert.throws(
      () =>
        decodeExtractedClaims(
          JSON.stringify({
            claims: [{ quote: 'Монгол Улс 1971 онд НҮБ-д элссэн.', kind: 'historical' }],
          }),
          input,
        ),
      (error: unknown) => error instanceof ApiError && error.code === 'CLAIM_EXTRACTION',
    );
    assert.deepEqual(decodeExtractedClaims('{"claims":[]}', input), []);
  } finally {
    await app.close();
  }
});
test('both evidence adapters request stateless claim extraction without web tools', async () => {
  const quote = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
  const text = JSON.stringify({ claims: [{ quote, kind: 'historical' }] });
  const input = { ...request('extract', `${quote} Сайхан байна.`, 'live'), mode: 'live' as const };
  const config = loadConfig({ GEMINI_API_KEY: 'test', OPENAI_API_KEY: 'test' });
  for (const Provider of [GeminiEvidenceProvider, OpenAIEvidenceProvider]) {
    const provider = new Provider(config, async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.store, false);
      assert.equal(body.tools, undefined);
      assert.equal(JSON.parse(body.input).text, input.text);
      const response =
        Provider === GeminiEvidenceProvider
          ? {
              status: 'completed',
              steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
            }
          : {
              status: 'completed',
              output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
            };
      return new Response(JSON.stringify(response), { status: 200 });
    });
    const extracted = await provider.extract(input, new AbortController().signal);
    assert.deepEqual(
      extracted.map((claim) => claim.originalText),
      [quote],
    );
  }
});
test('missing live credentials is an actionable error, never a demo disguised as live', async () => {
  const app = await start();
  try {
    const response = await post(`${app.url}/api/check`, request('live', demoClaims[0], 'live'));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'LIVE_NOT_CONFIGURED');
  } finally {
    await app.close();
  }
});
test('typed Parliament checks compare the precise record without an evidence provider', async () => {
  const app = await start({ GEMINI_API_KEY: '', AI_PROVIDER: 'gemini', MAX_REQUESTS_PER_MINUTE: '30' });
  const cases = [
    ['2026 оны 9 сарын 7-ны өглөөний хуралдаан хэдэн гишүүнтэй нээгдсэн бэ?', 'SUPPORTED', 10],
    ['2026.09.07-ны хуралдаан дуусахад хэдэн гишүүн байсан бэ?', 'SUPPORTED', 9],
    ['2026.09.07-ны хуралдаанд М. Мандхай хөдөө аж ахуйн бүтээгдэхүүний экспортын зорилтыг хэд гэж хэлсэн бэ?', 'SUPPORTED', 134],
    ['2026.09.07-ны хуралдаанд С.Бямбацогт эхний найман сарын экспортыг 12 тэрбум ам.доллар гэж хэлсэн үү?', 'CONTRADICTED', 10],
    ['2026 оны эхний найман сарын барааны экспорт хэд байсан бэ?', 'SUPPORTED', 39],
    ['2026.09.07-ны УИХ-ын хуралдаан 81 гишүүний ирцтэй нээгдсэн.', 'INSUFFICIENT_EVIDENCE', 10],
    ['2026.09.07-ны УИХ-ын хуралдаан 87 гишүүний ирцтэй нээгдсэн.', 'INSUFFICIENT_EVIDENCE', 10],
    ['2026.09.07-ны УИХ-ын хуралдаан 87 гишүүний ирцтэй өндөрлөсөн.', 'SUPPORTED', 9],
    ['2026.09.07-ны хуралдаанд М.Мандхай ХАА-гаас гаралтай бүтээгдэхүүний экспортыг 715 сая долларт хүргэх зорилт дурдсан.', 'SUPPORTED', 134],
    ['2026.09.07-ны хуралдаанд М.Мандхай ХАА-гаас гаралтай бүтээгдэхүүний экспортыг 715 сая долларт хүрсэн гэж хэлсэн.', 'INSUFFICIENT_EVIDENCE', 134],
    ['2026.09.07-ны байдлаар хөдөө аж ахуйн бүтээгдэхүүний экспорт 715 сая ам.долларт хүрсэн.', 'INSUFFICIENT_EVIDENCE', 134],
    ['2026.09.07-ны хуралдаанд С.Бямбацогт эхний 7 сарын экспорт 12 тэрбум ам.долларт хүрсэн гэж хэлсэн.', 'SUPPORTED', 10],
    ['2026.09.07-ны хуралдаанд С.Бямбацогт эхний 8 сарын экспорт 12 тэрбум ам.долларт хүрсэн гэж хэлсэн.', 'CONTRADICTED', 10],
    ['Монгол Улсын 2026 оны эхний 8 сарын экспорт 14.4 тэрбум ам.доллар байсан.', 'SUPPORTED', 39],
  ] as const;
  const stream = async (text: string) => {
    const response = await post(`${app.url}/api/check/stream`, {
      ...request(crypto.randomUUID(), text, 'live'),
      extractClaims: false,
    });
    assert.equal(response.status, 200);
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  };
  try {
    for (const [text, verdict, page] of cases) {
      const events = await stream(text);
      assert.deepEqual(events.map(event => event.type), ['provisional', 'result'], text);
      assert.equal(events[1].result.verdict, verdict, text);
      assert.equal(events[1].result.modelInfo.provider, 'official-record');
      assert.ok(events[1].result.evidence[0].url.endsWith(`#page=${page}`));
    }
    const minutes = 'https://parliament.mn/uploads/richtext/pdfs/647dd436e2434e4a8a9dd8ab54daa83f.pdf#page=10';
    const afternoon = 'https://old.parliament.mn/nn/78017/';
    for (const [text, verdict, sources, reason] of [
      ['2026.09.07-ны 10:02 цагт С.Бямбацогт 81/126 буюу 64.3 хувийн ирц танилцуулсан уу?', 'SUPPORTED', [minutes], /10:02.*С.Бямбацогт.*126.*81.*64\.3/],
      ['2026.09.07-ны 14:00 цагийн хуралдаан 68.3 хувийн ирцтэй нээгдсэн үү?', 'SUPPORTED', [afternoon], /14:00.*68\.3/],
      ['2026.09.07-ны 14:00 цагийн хуралдаан хэдэн гишүүнтэй нээгдсэн бэ?', 'INSUFFICIENT_EVIDENCE', [afternoon], /тоог.*тогтоох боломжгүй/],
      ['2026 оны 9 сарын 7-ны хуралдаан хэдэн гишүүнтэй нээгдсэн бэ?', 'INSUFFICIENT_EVIDENCE', [minutes, afternoon], /10:02.*14:00/],
      ['iSee.mn 2026 оны 9 дүгээр сарын 7-ны өглөөний нээлт 61 хувийн ирцтэй эхэлсэн гэжээ. Албан ёсны тэмдэглэл юу гэж байна вэ?', 'MIXED_OR_MISLEADING', ['https://isee.mn/n/94829', minutes], /iSee.mn.*10:00.*61.*10:02.*64\.3/],
    ] as const) {
      const events = await stream(text);
      assert.deepEqual(events.map(event => event.type), ['provisional', 'result']);
      const result = events[1].result;
      assert.equal(result.verdict, verdict);
      assert.match(result.conciseReasonMn, reason);
      assert.deepEqual(result.evidence.map((item: {url: string}) => item.url), sources);
      if (verdict === 'MIXED_OR_MISLEADING') {
        assert.deepEqual(result.evidence.map((item: {publisher: string}) => item.publisher), ['iSee.mn', 'Монгол Улсын Их Хурал']);
        assert.match(result.evidence[0].excerpt, /нийтлэлийн оршил/);
      }
    }
    for (const text of [
      '2026.09.08-ны УИХ-ын хуралдаан 81 гишүүний ирцтэй нээгдсэн.',
      'Монгол Улсын 2026 оны эхний долоон сарын экспорт хэд байсан бэ?',
    ]) {
      const events = await stream(text);
      assert.equal(events[1].result.status, 'grounded');
      assert.equal(events[1].result.verdict, 'INSUFFICIENT_EVIDENCE');
      assert.deepEqual(events[1].result.evidence, []);
    }
    const unrelated = await stream('Монгол Улс 1961 онд НҮБ-д элссэн.');
    assert.equal(unrelated.at(-1).code, 'LIVE_NOT_CONFIGURED');
    assert.equal(unrelated[1].result.status, 'unavailable');
    assert.deepEqual(unrelated[1].result.evidence, []);
  } finally {
    await app.close();
  }
});
test('typed target-versus-actual research retains only indexed context on provider quota failure', async () => {
  let calls = 0;
  const app = await start({ GEMINI_API_KEY: 'test', AI_PROVIDER: 'gemini' }, {
    async check() {
      calls++;
      throw new ApiError(429, 'PROVIDER_RATE_LIMIT', 'Quota reached');
    },
  });
  try {
    const text = '2026.09.07-ны байдлаар хөдөө аж ахуйн бүтээгдэхүүний экспорт үнэхээр 715 сая ам.долларт хүрсэн үү?';
    const response = await post(app.url + '/api/check/stream', { ...request('quota', text, 'live'), extractClaims: false });
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(calls, 1);
    assert.equal(events[2].code, 'PROVIDER_RATE_LIMIT');
    const result = events[1].result;
    assert.equal(result.status, 'unavailable');
    assert.equal(result.modelInfo.model, 'none');
    assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
    const sourceId = 'https://parliament.mn/uploads/richtext/pdfs/647dd436e2434e4a8a9dd8ab54daa83f.pdf#page=134';
    assert.deepEqual(result.evidence.map((item: {id: string; url: string; stance: string}) => [item.id, item.url, item.stance]), [[sourceId, sourceId, 'context']]);
  } finally {
    await app.close();
  }
});
test('API auth and rate limits execute before provider work', async () => {
  const app = await start({ TOL_API_TOKEN: 'secret', MAX_REQUESTS_PER_MINUTE: '1' });
  try {
    assert.equal((await post(`${app.url}/api/check`, request())).status, 401);
    const headers = { Authorization: 'Bearer secret' };
    assert.equal((await post(`${app.url}/api/check`, request(), headers)).status, 200);
    const limited = await post(`${app.url}/api/check`, request('2'), headers);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('Retry-After'), '60');
  } finally {
    await app.close();
  }
});
test('audio WS refuses absent access token before it can create a provider connection', async () => {
  const app = await start({ TOL_API_TOKEN: 'required' });
  try {
    const socket = new WebSocket(app.url.replace('http:', 'ws:') + '/api/audio');
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'start', language: 'mn' }));
    const [message] = await once(socket, 'message');
    assert.equal(JSON.parse(message.toString()).code, 'UNAUTHORIZED');
    socket.terminate();
  } finally {
    await app.close();
  }
});
test('audio WS reports missing backend key explicitly after a valid start', async () => {
  const app = await start();
  try {
    const socket = new WebSocket(app.url.replace('http:', 'ws:') + '/api/audio');
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'start', language: 'mn' }));
    const [message] = await once(socket, 'message');
    assert.equal(JSON.parse(message.toString()).code, 'LIVE_NOT_CONFIGURED');
    socket.terminate();
  } finally {
    await app.close();
  }
});
