import { createServer, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  CheckRequestSchema,
  TranslationRequestSchema,
  TranslationResponseSchema,
  type CheckEvent,
  type CheckResponse,
  type TranslationRequest,
} from '../../../packages/contracts/src/index.js';
import { createClaim, insufficientResult, provisionalResult, unavailableResult } from '../../../packages/factcheck-core/src/index.js';
import { dedupeKey } from '../../../packages/mongolian-nlp/src/index.js';
import { demoResult } from '../../../packages/test-fixtures/src/index.js';
import { loadConfig, providerKey, sttKey, sttProvider, type Config } from './config.js';
import { localSpeechHealth, transcribeWav } from './providers/local-speech.js';
import { transcribeGeminiWav } from './providers/gemini-speech.js';
import { OpenAIEvidenceProvider, type EvidenceProvider } from './providers/openai.js';
import { GeminiEvidenceProvider, translateText } from './providers/gemini.js';
import { attachAudioProxy } from './providers/realtime.js';
import { EvidenceSlots } from './providers/resilience.js';
import { checkOpeningRecord, checkParliamentRecord, resolveOpeningQuery, resolveRecordQuestion } from './providers/parliament-records.js';
import { extensionOrigin, localRequest, studioRequest, LocalPairing } from './security/local.js';
import {
  ApiError,
  authorized,
  originAllowed,
  readJson,
  requestToken,
  SessionDeduper,
  WindowLimiter,
} from './security/guards.js';

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
type Translator = (
  text: string,
  language: TranslationRequest['language'],
  signal: AbortSignal,
) => Promise<string | null>;
export function createApp(
  config: Config = loadConfig(),
  provider: EvidenceProvider = config.AI_PROVIDER === 'gemini'
    ? new GeminiEvidenceProvider(config)
    : new OpenAIEvidenceProvider(config),
  translator: Translator = (text, language, signal) =>
    translateText(config, text, language, signal),
) {
  const pairing = new LocalPairing(config);
  const evidenceSlots = new EvidenceSlots();
  const pairingReady = pairing.restore();
  const inFlightOrigins = new Map<AbortController, string>();
  const audioOrigins = new WeakMap<object, string>();
  const limiter = new WindowLimiter(config.MAX_REQUESTS_PER_MINUTE),
    audioLimiter = new WindowLimiter(60),
    translationLimiter = new WindowLimiter(Math.min(120, config.MAX_REQUESTS_PER_MINUTE * 4)),
    deduper = new SessionDeduper();
  const capabilities = async () => {
    const local = sttProvider(config) === 'local' ? await localSpeechHealth(config) : undefined;
    return ({
    provider: config.AI_PROVIDER,
    liveConfigured: Boolean(providerKey(config)?.trim()),
    audioProvider: sttProvider(config),
    continuationContext: true,
    exampleMode: config.NODE_ENV === 'test',
    audioConfigured: local ? local.ready : Boolean(sttKey(config)?.trim()),
    audioDevice: local?.device,
    audioError: local?.error,
    translationConfigured: Boolean(config.GEMINI_API_KEY?.trim()),
    evidenceModel: config.AI_PROVIDER === 'gemini' ? config.GEMINI_MODEL : config.OPENAI_MODEL,
    audioModel:
      local ? local.model ?? 'local-mongolian' : sttProvider(config) === 'chimege'
        ? 'chimege-v1.2'
        : sttProvider(config) === 'gemini'
          ? config.GEMINI_TRANSCRIBE_MODEL
          : config.OPENAI_TRANSCRIBE_MODEL,
    });
  };
  const metrics = {
    requests: 0,
    completed: 0,
    errors: 0,
    skipped: 0,
    liveRequests: 0,
    demoRequests: 0,
  };
  const root = config.TOL_DEMO_ROOT
    ? resolve(config.TOL_DEMO_ROOT)
    : resolve(process.cwd(), 'dist', 'demo');
  const server = createServer(async (req, res) => {
    const requestId = crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Permissions-Policy', 'microphone=(self),camera=(),display-capture=(self)');
    const pendingReservations = new Set<string>();
    let streaming = false;
    const controller = new AbortController();
    req.on('aborted', () => controller.abort());
    res.on('close', () => {
      inFlightOrigins.delete(controller);
      if (!res.writableEnded) controller.abort();
    });
    const emit = (event: CheckEvent) => {
      if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    try {
      await pairingReady;
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pairingRequest =
        url.pathname === '/api/pair' &&
        localRequest(req, config) &&
        !!req.headers.origin &&
        extensionOrigin.test(req.headers.origin);
      if (pairingRequest) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin!);
        res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Methods': 'POST,OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          });
          res.end();
          return;
        }
        if (req.method !== 'POST') throw new ApiError(405, 'METHOD', 'Холбох хүсэлт POST байна.');
        const body = z
          .object({ code: z.string().regex(/^\d{6}$/) })
          .strict()
          .parse(await readJson(req));
        json(res, 200, await pairing.pair(req.headers.origin!, body.code));
        return;
      }
      if (!originAllowed(req.headers.origin, config))
        throw new ApiError(403, 'ORIGIN_DENIED', 'Энэ хуудасны хандалтыг зөвшөөрөөгүй байна.');
      if (req.headers.origin) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type,Authorization',
          'Access-Control-Max-Age': '600',
        });
        res.end();
        return;
      }
      if (url.pathname === '/api/local/bootstrap' && req.method === 'GET') {
        if (!studioRequest(req, config))
          throw new ApiError(403, 'LOCAL_ONLY', 'Энэ тохиргоо зөвхөн локал студид харагдана.');
        json(res, 200, { ...pairing.bootstrap(), ...(await capabilities()) });
        return;
      }
      if (url.pathname === '/api/health' && req.method === 'GET') {
        json(res, 200, {
          ok: true,
          schemaVersion: '1',
          ...(await capabilities()),
          sourceTitleContext: true,
          mongolianAudioVerified: false,
        });
        return;
      }
      if (url.pathname === '/readyz' && req.method === 'GET') {
        const ready = sttProvider(config) === 'local' ? (await localSpeechHealth(config)).ready : Boolean(sttKey(config)?.trim());
        const configured = ready && Boolean(providerKey(config)?.trim());
        json(res, configured ? 200 : 503, {ready: configured});
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (!authorized(requestToken(req), config))
          throw new ApiError(401, 'UNAUTHORIZED', 'Серверийн хандалтын эрх шаардлагатай.');
        const scope = req.socket.remoteAddress ?? 'unknown';
        if (url.pathname === '/api/transcribe' && req.method === 'POST') {
          if (!audioLimiter.take(scope)) throw new ApiError(429, 'RATE_LIMIT', 'Түр хүлээнэ үү.');
          if (req.headers['content-type'] !== 'audio/wav') throw new ApiError(415, 'AUDIO_FORMAT', 'audio/wav шаардлагатай.');
          const parts: Buffer[] = [];
          let size = 0;
          for await (const part of req) {
            size += part.length;
            if (size > 480128) throw new ApiError(413, 'AUDIO_LIMIT', '15 секундээс богино WAV шаардлагатай.');
            parts.push(Buffer.from(part));
          }
          const started = performance.now();
          const text = await (sttProvider(config) === 'gemini' ? transcribeGeminiWav : transcribeWav)(config, Buffer.concat(parts), controller.signal);
          json(res, 200, {text, durationMs: Math.round(performance.now() - started)});
          return;
        }
        if (url.pathname === '/api/cloud/bootstrap' && req.method === 'GET') {
          json(res, 200, {...(await capabilities()), cloud: config.NODE_ENV === 'production'});
          return;
        }
        if (url.pathname === '/api/translate' && req.method === 'POST') {
          if (!translationLimiter.take(scope)) {
            res.setHeader('Retry-After', '60');
            throw new ApiError(
              429,
              'RATE_LIMIT',
              'Орчуулга түр ачаалалтай байна. Түр хүлээгээд дахин оролдоно уу.',
            );
          }
          const request = TranslationRequestSchema.parse(await readJson(req));
          if (req.headers.origin) inFlightOrigins.set(controller, req.headers.origin);
          const started = performance.now();
          // Mongolian speech is already in the target language and needs no duplicate text.
          const translation =
            request.language === 'mn'
              ? null
              : await translator(request.text, request.language, controller.signal);
          if (controller.signal.aborted)
            throw new ApiError(499, 'CANCELLED', 'Орчуулгыг цуцаллаа.');
          const result = TranslationResponseSchema.safeParse({
            translation,
            durationMs: Math.round(performance.now() - started),
          });
          if (!result.success)
            throw new ApiError(
              502,
              'TRANSLATION_RESPONSE',
              'Орчуулгын хариу шаардлага хангахгүй байна.',
            );
          json(res, 200, result.data);
          return;
        }
        if (url.pathname === '/api/local/pairings' && req.method === 'DELETE') {
          if (!studioRequest(req, config))
            throw new ApiError(403, 'LOCAL_ONLY', 'Зөвхөн локал студиос холболт салгана.');
          const revoked = await pairing.revoke();
          for (const [pending, origin] of inFlightOrigins)
            if (revoked.includes(origin)) pending.abort();
          for (const client of audio.clients)
            if (revoked.includes(audioOrigins.get(client) || ''))
              client.close(1008, 'Pairing revoked');
          json(res, 200, { deleted: true });
          return;
        }
        if (url.pathname === '/api/diagnostics' && req.method === 'GET') {
          json(res, 200, {
            ...metrics,
            retainedHashes: deduper.size,
            contentLogged: false,
            audioStored: false,
          });
          return;
        }
        if (url.pathname.startsWith('/api/session/') && req.method === 'DELETE') {
          const sessionId = decodeURIComponent(url.pathname.slice('/api/session/'.length));
          if (sessionId.length > 100)
            throw new ApiError(400, 'SESSION_ID', 'Session id хэт урт байна.');
          deduper.clear(scope, sessionId);
          json(res, 200, { deleted: true });
          return;
        }
        if (
          (url.pathname === '/api/check' || url.pathname === '/api/check/stream') &&
          req.method === 'POST'
        ) {
          if (!limiter.take(scope)) {
            res.setHeader('Retry-After', '60');
            throw new ApiError(429, 'RATE_LIMIT', 'Түр хүлээгээд дахин шалгана уу.');
          }
          metrics.requests++;
          if (req.headers.origin) inFlightOrigins.set(controller, req.headers.origin);
          const request = CheckRequestSchema.parse(await readJson(req));
          if (request.mode === 'demo' && config.NODE_ENV !== 'test')
            throw new ApiError(400, 'DEMO_DISABLED', 'Бодит бичлэг ашиглана уу.');
          const started = performance.now();
          if (url.pathname.endsWith('/stream')) {
            streaming = true;
            res.writeHead(200, {
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'X-Accel-Buffering': 'no',
            });
            res.flushHeaders();
          }
          const typed = request.mode === 'live' && request.extractClaims === false;
          const query = typed ? resolveRecordQuestion(request.text) : undefined;
          const opening = request.mode === 'live' && !request.extractClaims
            ? resolveOpeningQuery(request.text, query?.outcome === 'missing' ? undefined : query?.proposition)
            : undefined;
          const single = createClaim(request, Boolean(query || opening));
          let indexed: ReturnType<typeof checkParliamentRecord>;
          if (request.mode === 'live' && !request.extractClaims && single) {
            if (opening) {
              indexed = checkOpeningRecord(single, opening);
            } else if (query?.outcome === 'missing') {
              indexed = insufficientResult(single, 'Шалгасан баримтын санд энэ хугацааны мэдээлэл алга.');
              indexed.modelInfo = { provider: 'official-record', model: 'none', promptVersion: 'official-record-v1' };
            } else {
              indexed = checkParliamentRecord(query ? { ...single, originalText: query.proposition } : single);
              if (query && indexed) single.normalizedClaim = query.proposition;
            }
          }
          const extract =
            streaming &&
            request.mode === 'live' &&
            !indexed &&
            (request.extractClaims || (request.extractClaims === false && !single)) &&
            Boolean(provider.extract);
          const claims =
            extract && provider.extract
              ? await provider.extract(request, controller.signal)
              : single
                ? [single]
                : [];
          controller.signal.throwIfAborted();
          const precedingTurns =
            extract && claims.some(({ originalText }) => originalText !== request.text)
              ? [...(request.precedingTurns ?? []), request.text]
              : request.precedingTurns;
          const speechContext = { precedingTurns, sourceTitle: request.sourceTitle };
          const checks = claims.flatMap((claim) => {
            const reservation = deduper.reserve(
              scope,
              request.sessionId,
              `${request.mode}|${dedupeKey(claim.originalText, request.cutoffDate, speechContext)}`,
            );
            if (!reservation) return [];
            pendingReservations.add(reservation);
            return [{ claim, reservation }];
          });
          if (!checks.length) {
            metrics.skipped++;
            const reason = claims.length ? 'duplicate' : 'not-check-worthy';
            if (streaming) {
              emit({ type: 'skipped', reason });
              res.end();
            } else json(res, 200, { skipped: true, reason } satisfies CheckResponse);
            return;
          }
          if (streaming)
            for (const { claim } of checks)
              emit({
                type: 'provisional',
                claim,
                result: provisionalResult(claim, request.mode === 'demo'),
              });
          const outcomes = await Promise.allSettled(
            checks.map(async ({ claim, reservation }) => {
              if (request.mode === 'demo') metrics.demoRequests++;
              else metrics.liveRequests++;
              let result;
              try {
                if (indexed && !(query?.outcome === 'research' && providerKey(config))) result = indexed;
                else if (request.mode === 'demo') result = demoResult(claim);
                else result = await evidenceSlots.run(controller.signal, () => provider.check(claim, controller.signal, speechContext));
              } catch (error) {
                if (streaming && !controller.signal.aborted) {
                  const reason = error instanceof ApiError ? error.message : 'Эх сурвалжийн шалгалт амжилтгүй. Дахин оролдоно уу.';
                  const unavailable = unavailableResult(claim, reason);
                  if (indexed && error instanceof ApiError && error.code === 'PROVIDER_RATE_LIMIT')
                    unavailable.evidence = indexed.evidence.map(item => ({ ...item, stance: 'context' }));
                  emit({ type: 'result', claim, result: unavailable });
                }
                throw error;
              }
              result.durationMs = Math.round(performance.now() - started);
              pendingReservations.delete(reservation);
              metrics.completed++;
              if (streaming) emit({ type: 'result', claim, result });
              return { claim, result };
            }),
          );
          const failure = outcomes.find((outcome) => outcome.status === 'rejected');
          if (failure?.status === 'rejected') throw failure.reason;
          if (streaming) res.end();
          else if (outcomes[0]?.status === 'fulfilled')
            json(res, 200, outcomes[0].value satisfies CheckResponse);
          return;
        }
        throw new ApiError(404, 'NOT_FOUND', 'Зам олдсонгүй.');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD')
        throw new ApiError(405, 'METHOD', 'Энэ үйлдлийг дэмжихгүй.');
      const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
        path = resolve(root, `.${relative}`);
      if (path !== root && !path.startsWith(`${root}${sep}`))
        throw new ApiError(403, 'PATH', 'Хандалт хориглосон.');
      const mime: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.ttf': 'font/ttf',
        '.txt': 'text/plain; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.glb': 'model/gltf-binary',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.webm': 'video/webm',
        '.mp4': 'video/mp4',
        '.wav': 'audio/wav',
      };
      if (!mime[extname(path)]) throw new ApiError(404, 'NOT_FOUND', 'Файл олдсонгүй.');
      let contents: Buffer;
      try {
        contents = await readFile(path);
      } catch {
        throw new ApiError(404, 'BUILD_REQUIRED', 'Демо харахын өмнө npm run build ажиллуулна уу.');
      }
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      );
      res.writeHead(200, {
        'Content-Type': mime[extname(path)],
        'Content-Length': contents.length,
      });
      res.end(req.method === 'HEAD' ? undefined : contents);
    } catch (error) {
      for (const reservation of pendingReservations) deduper.release(reservation);
      metrics.errors++;
      const safe =
        error instanceof ApiError
          ? error
          : error instanceof z.ZodError
            ? new ApiError(400, 'VALIDATION', 'Хүсэлтийн талбаруудыг шалгана уу.')
            : new ApiError(500, 'INTERNAL', 'Серверийн алдаа гарлаа.');
      if (!res.destroyed) {
        if (streaming) {
          emit({ type: 'error', code: safe.code, message: safe.message });
          res.end();
        } else
          json(res, safe.status, { error: { code: safe.code, message: safe.message }, requestId });
      }
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 40000;
  const audio = attachAudioProxy(server, config);
  audio.on('connection', (client, req) => {
    audioOrigins.set(client, req.headers.origin || '');
  });
  const close = () =>
    new Promise<void>((resolveClose, reject) => {
      for (const ws of audio.clients) ws.terminate();
      audio.close();
      server.close((error) => (error ? reject(error) : resolveClose()));
      server.closeIdleConnections();
    });
  return { server, close, metrics };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = loadConfig(),
    app = createApp(config);
  app.server.listen(config.PORT, config.HOST, () =>
    console.log(
      JSON.stringify({
        event: 'ready',
        address: `http://${config.HOST}:${config.PORT}`,
        demo: config.NODE_ENV === 'test',
        provider: config.AI_PROVIDER,
        liveConfigured: Boolean(providerKey(config)),
      }),
    ),
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      void app.close().then(() => process.exit(0));
    });
}
