import {
  sessionSnapshot,
  storeSession,
  listSavedSessions,
  openSavedSession,
  deleteSavedSession,
} from '../shared/saved-sessions.js';
import {
  CheckRecordSchema,
  ClaimSchema,
  FactCheckResultSchema,
  ContinuationSchema,
  type CheckRequest,
  SourceTitleSchema,
  type CheckRecord,
} from '../../../../packages/contracts/src/index.js';
import { createClaim, provisionalResult } from '../../../../packages/factcheck-core/src/index.js';
import { dedupeKey } from '../../../../packages/mongolian-nlp/src/index.js';
import { demoClaims, demoResult } from '../../../../packages/test-fixtures/src/index.js';
import {
  newManualSpeaker,
  speakerChoices,
  validManualSpeaker,
} from '../../../../packages/design-system/speakers.js';
import {
  DEFAULT_SETTINGS,
  errorMessage,
  isPanelEvent,
  permissionOrigin,
  readSettings,
  type Mode,
  type PanelEvent,
  type SessionState,
  type Settings,
} from '../shared/protocol.js';
import { mn } from '../shared/strings.js';
import { inspectCurrentPage, mediaPageKey, pageIsSupported } from '../shared/page.js';
import {
  AUTO_SCRIPT_ID,
  AUTO_STORAGE_KEY,
  readAutoActivation,
  siteMatches,
  sitePatternForURL,
  validateAutoActivation,
} from '../shared/auto-sites.js';

const pageChangedMessage = 'Хуудас солигдсон тул сонсохыг зогсоолоо.';
let state: SessionState = { status: 'idle', mode: 'demo' };
let sessionId = '';
let sessionPage: string | undefined;
let settings: Settings = DEFAULT_SETTINGS;
let history: PanelEvent[] = [];
const speakerNames = new Map<string, string>();
let selectedSpeakerId: string | undefined;
function speakerPickerEvent(): PanelEvent {
  const label = selectedSpeakerId ? speakerNames.get(selectedSpeakerId) : undefined;
  return { type: 'active-speaker', label, choices: speakerChoices(speakerNames.values(), label) };
}
let operation = 0;
let liveCaptureRun: number | undefined;
let sourceTitleEnabled = false;
let continuationEnabled = false;
let finishing: { audioDrained: boolean; message: string; error?: string } | undefined;
let offscreenCreation: Promise<void> | undefined;
let offscreenClosing: Promise<void> | undefined;
const timers = new Set<ReturnType<typeof setTimeout>>();
const requests = new Set<AbortController>();
const checked = new Set<string>();
type QueuedCheck = {
  key: string;
  text: string;
  timestampMs: number;
  generation: number;
  utteranceId?: string;
  precedingTurns?: string[];
  sourceTitle?: string;
  continuation?: CheckRequest['continuation'];
};
let queue: QueuedCheck[] = [];
const failedChecks = new Map<string, QueuedCheck>();
let runningChecks = 0;
let evidenceWarning: string | undefined;
let startInProgress = false;
let autoRegistration = Promise.resolve();
async function effectiveAutoSites() {
  const stored = await readAutoActivation();
  const sites: string[] = [];
  if (stored.enabled)
    for (const site of stored.sites)
      if (await chrome.permissions.contains({ origins: [site] })) sites.push(site);
  return { enabled: sites.length > 0, sites };
}

function syncAutoSites(inject = false): Promise<void> {
  const next = autoRegistration.then(async () => {
    const preferences = await effectiveAutoSites();
    const matches = preferences.sites;
    const registered = await chrome.scripting.getRegisteredContentScripts({
      ids: [AUTO_SCRIPT_ID],
    });
    if (!matches.length) {
      if (registered.length)
        await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT_ID] });
    } else {
      const definition = {
        id: AUTO_SCRIPT_ID,
        matches,
        js: ['content.js'],
        runAt: 'document_idle' as const,
        allFrames: false,
        persistAcrossSessions: true,
      };
      if (registered.length) await chrome.scripting.updateContentScripts([definition]);
      else await chrome.scripting.registerContentScripts([definition]);
    }
    if (inject)
      for (const tab of await chrome.tabs.query({})) {
        if (!tab.id) continue;
        if (
          tab.url &&
          pageIsSupported(tab.url) &&
          matches.some((site) => siteMatches(tab.url!, site))
        ) {
          await chrome.scripting
            .executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
            .catch(() => undefined);
        }
        await chrome.tabs
          .sendMessage(tab.id, { target: 'content', type: 'auto-config' })
          .catch(() => undefined);
      }
  });
  autoRegistration = next.catch(() => undefined);
  return next;
}

