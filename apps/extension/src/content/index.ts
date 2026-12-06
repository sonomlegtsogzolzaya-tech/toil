import { MediaClock } from '../shared/media-clock.js';
import { EvidencePanel } from '../../../../packages/design-system/panel.js';
import { ClaimSchema, FactCheckResultSchema } from '../../../../packages/contracts/src/index.js';
import { mn } from '../../../../packages/design-system/i18n.js';
import type { PanelEvent } from '../../../../packages/design-system/types.js';
import { inspectCurrentPage } from '../shared/page.js';
import { validateAutoActivation, siteMatches, type AutoActivation } from '../shared/auto-sites.js';
import { DEFAULT_SETTINGS, validateSettings, type Settings } from '../shared/protocol.js';

type OverlayGlobal = typeof globalThis & { __tolPanel?: EvidencePanel; __toilContent?: boolean };
const scope = globalThis as OverlayGlobal;
if (!scope.__toilContent) {
  scope.__toilContent = true;
  let host: HTMLDivElement | undefined;
  let panel: EvidencePanel | undefined;
  let manuallyShown = false;
  let autoShown = false;
  let ownsSession = false;
  let dismissedURL = '';
  let previousURL = location.href;
  let preferences: AutoActivation = { enabled: false, sites: [] };
  let pageSettings: Settings = DEFAULT_SETTINGS;
  let pending: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const send = (type: string, extra: Record<string, unknown> = {}) =>
    chrome.runtime.sendMessage({ target: 'background', type, ...extra }).catch(() => undefined);
  const mediaElement = () => {
    const elements = [...document.querySelectorAll<HTMLMediaElement>('video,audio')];
    return elements.find((media) => !media.paused && !media.ended) || elements[0];
  };
  const mediaClock = new MediaClock();
  let clockActive = false;
  let clockMedia: HTMLMediaElement | undefined;
  let playbackRevision = 0;
  function sampleMedia(event?: Event) {
    if (!clockActive) return;
    const media = mediaElement();
    if (media !== clockMedia) {
      clockMedia = media;
      playbackRevision++;
      mediaClock.reset();
    } else if (event?.type === 'seeking' && event.target === media) playbackRevision++;
    if (!media || media.readyState < 1) return;
    mediaClock.record({
      at: Date.now(),
      position: media.currentTime * 1000,
      rate: media.paused || media.ended || media.readyState < 3 ? 0 : media.playbackRate,
      seeking: media.seeking,
    });
  }
  for (const event of [
    'timeupdate',
    'playing',
    'pause',
    'seeking',
    'seeked',
    'ratechange',
    'waiting',
    'ended',
  ])
    document.addEventListener(event, sampleMedia, true);
  function processEvent(event: unknown) {
    if (!panel || !event || typeof event !== 'object') return;
    const ev = event as Record<string, unknown>;
    if (ev.type === 'session-ended') {
      ownsSession = false;
      clockActive = false;
      mediaClock.reset();
      panel.closeModal();
      panel.clear();
      panel.receive({
        type: 'status',
        state: 'stopped',
        message: typeof ev.message === 'string' ? ev.message : undefined,
      });
      return;
    }
    if (ev.type === 'clear') {
      panel.clear();
      return;
    }
    if (ev.type === 'active-speaker' && (ev.label === undefined || typeof ev.label === 'string')) {
      const choices = Array.isArray(ev.choices)
        ? ev.choices.filter((value): value is string => typeof value === 'string').slice(-6)
        : undefined;
      panel.receive({ type: 'active-speaker', label: ev.label, choices });
      return;
    }
    if (ev.type === 'remove-transcript' && typeof ev.id === 'string') {
      panel.receive({ type: 'remove-transcript', id: ev.id });
      return;
    }
    if (
      ev.type === 'check-retry' &&
      typeof ev.id === 'string' &&
      typeof ev.available === 'boolean'
    ) {
      panel.receive({ type: 'check-retry', id: ev.id, available: ev.available });
      return;
    }
    if (ev.type === 'remove-claims' && Array.isArray(ev.ids)) {
      panel.removeClaims(ev.ids.filter((id): id is string => typeof id === 'string'));
      return;
    }
    if (ev.type === 'claim') {
      const claim = ClaimSchema.safeParse(ev.claim),
        result = FactCheckResultSchema.safeParse(ev.result);
      if (claim.success && result.success)
        panel.receive({ type: 'claim', claim: claim.data, result: result.data });
    } else if (
      ev.type === 'transcript' &&
      typeof ev.id === 'string' &&
      typeof ev.text === 'string' &&
      typeof ev.final === 'boolean' &&
      typeof ev.timestampMs === 'number' &&
      Number.isFinite(ev.timestampMs)
    )
      panel.receive(ev as PanelEvent);
    else if (ev.type === 'level' && typeof ev.level === 'number' && Number.isFinite(ev.level))
      panel.receive({ type: 'level', level: ev.level });
    else if (ev.type === 'status' && typeof ev.state === 'string') {
      if (ev.state === 'stopped') {
        clockActive = false;
        mediaClock.reset();
      }
      panel.receive({
        type: 'status',
        state: ev.state,
        message: typeof ev.message === 'string' ? ev.message : undefined,
        transcriptionOnly: ev.transcriptionOnly === true ? true : undefined,
      });
    }
  }
  function show(settings: Settings, manual: boolean) {
    if (disposed) return;
    if (manual) {
      manuallyShown = true;
      ownsSession = true;
      dismissedURL = '';
    }
    if (!host) {
      host = document.createElement('div');
      host.id = 'tol-evidence-lens';
      host.style.cssText =
        'all:initial;position:fixed;right:16px;top:72px;width:min(340px,calc(100vw - 24px));height:min(620px,calc(100vh - 88px));z-index:2147483647;display:block;';
      panel = new EvidencePanel(
        host,
        {
          stop: () => {
            if (ownsSession) void send('stop');
          },
          finish: async () => {
            if (!ownsSession) throw new Error('Энэ tab дээр сонсгол эхлүүлнэ үү.');
            const response = await send('finish');
            if (!response?.ok) throw new Error(response?.error || 'Сонсголыг дуусгаж чадсангүй.');
          },
          clear: () => {
            void send('delete-data');
          },
          check: (text) => {
            if (ownsSession)
              void send('check-text', {
                text,
                videoTimestampMs: (mediaElement()?.currentTime || 0) * 1000,
              });
            else
              panel!.receive({
                type: 'status',
                state: 'ready',
                message:
                  'Эхлээд toolbar дахь Toil өргөтгөлийг дарж энэ tab дээр сонсгол эхлүүлнэ үү.',
              });
          },
          seek: (ms) => {
            try {
              const media = mediaElement();
              if (media) media.currentTime = ms / 1000;
            } catch {
              panel!.receive({
                type: 'status',
                state: 'ready',
                message: 'Шууд дамжуулалтын энэ мөч рүү шилжих боломжгүй байна.',
              });
            }
          },
          retryCheck: async (id) => (await send('retry-check', { id }))?.ok === true,
          chooseSpeaker: async (label) => {
            const response = await send('choose-speaker', { label });
            if (!response?.ok) throw new Error(response?.error || 'Яригчийг сонгож чадсангүй.');
          },
          labelSpeaker: async (id, label) => {
            if (!ownsSession) throw new Error('Энэ tab дээр сонсгол эхлүүлнэ үү.');
            const response = await send('label-speaker', { id, label });
            if (!response?.ok) throw new Error(response?.error || 'Нэр хадгалагдсангүй.');
          },
          printSession: async (includeTranscript, claimId) => {
            if (!ownsSession) throw new Error('Энэ tab дээр сонсгол эхлүүлнэ үү.');
            const response = await send('print-session', { includeTranscript, claimId });
            if (!response?.ok) throw new Error(response?.error || 'Тайланг нээж чадсангүй.');
          },
          saveSession: async () => {
            if (!ownsSession) throw new Error('Энэ tab дээр сонсгол эхлүүлнэ үү.');
            const response = await send('save-session');
            if (!response?.ok) throw new Error(response?.error || 'Сонсгол хадгалагдсангүй.');
            return response.omitted;
          },
          settings: () => {
            void send('open-options');
          },
          position: (x, y, width) => {
            void send('set-layout', { layout: { x, y, width } });
          },
        },
        { demo: manual && settings.mode === 'demo' },
      );
      scope.__tolPanel = panel;
      void send('get-layout').then((data) => {
        const saved = data?.layout;
        if (!host || !saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;
        host.style.width = `${Math.min(520, Math.max(320, saved.width || 400), innerWidth - 24)}px`;
        host.style.left = `${Math.max(8, Math.min(saved.x, innerWidth - host.getBoundingClientRect().width - 8))}px`;
        host.style.top = `${Math.max(8, Math.min(saved.y, innerHeight - host.getBoundingClientRect().height - 8))}px`;
        host.style.right = 'auto';
      });
    }
    if (!host.isConnected) document.documentElement.append(host);
    panel!.setMode(manual && settings.mode === 'demo');
    panel!.setFont(settings.font === 'large');
    panel!.setTranscriptLanguage(settings.language);
    if (!manual && !ownsSession)
      panel!.receive({
        type: 'status',
        state: 'ready',
        message:
          'Видео илэрлээ. Toolbar дахь Toil өргөтгөлийг дарж «Энэ tab-ийг сонсох» гэдгийг сонгоно уу. Одоогоор дуу дамжуулахгүй.',
      });
  }
  async function discover() {
    if (disposed) return;
    if (host && !host.isConnected && (autoShown || manuallyShown)) {
      dismissedURL = previousURL;
      autoShown = false;
      manuallyShown = false;
      ownsSession = false;
      panel?.clear();
    }
    if (location.href !== previousURL) {
      previousURL = location.href;
      dismissedURL = '';
      if (!ownsSession) panel?.clear();
    }
    const permitted =
      preferences.enabled && preferences.sites.some((site) => siteMatches(location.href, site));
    if (!permitted) {
      if (!manuallyShown && host) {
        autoShown = false;
        host.remove();
      }
      return;
    }
    const page = inspectCurrentPage();
    if (!page.supported || !page.hasMedia) {
      if (!manuallyShown && host) {
        autoShown = false;
        host.remove();
      }
      return;
    }
    if (manuallyShown || dismissedURL === location.href || autoShown) return;
    if (disposed || !preferences.enabled) return;
    show(pageSettings, false);
    autoShown = true;
  }
  const schedule = () => {
    if (pending || disposed) return;
    pending = setTimeout(() => {
      pending = undefined;
      void discover();
    }, 250);
  };
  async function refreshAuto() {
    const configuration = await send('get-panel-configuration');
    preferences = validateAutoActivation(configuration?.ok ? configuration.preferences : undefined);
    if (configuration?.ok) pageSettings = validateSettings(configuration.settings);
    schedule();
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.target !== 'content') return;
    if (message.type === 'event') processEvent(message.event);
    if (message.type === 'show') {
      show(message.settings, true);
      mediaClock.reset();
      clockActive = message.settings?.mode === 'live';
      sampleMedia();
    }
    if (message.type === 'auto-config') void refreshAuto();
    if (message.type === 'video-time' && typeof message.at === 'number' && clockActive) {
      const timestampMs = mediaClock.timeAt(message.at);
      sampleMedia();
      respond({
        timestampMs,
        playbackRevision,
        sourceTitle:
          message.includeSourceTitle === true ? document.title.trim().slice(0, 180) : undefined,
      });
    }
    return false;
  });
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
  let navigation = setInterval(schedule, 2000);
  document.addEventListener('yt-navigate-finish', schedule);
  window.addEventListener('popstate', schedule);
  document.addEventListener('fullscreenchange', () => {
    if (!host?.isConnected) return;
    const full = document.fullscreenElement;
    if (full instanceof HTMLVideoElement) {
      panel!.receive({
        type: 'status',
        state: ownsSession ? 'listening' : 'ready',
        message: mn.unsupportedFullscreen,
      });
      return;
    }
    (full || document.documentElement).append(host);
  });
  window.addEventListener('pagehide', () => {
    disposed = true;
    clockActive = false;
    mediaClock.reset();
    observer.disconnect();
    clearInterval(navigation);
    if (pending) clearTimeout(pending);
    pending = undefined;
    if (ownsSession) void send('page-ended');
    ownsSession = false;
    manuallyShown = false;
    autoShown = false;
    panel?.clear();
    host?.remove();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || !disposed) return;
    disposed = false;
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });
    navigation = setInterval(schedule, 2000);
    void refreshAuto();
  });
  void refreshAuto();
}
