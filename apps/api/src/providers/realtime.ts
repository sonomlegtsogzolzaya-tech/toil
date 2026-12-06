import type { Server } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import {
  AudioStartSchema,
  type TranscriptEvent,
} from '../../../../packages/contracts/src/index.js';
import { glossary } from '../../../../packages/mongolian-nlp/src/index.js';
import { sttKey, sttProvider, type Config } from '../config.js';
import { authorized, originAllowed, WindowLimiter } from '../security/guards.js';
import { GeminiAudioTurns } from './gemini-audio.js';
import { ChimegeAudioTurns } from './chimege.js';
import { localSpeechHealth, transcribeLocal } from './local-speech.js';
import { createSpeakerWorker } from './speakers.js';

function openProvider(key: string, provider: 'gemini' | 'openai'): WebSocket {
  const options = {
    maxPayload: 512000,
    handshakeTimeout: 10000,
    perMessageDeflate: false,
  };
  if (provider === 'gemini')
    return new WebSocket(
      `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`,
      options,
    );
  return new WebSocket('wss://api.openai.com/v1/realtime?intent=transcription', {
    ...options,
    headers: { Authorization: `Bearer ${key}` },
  });
}

export function attachAudioProxy(
  server: Server,
  config: Config,
  connectUpstream: (key: string, provider: 'gemini' | 'openai') => WebSocket = openProvider,
  fetcher: typeof fetch = fetch,
) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 48000, perMessageDeflate: false });
  const connections = new Map<string, number>(),
    starts = new WindowLimiter(6);
  server.on('upgrade', (req, socket, head) => {
    const address = req.socket.remoteAddress ?? 'unknown';
    if (
      req.url !== '/api/audio' ||
      !originAllowed(req.headers.origin, config) ||
      wss.clients.size >= 16 ||
      (connections.get(address) ?? 0) >= 2 ||
      !starts.take(address)
    ) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      connections.set(address, (connections.get(address) ?? 0) + 1);
      client.once('close', () => {
        const remaining = (connections.get(address) ?? 1) - 1;
        if (remaining <= 0) connections.delete(address);
        else connections.set(address, remaining);
      });
      wss.emit('connection', client, req);
    });
  });
  const speakers =
    ['chimege', 'local'].includes(sttProvider(config)) && config.SPEAKER_GROUPING
      ? createSpeakerWorker()
      : undefined;
  wss.once('close', () => speakers?.close());
  wss.on('connection', (client) => {
    let upstream: WebSocket | undefined,
      started = false,
      ready = false,
      ended = false,
      finishOnLimit = false,
      limitReached = false,
      segmentBytes = 0,
      totalBytes = 0;
    let gemini: GeminiAudioTurns | undefined;
    let chimege: ChimegeAudioTurns | undefined;
    const speechProvider = sttProvider(config);
    const providerLimitMinutes =
      speechProvider === 'gemini' ? 10 : speechProvider === 'openai' ? 60 : 180;
    let finalizationDeadline: ReturnType<typeof setTimeout> | undefined;
    const began = Date.now(),
      previous = new Map<string, { previousItemId?: string; segmentId?: string }>();
    const unacknowledgedSegments: (string | undefined)[] = [];
    const send = (event: TranscriptEvent) => {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 256000)
        client.send(JSON.stringify(event));
    };
    const stop = () => {
      if (ended) return;
      ended = true;
      clearTimeout(handshake);
      clearTimeout(lifetime);
      clearTimeout(finalizationDeadline);
      clearInterval(heartbeat);
      gemini?.close();
      chimege?.close();
      upstream?.close();
      previous.clear();
      unacknowledgedSegments.length = 0;
      if (client.readyState === WebSocket.OPEN) client.close(1000);
    };
    const fail = (code: string, message: string) => {
      send({ type: 'error', code, message });
      stop();
    };
    const handshake = setTimeout(
      () => fail('AUDIO_TIMEOUT', 'Аудио үйлчилгээ хугацаандаа холбогдсонгүй.'),
      12000,
    );
    const lifetime = setTimeout(
      () => {
        if (!finishOnLimit) {
          fail('SESSION_LIMIT', 'Сонсох хугацааны хязгаар дууслаа. Дахин эхлүүлнэ үү.');
          return;
        }
        // Accept a last commit for audio already received, then let pending speech results drain.
        limitReached = true;
        send({ type: 'session.ending' });
        finalizationDeadline = setTimeout(
          () => fail('SESSION_LIMIT', 'Сүүлийн ярианы бичвэр хугацаандаа ирсэнгүй.'),
          65000,
        );
      },
      Math.min(config.MAX_AUDIO_MINUTES, providerLimitMinutes) * 60000,
    );
    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) {
        client.terminate();
        stop();
        return;
      }
      alive = false;
      client.ping();
    }, 30000);
    client.on('pong', () => {
      alive = true;
    });
    client.on('message', (data, binary) => {
      if (ended) return;
      if (binary) {
        if (limitReached) return;
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (!ready || (!chimege && (!upstream || upstream.readyState !== WebSocket.OPEN))) {
          fail('AUDIO_NOT_READY', 'Сонсох холболт бэлэн болоогүй байна.');
          return;
        }
        if (!bytes.length || bytes.length % 2 || bytes.length > 48000) {
          fail('AUDIO_FORMAT', '24 kHz mono PCM16 аудио шаардлагатай.');
          return;
        }
        totalBytes += bytes.length;
        segmentBytes += bytes.length;
        if (totalBytes > 48000 * ((Date.now() - began) / 1000 + 3) || segmentBytes > 48000 * 30) {
          fail('AUDIO_LIMIT', 'Аудионы хурд эсвэл өгүүлбэрийн урт хэтэрлээ.');
          return;
        }
        if (upstream && upstream.bufferedAmount > 256000) {
          fail('AUDIO_BACKPRESSURE', 'Сүлжээ удаан байна. Сонсохыг дахин эхлүүлнэ үү.');
          return;
        }
        if (chimege) chimege.append(bytes);
        else if (gemini) gemini.append(bytes);
        else
          upstream!.send(
            JSON.stringify({ type: 'input_audio_buffer.append', audio: bytes.toString('base64') }),
          );
        return;
      }
      let event: unknown;
      try {
        event = JSON.parse(data.toString());
      } catch {
        fail('AUDIO_JSON', 'Аудио хүсэлтийн бүтэц алдаатай.');
        return;
      }
      if (
        !event ||
        typeof event !== 'object' ||
        Array.isArray(event) ||
        typeof (event as { type?: unknown }).type !== 'string'
      ) {
        fail('AUDIO_CONTROL', 'Аудио командын бүтэц алдаатай.');
        return;
      }
      if (!started) {
        const parsed = AudioStartSchema.safeParse(event);
        if (!parsed.success || !authorized(parsed.data.token, config)) {
          fail('UNAUTHORIZED', 'Серверийн хандалтын эрхийг шалгана уу.');
          return;
        }
        if (speechProvider === 'local') {
          if (parsed.data.language === 'en') {
            fail('UNSUPPORTED_LANGUAGE', 'Локал модель Монгол ярианд зориулагдсан.');
            return;
          }
          started = true;
          void localSpeechHealth(config, fetcher).then((health) => {
            if (ended) return;
            if (!health.ready) {
              fail('LIVE_NOT_CONFIGURED', 'Локал дуу танигч бэлэн биш. Speech сервер болон моделийг шалгана уу.');
              return;
            }
            chimege = new ChimegeAudioTurns(config, send, fail, fetcher, speakers?.embed, transcribeLocal);
            ready = true;
            clearTimeout(handshake);
            send({ type: 'ready', gracefulLimit: true });
          });
          return;
        }
        const key = sttKey(config);
        if (!key) {
          fail('LIVE_NOT_CONFIGURED', 'Серверт аудио үйлчилгээний түлхүүр тохируулаагүй байна.');
          return;
        }
        if (speechProvider === 'chimege' && parsed.data.language !== 'mn') {
          fail(
            'UNSUPPORTED_LANGUAGE',
            'Чимэгэ нь Монгол ярианд зориулагдсан. Монгол хэл сонгох эсвэл Gemini ашиглана уу.',
          );
          return;
        }
        started = true;
        if (speechProvider === 'chimege') {
          chimege = new ChimegeAudioTurns(config, send, fail, fetcher, speakers?.embed);
          ready = true;
          clearTimeout(handshake);
          send({ type: 'ready', gracefulLimit: true });
          return;
        }
        try {
          upstream = connectUpstream(key, speechProvider);
        } catch {
          fail('AUDIO_CONNECTION', 'Аудио үйлчилгээтэй холбогдож чадсангүй.');
          return;
        }
        if (speechProvider === 'gemini')
          gemini = new GeminiAudioTurns(
            (event) => {
              if (ended) return;
              if (
                !upstream ||
                upstream.readyState !== WebSocket.OPEN ||
                upstream.bufferedAmount > 256000
              ) {
                fail('AUDIO_BACKPRESSURE', 'Сүлжээ удаан байна. Сонсохыг дахин эхлүүлнэ үү.');
                return;
              }
              upstream.send(JSON.stringify(event));
            },
            send,
            fail,
          );
        upstream.on('open', () => {
          if (ended) return;
          if (speechProvider === 'gemini') {
            upstream!.send(
              JSON.stringify({
                setup: {
                  model: `models/${config.GEMINI_TRANSCRIBE_MODEL}`,
                  generationConfig: { responseModalities: ['TEXT'] },
                  realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
                  inputAudioTranscription: {
                    languageCodes:
                      parsed.data.language === 'auto'
                        ? []
                        : [parsed.data.language === 'mn' ? 'mn-MN' : 'en-US'],
                    ...(parsed.data.language === 'mn' ? { customVocabulary: Object.keys(glossary).slice(0, 100) } : {}),
                    mode: 'VERBATIM',
                  },
                },
              }),
            );
            return;
          }
          const languages = parsed.data.language === 'auto' ? ['mn', 'en'] : [parsed.data.language];
          upstream!.send(
            JSON.stringify({
              type: 'session.update',
              session: {
                type: 'transcription',
                audio: {
                  input: {
                    format: { type: 'audio/pcm', rate: 24000 },
                    transcription: {
                      model: config.OPENAI_TRANSCRIBE_MODEL,
                      languages,
                      prompt:
                        'Монгол болон англи хэл хосолсон мэдээ, ярилцлага. Дараах нэр томьёо нь зөвхөн боломжит сэдвийн түлхүүр; сонсогдоогүй үг нэмж болохгүй.',
                      keywords: Object.keys(glossary),
                    },
                    turn_detection: null,
                  },
                },
              },
            }),
          );
        });
        upstream.on('message', (raw) => {
          if (ended) return;
          let provider: Record<string, unknown>;
          try {
            const parsedProvider = JSON.parse(raw.toString());
            if (
              !parsedProvider ||
              typeof parsedProvider !== 'object' ||
              Array.isArray(parsedProvider)
            )
              throw new Error('Invalid provider message');
            provider = parsedProvider;
          } catch {
            fail('AUDIO_PROVIDER_JSON', 'Аудио үйлчилгээний хариу алдаатай.');
            return;
          }
          if (gemini) {
            if (provider.error) {
              // Never forward provider errors or close reasons: they may contain the key or speech.
              fail(
                'AUDIO_PROVIDER_ERROR',
                'Gemini дуу таних хүсэлтийг хүлээн авсангүй. Серверийн түлхүүр, model эрх болон quota-г шалгана уу.',
              );
            } else if (provider.goAway) {
              fail('AUDIO_SESSION_END', 'Gemini сонсох сессийг дуусгаж байна. Дахин эхлүүлнэ үү.');
            } else if (provider.setupComplete && typeof provider.setupComplete === 'object') {
              if (!ready) {
                ready = true;
                clearTimeout(handshake);
                send({ type: 'ready' });
              }
            } else if (
              provider.serverContent &&
              typeof provider.serverContent === 'object' &&
              !Array.isArray(provider.serverContent)
            ) {
              gemini.handle(provider.serverContent as Record<string, unknown>);
            }
            return;
          }
          if (provider.type === 'session.updated') {
            ready = true;
            clearTimeout(handshake);
            send({ type: 'ready' });
          } else if (
            provider.type === 'input_audio_buffer.committed' &&
            typeof provider.item_id === 'string'
          ) {
            if (previous.size >= 256) {
              const first = previous.keys().next().value;
              if (first) previous.delete(first);
            }
            previous.set(provider.item_id, {
              previousItemId:
                typeof provider.previous_item_id === 'string'
                  ? provider.previous_item_id
                  : undefined,
              segmentId: unacknowledgedSegments.shift(),
            });
          } else if (
            provider.type === 'conversation.item.input_audio_transcription.delta' &&
            typeof provider.item_id === 'string' &&
            typeof provider.delta === 'string'
          )
            send({
              type: 'transcript.delta',
              itemId: provider.item_id,
              segmentId: previous.get(provider.item_id)?.segmentId,
              delta: provider.delta.slice(0, 4000),
            });
          else if (
            provider.type === 'conversation.item.input_audio_transcription.completed' &&
            typeof provider.item_id === 'string' &&
            typeof provider.transcript === 'string'
          ) {
            const turn = previous.get(provider.item_id);
            if (provider.transcript.trim()) {
              send({
                type: 'transcript.final',
                itemId: provider.item_id,
                segmentId: turn?.segmentId,
                text: provider.transcript.slice(0, 4000),
                previousItemId: turn?.previousItemId,
                speakerLabel: 'Тодорхойгүй',
                speakerConfidence: 0,
              });
            } else {
              send({
                type: 'transcript.skipped',
                itemId: provider.item_id,
                segmentId: turn?.segmentId,
              });
            }
            previous.delete(provider.item_id);
          } else if (
            provider.type === 'error' ||
            provider.type === 'conversation.item.input_audio_transcription.failed'
          ) {
            // Never reflect upstream messages: they can contain user speech or configuration.
            const error = provider.error as { code?: string } | undefined;
            const language = typeof error?.code === 'string' && /language/.test(error.code);
            fail(
              language ? 'UNSUPPORTED_LANGUAGE' : 'AUDIO_PROVIDER_ERROR',
              language
                ? 'Үйлчилгээ Монгол хэлний тохиргоог хүлээн авсангүй. Хэлийг автоматаар солихгүй.'
                : 'Аудио үйлчилгээ хүсэлтийг хүлээн авсангүй. Серверийн тохиргоо, model эрх, хэлний дэмжлэгийг шалгана уу.',
            );
          }
        });
        upstream.on('error', () =>
          fail('AUDIO_CONNECTION', 'Аудио үйлчилгээтэй холбогдож чадсангүй.'),
        );
        upstream.on('close', () => {
          if (!ended) fail('AUDIO_DISCONNECTED', 'Аудио холболт тасарлаа. Дахин эхлүүлнэ үү.');
        });
        return;
      }
      const control = event as { type?: string; segmentId?: unknown };
      if (control.type === 'stop') {
        stop();
        return;
      }
      if (!ready || (!chimege && !upstream)) {
        fail('AUDIO_NOT_READY', 'Аудио холболт бэлэн биш.');
        return;
      }
      if (control.type === 'finish-on-limit' && chimege) {
        finishOnLimit = true;
        return;
      }
      if (control.type === 'clear') {
        segmentBytes = 0;
        if (chimege) chimege.commit(true);
        else if (gemini) gemini.commit(true);
        else upstream!.send(JSON.stringify({ type: 'input_audio_buffer.clear' }));
      } else if (control.type === 'commit') {
        const segmentId = control.segmentId;
        if (
          segmentId !== undefined &&
          (typeof segmentId !== 'string' || !/^[a-z0-9-]{1,64}$/iu.test(segmentId))
        ) {
          fail('AUDIO_CONTROL', 'Ярианы хэсгийн дугаар буруу байна.');
          return;
        }
        if (chimege) chimege.commit(segmentBytes < 4800, segmentId);
        else if (gemini) gemini.commit(segmentBytes < 4800, segmentId);
        else if (segmentBytes >= 4800) {
          if (unacknowledgedSegments.length >= 16) {
            fail('AUDIO_BACKPRESSURE', 'Дуу таних дараалал дүүрлээ. Дахин эхлүүлнэ үү.');
            return;
          }
          unacknowledgedSegments.push(segmentId);
          upstream!.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
        } else {
          upstream!.send(JSON.stringify({ type: 'input_audio_buffer.clear' }));
          if (segmentId) send({ type: 'transcript.skipped', segmentId });
        }
        segmentBytes = 0;
      } else fail('AUDIO_CONTROL', 'Аудио команд танигдсангүй.');
    });
    client.on('close', stop);
    client.on('error', stop);
  });
  return wss;
}