async function hasOffscreen(): Promise<boolean> {
  return chrome.offscreen.hasDocument();
}
async function persist(): Promise<void> {
  await chrome.storage.session.set({ captureState: state });
}
async function sendPanelEvent(
  destination: Pick<SessionState, 'tabId' | 'documentId'>,
  event: PanelEvent,
): Promise<void> {
  if (typeof destination.tabId === 'number' && destination.documentId)
    await chrome.tabs
      .sendMessage(
        destination.tabId,
        { target: 'content', type: 'event', event },
        { documentId: destination.documentId },
      )
      .catch(() => undefined);
}
async function dispatch(event: PanelEvent, remember = true): Promise<void> {
  const destination = state;
  if (event.type === 'status') {
    state = { ...state, status: event.state, message: event.message };
    await persist();
  }
  if (event.type === 'remove-transcript')
    history = history.filter((item) => item.type !== 'transcript' || item.id !== event.id);
  if (
    remember &&
    event.type !== 'remove-transcript' &&
    event.type !== 'level' &&
    event.type !== 'status' &&
    event.type !== 'clear' &&
    event.type !== 'session-ended'
  ) {
    if (event.type === 'transcript')
      history = history.filter((e) => e.type !== 'transcript' || e.id !== event.id);
    if (event.type === 'active-speaker')
      history = history.filter((item) => item.type !== 'active-speaker');
    if (event.type === 'check-retry')
      history = history.filter((item) => item.type !== 'check-retry' || item.id !== event.id);
    if (event.type === 'claim') {
      const id = (event.claim as { id?: string })?.id;
      history = history.filter(
        (e) => e.type !== 'claim' || (e.claim as { id?: string })?.id !== id,
      );
    }
    if (event.type !== 'check-retry' || event.available) history.push(event);
    history = history.slice(-120);
  }
  await sendPanelEvent(destination, event);
}
async function dropPendingClaims(ids?: ReadonlySet<string>): Promise<void> {
  const removed: string[] = [];
  history = history.filter((item) => {
    if (item.type !== 'claim' || !item.result || !item.claim) return true;
    const claim = item.claim as { id: string };
    if (
      (item.result as { status?: string }).status !== 'provisional' ||
      (ids && !ids.has(claim.id))
    )
      return true;
    removed.push(claim.id);
    return false;
  });
  if (removed.length) await dispatch({ type: 'remove-claims', ids: removed }, false);
}
function closeOffscreen(): Promise<void> {
  return (offscreenClosing ??= (async () => {
    if (offscreenCreation) await offscreenCreation.catch(() => undefined);
    if (await hasOffscreen()) {
      await chrome.runtime
        .sendMessage({ target: 'offscreen', type: 'stop' })
        .catch(() => undefined);
      await chrome.offscreen.closeDocument().catch(() => undefined);
    }
  })().finally(() => {
    offscreenClosing = undefined;
  }));
}
async function stop(
  message: string = mn.stopped,
  status: 'stopped' | 'error' = 'stopped',
): Promise<void> {
  const run = ++operation;
  liveCaptureRun = undefined;
  sourceTitleEnabled = false;
  continuationEnabled = false;
  finishing = undefined;
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  for (const controller of requests) controller.abort();
  requests.clear();
  queue = [];
  evidenceWarning = undefined;
  checked.clear();
  await dropPendingClaims();
  await closeOffscreen();
  if (run !== operation) return;
  await dispatch({ type: 'level', level: 0 }, false);
  if (run === operation) await dispatch({ type: 'status', state: status, message });
}

async function endPageSession(message: string): Promise<void> {
  const owner = state;
  state = { status: 'stopped', mode: owner.mode, message };
  sessionId = '';
  sessionPage = undefined;
  history = [];
  failedChecks.clear();
  speakerNames.clear();
  selectedSpeakerId = undefined;
  await Promise.all([stop(message), sendPanelEvent(owner, { type: 'session-ended', message })]);
}

function completeFinish(): void {
  if (!finishing?.audioDrained || runningChecks || queue.length) return;
  const error = finishing.error;
  void stop(error || finishing.message, error ? 'error' : 'stopped');
}

async function finishCapture(message: string = mn.stopped): Promise<void> {
  if (finishing) return;
  if (liveCaptureRun !== operation) {
    await stop();
    return;
  }

  finishing = { audioDrained: false, message };
  const capture = finishing;
  await dispatch({ type: 'status', state: 'finishing', message: mn.finishing });
  if (finishing !== capture) return;
  void chrome.runtime
    .sendMessage({ target: 'offscreen', type: 'finish' })
    .then((response) => {
      if (finishing !== capture) return;
      if (!response?.ok) throw new Error(response?.error || mn.socketError);
      capture.audioDrained = true;
      completeFinish();
    })
    .catch((error) => {
      if (finishing === capture) void stop(errorMessage(error), 'error');
    });
}

// Reopening an MV3 worker may lose in-memory ownership. Explicitly stop orphaned capture.
const initialized = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const stored = await chrome.storage.session.get('captureState');
  if (stored.captureState && typeof stored.captureState === 'object')
    state = {
      ...stored.captureState,
      status: 'stopped',
      message: 'Өмнөх сонсгол дууссан. Дахин эхлүүлж болно.',
    };
  settings = await readSettings();
  if (await hasOffscreen()) await closeOffscreen();
  await syncAutoSites();
  await persist();
})();

async function createOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  if (!offscreenCreation)
    offscreenCreation = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: [chrome.offscreen.Reason.USER_MEDIA],
        justification:
          'Capture only the user-selected tab audio, locally convert PCM for speech transcription, and restore audio playback.',
      })
      .finally(() => {
        offscreenCreation = undefined;
      });
  await offscreenCreation;
}
function schedule(callback: () => void, delay: number): void {
  const timer = setTimeout(() => {
    timers.delete(timer);
    callback();
  }, delay);
  timers.add(timer);
}
async function start(mode: Mode, expectedTabId?: number): Promise<void> {
  const stopping = stop();
  const run = operation;
  await stopping;
  if (run !== operation) return;
  const captureSettings = { ...(await readSettings()), mode };
  if (mode === 'demo' && new URL(captureSettings.endpoint).protocol === 'https:')
    throw new Error('Үүлэн серверт зөвхөн бодит сонсгол ашиглана.');
  if (run !== operation) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (run !== operation) return;
  const page = tab?.url && mediaPageKey(tab.url);
  if (!tab?.id || !page) throw new Error(mn.unsupported);
  if (expectedTabId !== undefined && expectedTabId !== tab.id)
    throw new Error('Идэвхтэй tab солигдлоо. Өргөтгөлийн цэсийг дахин нээнэ үү.');
  settings = captureSettings;
  sessionId = crypto.randomUUID();
  sessionPage = page;
  history = [];
  failedChecks.clear();
  speakerNames.clear();
  selectedSpeakerId = undefined;
  state = { status: 'connecting', mode, tabId: tab.id, startedAt: Date.now() };
  await persist();
  if (run !== operation) return;
  const injection = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['content.js'],
  });
  if (run !== operation) return;
  const documentId = injection.find((frame) => frame.frameId === 0)?.documentId;
  if (!documentId)
    throw new Error(
      'Одоогийн хуудасны document ID-г авч чадсангүй. Chrome-оо шинэчилж дахин оролдоно уу.',
    );
  state = { ...state, documentId };
  await persist();
  if (run !== operation) return;
  await chrome.tabs
    .sendMessage(tab.id, { target: 'content', type: 'show', settings }, { documentId })
    .catch(() => undefined);
  if (run !== operation) return;
  await dispatch({ type: 'clear' }, false);
  if (run !== operation) return;
  await dispatch({
    type: 'status',
    state: 'connecting',
    message: mode === 'demo' ? mn.demoLabel : mn.connecting,
  });
  if (run !== operation) return;
  if (mode === 'demo') {
    await dispatch({ type: 'status', state: 'listening', message: mn.demoLabel });
    runDemo(run);
    return;
  }
  const origin = permissionOrigin(settings.endpoint);
  if (!(await chrome.permissions.contains({ origins: [origin] })))
    throw new Error('Серверт хандах эрх олгохын тулд өргөтгөлийн тохиргоог нээнэ үү.');
  let speechLanguage = settings.language;
  let includeSourceTitle: boolean;
  let includeContinuation: boolean;
  let transcriptionOnly: boolean;
  const healthController = new AbortController();
  const healthTimeout = setTimeout(() => healthController.abort(), 7000);
  try {
    const response = await fetch(`${settings.endpoint}/api/health`, {
      signal: healthController.signal,
      cache: 'no-store',
      credentials: 'omit',
    });
    if (!response.ok)
      throw new Error(
        'Студитэй холбож чадсангүй. Тохиргоонд локал серверийн холбох кодыг оруулна уу.',
      );
    const health = await response.json();
    includeSourceTitle = health.sourceTitleContext === true;
    includeContinuation = health.continuationContext === true;
    if (['chimege', 'local'].includes(health.audioProvider)) speechLanguage = 'mn';
    if (health.audioConfigured !== true)
      throw new Error(
        'Дуу танигч бэлэн биш. Үүлэн серверийн холбоог шалгана уу.',
      );
    transcriptionOnly = health.liveConfigured !== true;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError')
      throw new Error(
        'Локал сервер хариу өгсөнгүй. START-TOIL.cmd ажиллаж байгаа эсэхийг шалгана уу.',
        { cause: error },
      );
    throw error;
  } finally {
    clearTimeout(healthTimeout);
  }
  if (run !== operation) return;
  if (speechLanguage !== settings.language) {
    settings = { ...settings, language: speechLanguage };
    await chrome.tabs
      .sendMessage(tab.id, { target: 'content', type: 'show', settings }, { documentId })
      .catch(() => undefined);
    if (run !== operation) return;
  }
  await createOffscreen();
  if (run !== operation) {
    await closeOffscreen();
    return;
  }
  const streamId = await new Promise<string>((resolve, reject) =>
    chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }, (id) => {
      if (chrome.runtime.lastError || !id)
        reject(new Error(chrome.runtime.lastError?.message || mn.captureError));
      else resolve(id);
    }),
  );
  const { accessToken } = await chrome.storage.session.get('accessToken');
  if (run !== operation) return;
  liveCaptureRun = run;
  state = { ...state, transcriptionOnly };
  sourceTitleEnabled = includeSourceTitle;
  continuationEnabled = includeContinuation;
  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'start',
    streamId,
    settings,
    sessionId,
    token: typeof accessToken === 'string' ? accessToken : undefined,
  });
  if (!response?.ok) throw new Error(response?.error || mn.captureError);
}
function runDemo(run: number): void {
  demoClaims.slice(0, 3).forEach((text, index) => {
    const id = `demo-${index}`;
    const timestampMs = index * 8000;
    schedule(
      () => {
        if (run === operation)
          void dispatch({
            type: 'transcript',
            id,
            text: text.slice(0, Math.round(text.length * 0.56)),
            final: false,
            timestampMs,
          });
      },
      400 + index * 5000,
    );
    schedule(
      () => {
        if (run !== operation) return;
        void dispatch({ type: 'transcript', id, text, final: true, timestampMs });
        const claim = createClaim({ text, sessionId, videoTimestampMs: timestampMs, mode: 'demo' });
        if (!claim) return;
        void dispatch({ type: 'claim', claim, result: provisionalResult(claim, true) });
        schedule(() => {
          if (run === operation) void dispatch({ type: 'claim', claim, result: demoResult(claim) });
        }, 1100);
      },
      1500 + index * 5000,
    );
  });
}
function queueCheck(
  text: string,
  timestampMs: number,
  transcript?: Pick<QueuedCheck, 'utteranceId' | 'precedingTurns' | 'sourceTitle' | 'continuation'>,
): void {
  const clean = text.trim().slice(0, 4000);
  const baseKey = dedupeKey(clean, settings.cutoffDate, transcript);
  const key = transcript?.continuation
    ? JSON.stringify([baseKey, transcript.continuation.text])
    : baseKey;
  if (clean.length < 3 || checked.has(key)) return;
  if (queue.length >= 8) {
    const message = 'Шалгалтын дараалал дүүрсэн тул түр хүлээнэ үү.';
    if (finishing) finishing.error = message;
    else void dispatch({ type: 'status', state: 'listening', message });
    return;
  }
  checked.add(key);
  queue.push({ key, text: clean, timestampMs, generation: operation, ...transcript });
  drainQueue();
}
function drainQueue(): void {
  // Allow fresh claim extraction to proceed while older evidence searches wait.
  while (runningChecks < 6 && queue.length) {
    const item = queue.shift()!;
    if (item.generation !== operation) continue;
    runningChecks++;
    void checkText(item)
      .catch((error) => {
        if (item.generation !== operation) return;
        checked.delete(item.key);
        const aborted = error instanceof DOMException && error.name === 'AbortError';
        const message = aborted ? mn.checkTimeout : errorMessage(error);
        evidenceWarning = message;
        if (finishing) finishing.error = message;
        if (item.utteranceId) {
          failedChecks.set(item.utteranceId, item);
          if (failedChecks.size > 32) {
            const oldest = failedChecks.keys().next().value!;
            failedChecks.delete(oldest);
            void dispatch({ type: 'check-retry', id: oldest, available: false });
          }
          void dispatch({ type: 'check-retry', id: item.utteranceId, available: true });
          if (!finishing && liveCaptureRun === operation)
            void dispatch({ type: 'status', state: 'listening', message });
        } else if (!finishing && !aborted)
          void dispatch({ type: 'status', state: liveCaptureRun === operation ? 'listening' : 'error', message });
      })
      .finally(() => {
        runningChecks--;
        drainQueue();
        completeFinish();
      });
  }
}
async function checkText({
  text,
  timestampMs,
  generation: run,
  utteranceId,
  precedingTurns,
  sourceTitle,
  continuation,
}: QueuedCheck): Promise<void> {
  if (state.mode === 'demo') {
    const claim = createClaim({ text, sessionId, videoTimestampMs: timestampMs, mode: 'demo' });
    if (claim) await dispatch({ type: 'claim', claim, result: demoResult(claim) });
    else
      await dispatch({
        type: 'status',
        state: 'listening',
        message: 'Энэ өгүүлбэрт шалгаж болох баримтат мэдэгдэл илрээгүй.',
      });
    return;
  }
  const controller = new AbortController();
  requests.add(controller);
  const timeout = setTimeout(() => controller.abort(), 135000);
  const pending = new Set<string>();
  const { accessToken } = await chrome.storage.session.get('accessToken');
  try {
    if (run !== operation) return;
    if (!finishing && (liveCaptureRun === run || !utteranceId))
      await dispatch({ type: 'status', state: 'checking', message: mn.checking });
    const response = await fetch(`${settings.endpoint}/api/check/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(typeof accessToken === 'string' && accessToken
          ? { Authorization: `Bearer ${accessToken}` }
          : {}),
      },
      body: JSON.stringify({
        text,
        precedingTurns,
        sourceTitle,
        continuation,
        extractClaims: utteranceId !== undefined,
        sessionId,
        videoTimestampMs: Math.max(0, timestampMs),
        mode: 'live',
        ...(settings.cutoffDate ? { cutoffDate: settings.cutoffDate } : {}),
      }),
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(
        body.error?.message || `Шалгах үйлчилгээ хариу өгсөнгүй (${response.status}).`,
      );
    }
    if (!response.body) throw new Error('Сервер хоосон хариу илгээлээ.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let total = 0;
    let skippedMessage: string | undefined;
    let completed = false;
    const line = async (line: string) => {
      if (!line.trim() || run !== operation) return;
      const data = JSON.parse(line);
      if (data.type === 'skipped')
        skippedMessage =
          data.reason === 'duplicate'
            ? 'Энэ мэдэгдлийг энэ удаад өмнө нь шалгасан.'
            : 'Энэ өгүүлбэрт шалгаж болох баримтат мэдэгдэл илрээгүй.';
      if (data.type === 'error')
        throw new Error(
          typeof data.message === 'string' ? data.message : 'Шалгалт амжилтгүй боллоо.',
        );
      if (data.type === 'provisional' || data.type === 'result') {
        const claim = ClaimSchema.parse(data.claim);
        const result = FactCheckResultSchema.parse(data.result);
        const earlier =
          continuation && claim.utteranceId === continuation.utteranceId ? continuation : undefined;
        const targetId = earlier?.utteranceId ?? utteranceId;
        claim.videoTimestampMs = Math.max(0, earlier?.videoTimestampMs ?? timestampMs);
        const turn = history.find((item) => item.type === 'transcript' && item.id === targetId);
        if (turn?.type === 'transcript') {
          claim.utteranceId = turn.id;
          claim.speakerId = turn.speakerId;
          claim.speakerLabel = turn.speakerLabel;
        }
        if (data.type === 'provisional') pending.add(claim.id);
        else {
          pending.delete(claim.id);
          completed = true;
          evidenceWarning = undefined;
        }
        await dispatch({ type: 'claim', claim, result });
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 1048576) throw new Error('Серверийн хариу хэт том байна.');
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const current = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        await line(current);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) await line(buffer);
    if (run === operation && (pending.size || (!completed && !skippedMessage)))
      throw new Error('Шалгалтын холболт дүгнэлт ирэхээс өмнө тасарлаа.');
    if (run === operation && (liveCaptureRun === run || !utteranceId) && !finishing)
      await dispatch({
        type: 'status',
        state: 'listening',
        message: evidenceWarning || skippedMessage || mn.listening,
      });
  } finally {
    clearTimeout(timeout);
    controller.abort();
    requests.delete(controller);
    if (run === operation && pending.size) await dropPendingClaims(pending);
  }
}
async function deleteData(): Promise<void> {
  pendingReports.clear();
  await stop(mn.deleted);
  history = [];
  failedChecks.clear();
  speakerNames.clear();
  selectedSpeakerId = undefined;
  sessionId = '';
  sessionPage = undefined;
  checked.clear();
  await dispatch({ type: 'clear' }, false);
  await dispatch({ type: 'status', state: 'stopped', message: mn.deleted });
  settings = DEFAULT_SETTINGS;
  await chrome.storage.session.clear();
  await chrome.storage.local.remove(AUTO_STORAGE_KEY);
  await syncAutoSites(true);
}
type PendingReport = {
  records: CheckRecord[];
  demo: boolean;
  includeTranscript: boolean;
  expiresAt: number;
};
const pendingReports = new Map<string, PendingReport>();

async function openReport(records: CheckRecord[], demo: boolean, includeTranscript: boolean) {
  if (!records.length) throw new Error('Хэвлэх боломжтой дүгнэлт хараахан алга.');
  const now = Date.now();
  for (const [id, report] of pendingReports) if (report.expiresAt <= now) pendingReports.delete(id);
  if (pendingReports.size >= 4) pendingReports.delete(pendingReports.keys().next().value!);
  const id = crypto.randomUUID();
  pendingReports.set(id, { records, demo, includeTranscript, expiresAt: now + 120000 });
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`report.html#${id}`) });
  } catch (error) {
    pendingReports.delete(id);
    throw error;
  }
}
async function handle(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  await initialized;
  const trustedPage = sender.url?.startsWith(chrome.runtime.getURL(''));
  const activeContent =
    sender.tab?.id === state.tabId &&
    !!state.documentId &&
    sender.documentId === state.documentId &&
    sender.frameId === 0 &&
    !!sessionPage &&
    !!sender.url &&
    mediaPageKey(sender.url) === sessionPage;
  const offscreenSender = sender.url === chrome.runtime.getURL('offscreen.html');
  const contentPage =
    typeof sender.tab?.id === 'number' && !!sender.url && pageIsSupported(sender.url);
  if (message.type === 'get-state' && (trustedPage || contentPage))
    return {
      ok: true,
      state: trustedPage || activeContent ? state : { status: 'idle', mode: 'live' },
      events: trustedPage || activeContent ? history : [],
      settings: await readSettings(),
      ownsSession: activeContent,
    };
  if (message.type === 'open-options' && (trustedPage || contentPage)) {
    await chrome.runtime.openOptionsPage();
    return { ok: true };
  }
  if (
    message.type === 'read-report' &&
    sender.url?.split('#')[0] === chrome.runtime.getURL('report.html')
  ) {
    if (typeof message.id !== 'string') return { ok: false };
    const report = pendingReports.get(message.id);
    pendingReports.delete(message.id);
    return report && report.expiresAt > Date.now() ? { ok: true, report } : { ok: false };
  }
  if (message.type === 'print-session' && activeContent && sessionId) {
    let records: CheckRecord[];
    if (typeof message.claimId === 'string') {
      const event = history.find(
        (item) => item.type === 'claim' && (item.claim as { id?: string }).id === message.claimId,
      );
      const record = CheckRecordSchema.safeParse(
        event && event.type === 'claim' ? { claim: event.claim, result: event.result } : null,
      );
      records = record.success && record.data.result.status !== 'provisional' ? [record.data] : [];
    } else records = sessionSnapshot(sessionId, state.mode, history)?.verdicts ?? [];
    await openReport(records, state.mode === 'demo', message.includeTranscript === true);
    return { ok: true };
  }
  if (message.type === 'save-session' && activeContent && sessionId) {
    const snapshot = sessionSnapshot(sessionId, state.mode, history);
    if (!snapshot) throw new Error('Хадгалах яриа, нотолгоо алга.');
    await storeSession(snapshot);
    return { ok: true, omitted: snapshot.omitted };
  }
  if (sender.url?.split('#')[0] === chrome.runtime.getURL('options.html')) {
    if (message.type === 'list-saved-sessions')
      return { ok: true, sessions: await listSavedSessions() };
    if (message.type === 'open-saved-session')
      return { ok: true, session: await openSavedSession(message.id) };
    if (message.type === 'print-saved-session') {
      const saved = await openSavedSession(message.id);
      await openReport(saved?.verdicts ?? [], saved?.mode === 'demo', true);
      return { ok: true };
    }
    if (message.type === 'delete-saved-session') {
      await deleteSavedSession(message.id);
      return { ok: true };
    }
  }
  if (message.type === 'get-page-context' && trustedPage) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const supported = !!tab?.url && pageIsSupported(tab.url);
    let page = {
      title: tab?.title || '',
      hostname: tab?.url ? new URL(tab.url).hostname : '',
      supported,
      kind: supported ? 'page' : 'unsupported',
      hasMedia: false,
      mediaCount: 0,
      playing: false,
    };
    if (supported && tab?.id) {
      const result = await chrome.scripting
        .executeScript({ target: { tabId: tab.id }, func: inspectCurrentPage })
        .catch(() => []);
      if (result[0]?.result) page = result[0].result;
    }
    const preferences = await effectiveAutoSites();
    const site = tab?.url ? sitePatternForURL(tab.url) : undefined;
    return {
      ok: true,
      tabId: tab?.id,
      page,
      preferences,
      site,
      autoEnabled:
        !!tab?.url &&
        preferences.enabled &&
        preferences.sites.some((pattern) => siteMatches(tab.url!, pattern)),
    };
  }
  if (message.type === 'get-panel-configuration' && contentPage) {
    const preferences = await effectiveAutoSites();
    const sites = preferences.sites.filter((site) => siteMatches(sender.url!, site));
    return {
      ok: true,
      settings: await readSettings(),
      preferences: { enabled: sites.length > 0, sites },
    };
  }
  if (message.type === 'set-auto-sites' && trustedPage) {
    const preferences = validateAutoActivation(message.preferences);
    if (preferences.enabled)
      for (const site of preferences.sites) {
        if (!(await chrome.permissions.contains({ origins: [site] })))
          throw new Error('Сайтын хандалтыг зөвшөөрсний дараа автомат самбарыг асаана уу.');
      }
    await chrome.storage.local.set({ [AUTO_STORAGE_KEY]: preferences });
    await syncAutoSites(true);
    return { ok: true, preferences };
  }
  if (message.type === 'get-layout' && contentPage) {
    const key = 'layout:' + new URL(sender.url!).hostname;
    return { ok: true, layout: (await chrome.storage.session.get(key))[key] };
  }
  if (!trustedPage && !activeContent && !(message.type === 'set-layout' && contentPage))
    throw new Error('Энэ цонх идэвхтэй сесс биш байна.');
  if (message.type === 'start') {
    if (!trustedPage || sender.url !== chrome.runtime.getURL('popup.html'))
      throw new Error('Дууг toolbar дахь Toil өргөтгөлийн «Сонсож эхлэх» товчоор зөвшөөрнө үү.');
    if (finishing) return { ok: false, error: mn.finishing };
    if (startInProgress) return { ok: false, error: 'Сонсгол эхэлж байна. Түр хүлээнэ үү.' };
    if (liveCaptureRun === operation)
      return { ok: false, error: 'Шинэ сонсгол эхлэхийн өмнө одоогийн сонсголоо дуусгана уу.' };
    startInProgress = true;
    const run = operation + 1;
    try {
      await start(
        message.mode === 'live' ? 'live' : 'demo',
        typeof message.tabId === 'number' ? message.tabId : undefined,
      );
      return { ok: true, state };
    } catch (error) {
      if (run === operation) throw error;
      return { ok: false, error: state.message || mn.stopped };
    } finally {
      startInProgress = false;
    }
  }
  if (
    message.type === 'finish' &&
    (sender.url === chrome.runtime.getURL('popup.html') || (activeContent && state.mode === 'live'))
  ) {
    await finishCapture();
    return { ok: true, state };
  }
  if (message.type === 'page-ended' && activeContent) {
    await endPageSession(pageChangedMessage);
    return { ok: true };
  }
  if (message.type === 'stop') {
    await stop();
    return { ok: true, state };
  }
  if (message.type === 'delete-data') {
    await deleteData();
    return { ok: true };
  }
  if (message.type === 'open-options') {
    await chrome.runtime.openOptionsPage();
    return { ok: true };
  }
  if (message.type === 'set-layout' && contentPage) {
    const domain = sender.url ? new URL(sender.url).hostname : '';
    const layout = message.layout as Record<string, unknown> | undefined;
    if (
      !layout ||
      ![layout.x, layout.y, layout.width].every((v) => typeof v === 'number' && Number.isFinite(v))
    )
      throw new Error('Байрлалын өгөгдөл алдаатай.');
    await chrome.storage.session.set({
      ['layout:' + domain]: {
        x: layout.x,
        y: layout.y,
        width: Math.max(320, Math.min(520, layout.width as number)),
      },
    });
    return { ok: true };
  }
  if (
    message.type === 'choose-speaker' &&
    activeContent &&
    liveCaptureRun === operation &&
    !finishing
  ) {
    if (typeof message.label !== 'string' || message.label.length > 80)
      throw new Error('Нэр 80 хүртэл тэмдэгттэй байна.');
    const label = message.label.replace(/\s+/gu, ' ').trim();
    let id: string | undefined;
    if (label) {
      id = [...speakerNames].find(([, name]) => name === label)?.[0] ?? newManualSpeaker();
      speakerNames.set(id, label);
    }
    const run = operation;
    const response = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'select-speaker',
      sessionId,
      speakerId: id,
    });
    if (run !== operation || finishing || !response?.ok)
      throw new Error('Яригчийг сонгож чадсангүй.');
    selectedSpeakerId = id;
    await dispatch(speakerPickerEvent());
    return { ok: true };
  }
  if (message.type === 'label-speaker' && activeContent) {
    if (typeof message.label !== 'string' || message.label.length > 80)
      throw new Error('Нэр 80 хүртэл тэмдэгттэй байна.');
    const turn = history.find(
      (item) => item.type === 'transcript' && item.final && item.id === message.id,
    );
    if (turn?.type !== 'transcript') throw new Error('Ярианы хэсэг олдсонгүй.');
    const speakerLabel = message.label.replace(/\s+/gu, ' ').trim() || undefined;
    if (turn.speakerId) {
      if (speakerLabel) speakerNames.set(turn.speakerId, speakerLabel);
      else speakerNames.delete(turn.speakerId);
    }
    const updated: PanelEvent[] = [];
    // Keep transcript order and update both old evidence cards and future group turns.
    for (const item of history) {
      if (
        item.type === 'transcript' &&
        (item.id === turn.id || (turn.speakerId && item.speakerId === turn.speakerId))
      ) {
        item.speakerLabel = speakerLabel;
        updated.push(item);
      } else if (item.type === 'claim') {
        const claim = ClaimSchema.parse(item.claim);
        if (
          claim.utteranceId === turn.id ||
          (turn.speakerId && claim.speakerId === turn.speakerId)
        ) {
          item.claim = { ...claim, speakerLabel };
          updated.push(item);
        }
      }
    }
    if (turn.speakerId) updated.push(speakerPickerEvent());
    await Promise.all(updated.map((item) => dispatch(item, item.type === 'active-speaker')));
    return { ok: true };
  }
  if (message.type === 'retry-check' && activeContent && typeof message.id === 'string') {
    const item = failedChecks.get(message.id);
    if (!item) return { ok: false };
    if (checked.has(item.key) || queue.length >= 8) return { ok: false };
    failedChecks.delete(message.id);
    checked.add(item.key);
    queue.push({ ...item, generation: operation });
    await dispatch({ type: 'check-retry', id: message.id, available: false });
    drainQueue();
    return { ok: true };
  }
  if (message.type === 'check-text') {
    if (
      typeof message.text !== 'string' ||
      message.text.trim().length < 3 ||
      message.text.length > 4000
    )
      throw new Error('3–4000 тэмдэгттэй өгүүлбэр оруулна уу.');
    if (!sessionId) sessionId = crypto.randomUUID();
    queueCheck(
      message.text,
      typeof message.videoTimestampMs === 'number' && Number.isFinite(message.videoTimestampMs)
        ? Math.max(0, message.videoTimestampMs)
        : 0,
    );
    return { ok: true };
  }
  if (
    message.type === 'capture-clock' &&
    offscreenSender &&
    message.sessionId === sessionId &&
    liveCaptureRun === operation
  ) {
    const at = message.at;
    const { tabId, documentId } = state;
    if (
      typeof at !== 'number' ||
      !Number.isFinite(at) ||
      Math.abs(Date.now() - at) > 2000 ||
      typeof tabId !== 'number' ||
      !documentId ||
      state.mode !== 'live' ||
      state.status === 'stopped'
    )
      return {};
    const result = await chrome.tabs
      .sendMessage(
        tabId,
        { target: 'content', type: 'video-time', at, includeSourceTitle: sourceTitleEnabled },
        { documentId },
      )
      .catch(() => undefined);
    const timestampMs = result?.timestampMs;
    return {
      sourceTitle: SourceTitleSchema.safeParse(result?.sourceTitle).data,
      playbackRevision: Number.isSafeInteger(result?.playbackRevision)
        ? result.playbackRevision
        : undefined,
      timestampMs:
        typeof timestampMs === 'number' &&
        Number.isFinite(timestampMs) &&
        timestampMs >= 0 &&
        timestampMs <= 1e10
          ? timestampMs
          : undefined,
    };
  }
  if (message.type === 'capture-heartbeat' && offscreenSender) {
    if (message.sessionId !== sessionId || state.status === 'stopped') await closeOffscreen();
    return { ok: true };
  }
  if (
    message.type === 'capture-limit' &&
    offscreenSender &&
    liveCaptureRun === operation &&
    message.sessionId === sessionId
  ) {
    await finishCapture(state.transcriptionOnly ? mn.transcriptionLimit : mn.sessionLimit);
    return { ok: true };
  }
  if (
    message.type === 'offscreen-event' &&
    offscreenSender &&
    liveCaptureRun === operation &&
    message.sessionId === sessionId &&
    isPanelEvent(message.event)
  ) {
    const run = operation;
    const event = message.event;
    if (
      event.type === 'transcript' &&
      event.final &&
      typeof message.selectedSpeakerId === 'string' &&
      speakerNames.has(message.selectedSpeakerId)
    )
      event.speakerId = message.selectedSpeakerId;
    if (event.type === 'transcript' && event.speakerId)
      event.speakerLabel = speakerNames.get(event.speakerId);
    if (event.type === 'status' && event.state === 'error') {
      await stop(event.message, 'error');
      return { ok: true };
    }
    if (event.type !== 'status' || !finishing) {
      if (event.type === 'status' && event.state === 'listening' && state.transcriptionOnly)
        await dispatch({ ...event, transcriptionOnly: true, message: mn.transcriptionOnly });
      else await dispatch(event);
    }
    if (
      run === operation &&
      !state.transcriptionOnly &&
      event.type === 'transcript' &&
      event.final
    ) {
      const utteranceId = event.id;
      const precedingTurns = history
        .filter(
          (item): item is Extract<PanelEvent, { type: 'transcript' }> =>
            item.type === 'transcript' && item.final && item.id !== utteranceId,
        )
        .slice(-4)
        .map((item) => item.text.trim().slice(-500))
        .filter(Boolean);
      const previous =
        continuationEnabled &&
        history.find(
          (item) => item.type === 'transcript' && item.final && item.id === message.previousItemId,
        );
      const continuation =
        previous &&
        previous.type === 'transcript' &&
        (previous.speakerId === event.speakerId ||
          (!message.selectedSpeakerId &&
            !validManualSpeaker(previous.speakerId) &&
            (!previous.speakerId || !event.speakerId)))
          ? ContinuationSchema.safeParse({
              text: previous.text.slice(-500),
              utteranceId: previous.id,
              videoTimestampMs: previous.timestampMs,
            }).data
          : undefined;
      queueCheck(event.text, event.timestampMs, {
        utteranceId,
        continuation,
        precedingTurns,
        sourceTitle: sourceTitleEnabled
          ? SourceTitleSchema.safeParse(message.sourceTitle).data
          : undefined,
      });
    }
    return { ok: true };
  }
  return { ok: false, error: 'Unknown command' };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== 'background') return;
  void handle(message, sender)
    .then(respond)
    .catch(async (error) => {
      if (message.type === 'start' && sender.url === chrome.runtime.getURL('popup.html')) {
        await stop();
        await dispatch({ type: 'status', state: 'error', message: errorMessage(error) });
      }
      respond({ ok: false, error: errorMessage(error) });
    });
  return true;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void initialized.then(() => {
    if (tabId === state.tabId) return endPageSession('Сонгосон цонх хаагдлаа.');
  });
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== 'loading' && change.url === undefined) return;
  void initialized.then(() => {
    if (tabId !== state.tabId) return;
    // Chrome also reports 'loading' for in-page history changes.
    if (change.url ? mediaPageKey(change.url) !== sessionPage : change.status === 'loading')
      return endPageSession(pageChangedMessage);
  });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[AUTO_STORAGE_KEY])
    void initialized.then(() => syncAutoSites(true)).catch(() => undefined);
});
chrome.permissions.onRemoved.addListener(() => {
  void initialized
    .then(async () => {
      await syncAutoSites(true);
      if (
        ['connecting', 'listening', 'checking'].includes(state.status) &&
        state.mode === 'live' &&
        !(await chrome.permissions.contains({ origins: [permissionOrigin(settings.endpoint)] }))
      )
        await stop('Серверийн хандалт цуцлагдсан тул сонсголыг зогсоолоо.');
    })
    .catch(() => undefined);
});
