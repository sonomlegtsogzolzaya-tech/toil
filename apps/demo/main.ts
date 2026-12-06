import { icon } from '../../packages/design-system/icons.js';
import { mn } from '../../packages/design-system/i18n.js';
import { evidenceLabels } from '../../packages/design-system/evidence-labels.js';
import {
  matchesVerdictFilter,
  verdictFilters,
  type VerdictFilter,
} from '../../packages/design-system/verdict-filter.js';
import {
  newManualSpeaker,
  speakerChoices,
  speakerName,
  validManualSpeaker,
} from '../../packages/design-system/speakers.js';
import {
  escape,
  timestamp,
  trustedSuggestion,
  suggestionDocument,
} from '../../packages/design-system/export.js';
import { demoClaims } from '../../packages/test-fixtures/src/index.js';
import {
  CheckEventSchema,
  CheckRecordSchema,
  ContinuationSchema,
  DateOnlySchema,
  TranslationResponseSchema,
  ClaimSchema,
  FactCheckResultSchema,
  isSafeSourceUrl,
} from '../../packages/contracts/src/index.js';
import type { PanelEvent, Result, Claim } from '../../packages/design-system/types.js';
import { LiveCapture } from './live.js';
import { mountExperience } from './experience.js';
import { mountInterfaceLanguage } from '../../packages/design-system/interface-language.js';

const glyph = (path: string) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const plusIcon = glyph('<path d="M12 5v14M5 12h14"/>');
const micIcon = glyph(
  '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
);
const uploadIcon = glyph('<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>');
const stopIcon = glyph('<rect x="6" y="6" width="12" height="12" rx="2"/>');
const browserIcon = glyph(
  '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01M9 15l2 2 4-4"/>',
);
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
<div class="app-shell">
<aside class="sidebar" aria-label="Үндсэн цэс">
  <a class="brand" href="/" aria-label="Toil эхлэл"><span>toil<span class="brand-ai">/</span></span></a>
  <div class="brand-caption">ЯРИАНААС НОТОЛГОО РУУ</div>
  <button class="new-session" id="new-session">${plusIcon}Шинэ сонсгол<span>⌘ N</span></button>
  <div class="nav-section-label">WORKSPACE — 01</div>
  <nav><button class="nav-link active" id="workspace-nav" aria-current="page">${icon('sound')}Шууд орон зай<span class="nav-dot"></span></button><button class="nav-link" id="history-button">${icon('book')}Хадгалсан сонсгол<span id="saved-count">0</span></button></nav>
  <div class="sidebar-note"><span class="note-rule"></span><p>Үгэнд бүү зогс.<br><span>Цаадахыг нь хар.</span></p><span class="sidebar-index">TOIL / МОНГОЛ</span></div>
  <div class="sidebar-bottom"><button class="nav-link" id="method-button">${icon('shield')}Шалгах зарчим</button><button class="nav-link" id="settings-button">${icon('settings')}Тохиргоо</button><div class="sidebar-footer"><span class="avatar">Т</span><div><strong>Таны орон зай</strong><span>Локал хувилбар</span></div><span class="local-dot"></span></div></div>
</aside>
<main class="main"><header class="topbar"><div class="breadcrumb"><span class="mobile-wordmark">toil/</span><span class="topbar-marker">●</span>LIVE WORKSPACE<span class="topbar-slash">/</span><span>Шууд сонсгол</span></div><div class="topbar-right"><span class="privacy-label">${icon('shield')}Аудио файлд хадгалахгүй</span><button class="icon-button mobile-settings" id="mobile-new" aria-label="Шинэ сонсгол">${plusIcon}</button><button class="icon-button mobile-settings" id="mobile-history" aria-label="Хадгалсан сонсгол">${icon('book')}</button><button class="icon-button mobile-settings" id="mobile-settings" aria-label="Тохиргоо">${icon('settings')}</button><span class="language-pill">МН</span></div></header>
<div class="workspace-content">
  <div class="page-heading"><div><div class="eyebrow">СОНС. ОЙЛГО. ӨӨРӨӨ НЯГТАЛ.</div><h1>Ярианы цаадах <span class="heading-serif">баримт.</span></h1><p>Тасралтгүй яриа. Тодорхой утга. Шалгаж болох эх сурвалж.</p></div><div class="heading-actions"><button class="button secondary" id="start-demo">${icon('play')}Жишээ үзэх</button><div class="export-wrap"><button class="button secondary" id="export-session" aria-expanded="false" aria-controls="export-menu" disabled>${icon('download')}Экспорт</button><div class="dropdown" id="export-menu" hidden><button id="export-json">JSON · Бүрэн мэдээлэл</button><button id="export-text">Текст · Ярианы мөр</button><button id="save-session">Энэ төхөөрөмжид хадгалах</button></div></div></div></div>
  <div class="workspace-status"><span class="status-pill" id="session-state"><i></i><span>Эхлэхэд бэлэн</span></span><span id="session-description">Үзэж буй tab дээрээ Toil-ийг нээгээрэй.</span><button class="timestamp" id="choose-speaker" type="button" hidden>Яригч сонгох</button><span class="session-clock" id="session-clock">00:00</span></div>
  <div class="workspace-grid">
    <section class="source-column" aria-label="Видео ба аудио эх сурвалж">
      <div class="extension-invite"><span class="extension-symbol">${browserIcon}</span><div><strong>Үзэж буй газраасаа сонс.</strong><p>YouTube, парламент, мэдээний эфир.</p></div><button class="button extension-connect" id="extension-connect">Chrome-д холбох${icon('arrow')}</button></div>
      <div class="player" id="player"><div class="player-top"><span class="player-source" id="player-source"><span class="stage-number">01</span>СОНСОХ ОРЧИН</span><span class="player-tag" id="player-tag"><i></i>Хүлээж байна</span></div><div class="player-content" id="player-content"><div class="particle-field"></div><div class="stage-caption"><span class="stage-caption-index">[ ЯРИАГААС УТГА РУУ ]</span><h2>Сонсохоос эхэлнэ.</h2><p>YouTube, tab, микрофон эсвэл бичлэг.</p></div><span class="stage-edge-label">ҮГ → УТГА → НОТОЛГОО</span></div><div class="player-bottom"><span id="media-title">Эх сурвалж сонгоогүй</span><span class="player-volume">${icon('sound')}</span></div></div>
      <div class="capture-controls"><div class="capture-select"><label for="audio-source">Эх үүсвэр</label><select id="audio-source"><option value="tab">Браузерын tab</option><option value="microphone">Микрофон</option><option value="file">Аудио / видео файл</option></select></div><div class="capture-select language-select"><label for="source-language">Ярианы хэл</label><select id="source-language"><option value="auto">Автомат</option><option value="mn">Монгол</option><option value="en">English</option></select></div><button class="button primary" id="start-live">${icon('play')}Эхлэх</button><button class="icon-button" id="pause-session" aria-label="Түр зогсоох" title="Түр зогсоох" disabled>${icon('pause')}</button><button class="icon-button" id="stop-session" aria-label="Сонсголыг дуусгах" title="Сонсголыг дуусгах" disabled>${stopIcon}</button></div>
      <input id="audio-file" type="file" accept="audio/*,video/*" hidden/>
      <p class="capture-hint" id="capture-hint">${icon('info')}Энд сонсох бол тоглож буй tab-аа сонгоод <strong>Share tab audio</strong>-г асаана. Өргөтгөлтэй бол тухайн хуудаснаасаа шууд эхлүүлнэ.</p>
      <section class="session-details"><div class="section-eyebrow">ХОЛБОЛТЫН ТӨЛӨВ</div><div class="detail-row"><span>01 / Яриа → текст</span><span class="detail-status" id="stt-status">Тохиргоо шалгаж байна</span></div><div class="detail-row"><span>02 / Монгол орчуулга</span><span class="detail-status" id="translation-status">Тохиргоо шалгаж байна</span></div><div class="detail-row"><span>03 / Баримт нягтлах</span><span class="detail-status" id="evidence-status">Тохиргоо шалгаж байна</span></div><button id="connection-button" class="connection-link">Холболтын тохиргоо${icon('arrow')}</button></section>
      <div class="source-footnote"><p>Дүгнэлт бүрийн цаана<br>нээгддэг эх сурвалж.</p><span class="footnote-mark">↗</span></div>
    </section>
    <section class="transcript-panel" aria-label="Яриа болон баримтын мөр"><div class="panel-heading"><div class="panel-tabs" role="tablist" aria-label="Ярианы харагдац"><button class="panel-tab active" id="tab-transcript" role="tab" aria-selected="true" aria-controls="feed">Ярианы мөр<span id="transcript-count">0</span></button><button class="panel-tab" id="tab-checks" role="tab" aria-selected="false" aria-controls="feed" tabindex="-1">Баримт шалгалт<span id="claim-count">0</span></button></div><button class="icon-button" id="manual-check" title="Мэдэгдэл оруулах" aria-label="Мэдэгдэл оруулах">${plusIcon}</button></div>
      <div class="feed-toolbar"><span id="feed-mode">ЯРИА · МОНГОЛ ОРЧУУЛГА</span><select id="verdict-filter" aria-label="${mn.filterVerdicts}" hidden>${verdictFilters.map((filter) => `<option value="${filter}">${mn[filter]}</option>`).join('')}</select><span class="audio-indicator" id="audio-indicator"><i></i><i></i><i></i><i></i><i></i><span>Аудио хүлээж байна</span></span></div>
      <div class="example-notice" id="example-notice" hidden>${icon('info')}Урьдчилан нягталсан жишээ. Шууд эфир биш.</div>
      <div class="feed" id="feed" role="tabpanel" aria-labelledby="tab-transcript" tabindex="0"><div class="feed-empty" id="feed-empty"><span class="empty-index">02 — ЯРИАНЫ МӨР</span><div class="empty-sound">${icon('sound')}</div><h2>Яриаг дагаад,<br><span>баримт нь тодорно.</span></h2><p>Өгүүлбэр бүр өөрийн цагтай.<br>Орчуулга, нотолгоо нь яг доор нь.</p><div class="empty-steps"><span><i>01</i>Эх сурвалжаа сонго</span><span><i>02</i>Сонсголоо эхлүүл</span><span><i>03</i>Өөрөө нягтал</span></div><button class="text-button" id="empty-example">Жишээгээр танилцах${icon('arrow')}</button></div><div id="segment-list"></div><div class="no-checks" id="no-checks" hidden>Одоогоор шалгах мэдэгдэл алга.</div></div>
      <button class="jump-live" id="jump-live" hidden>${icon('arrow')}Сүүлийн хэсэгт очих</button><div class="panel-footer"><span>${icon('shield')}Нотолгоонд тулгуурласан дүгнэлт</span><span id="feed-summary">Таны хяналтад.</span></div>
    </section>
  </div><footer class="workspace-footer"><span>ҮГЭНД БҮҮ ЗОГС. ЦААДАХЫГ НЬ ХАР.</span><span>TOIL © 2026<span class="footer-slash">/</span>МОНГОЛ</span></footer>
</div></main></div>
<dialog id="settings-dialog"><div class="dialog-heading"><span class="eyebrow">ТАНЫ ТОХИРГОО</span><button class="icon-button" data-close aria-label="Хаах">${icon('close')}</button></div><h2>Бүх зүйл холбоотой.</h2><p>Түлхүүрүүд зөвхөн серверт хадгалагдана. Браузерт API түлхүүр оруулах шаардлагагүй.</p><div id="provider-state" class="provider-state" role="status">Холболтыг шалгаж байна…</div><div class="setup-steps"><div><span>01</span><p>Төслийн <strong>.env</strong> файлд <code>GEMINI_API_KEY</code> эсвэл <code>OPENAI_API_KEY</code> нь зөвхөн баримт шалгахад шаардлагатай. Монгол яриа танигч дотоодод ажиллана.</p></div><div><span>02</span><p>Серверээ дахин эхлүүлээд холболтын төлөвийг шинэчилнэ.</p></div></div><label class="offset-label" for="cutoff-date">Баримтын хугацааны хязгаар</label><input id="cutoff-date" type="date" aria-describedby="cutoff-hint"/><p id="cutoff-hint" class="dialog-small">Шинэ сонсголд үйлчилнэ. Хязгаар хэрэггүй бол хоосон үлдээнэ үү.</p><label class="offset-label" for="sync-offset">Видео ба ярианы зөрүү · секунд</label><input id="sync-offset" type="number" value="0" min="-3600" max="3600" step="1"/><p class="dialog-small">Цаг нь аудио сонсож эхэлсэн мөчөөс тоологдоно. YouTube болон тусдаа tab-ийг автоматаар ижил цагт эхлүүлэх боломжгүй.</p><div class="dialog-actions"><button class="button secondary" id="refresh-connection">Төлөв шинэчлэх</button><button class="button primary" data-close>Боллоо</button></div></dialog>
<dialog id="manual-dialog"><div class="dialog-heading"><span class="eyebrow">МЭДЭГДЭЛ НЯГТЛАХ</span><button class="icon-button" data-close aria-label="Хаах">${icon('close')}</button></div><h2>Ямар баримтыг шалгах вэ?</h2><p>Тодорхой тоо, огноо эсвэл шалгаж болох мэдэгдлээ оруулна уу.</p><form id="manual-form"><label class="sr-only" for="manual-text">Шалгах мэдэгдэл</label><textarea id="manual-text" minlength="3" maxlength="4000" required placeholder="Жишээ нь: Монгол Улс 1961 онд НҮБ-д элссэн."></textarea><p id="manual-mode-label" class="dialog-small"></p><div class="dialog-actions"><button class="button secondary" type="button" data-close>Болих</button><button class="button primary" id="manual-submit" type="submit">${icon('shield')}Шалгах</button></div></form></dialog>
<dialog id="method-dialog"><div class="dialog-heading"><span class="eyebrow">БАРИМТ ШАЛГАХ ЗАРЧИМ</span><button class="icon-button" data-close aria-label="Хаах">${icon('close')}</button></div><h2>Үгнээс эх сурвалж руу.</h2><p>Бид хүнийг бүхэлд нь үнэлэхгүй. Тухайн тодорхой мэдэгдлийг нээгддэг эх сурвалжтай тулгана.</p><div class="method-list"><p><span class="verdict supported">${icon('check')}REAL · Батлагдсан</span>Найдвартай нотолгоо мэдэгдлийг дэмжсэн.</p><p><span class="verdict contradicted">${icon('close')}FAKE · Худал</span>Найдвартай нотолгоо мэдэгдлийг няцаасан.</p><p><span class="verdict mixed">${icon('mixed')}Төөрөгдүүлсэн</span>Чухал контекст дутуу, эсвэл хэсэгчлэн үнэн.</p><p><span class="verdict insufficient">${icon('unknown')}Нотолгоо хүрэлцээгүй</span>Дүгнэлт гаргах хангалттай баримт олдоогүй.</p></div><p class="dialog-small">Үзэл бодол, таамаг, хошигнолыг хүчээр үнэн эсвэл худал гэж шошголохгүй. Текст тодорхойгүй бол эх яриаг нягтлаарай.</p></dialog>
<dialog id="history-dialog"><div class="dialog-heading"><span class="eyebrow">ЭНЭ ТӨХӨӨРӨМЖИД</span><button class="icon-button" data-close aria-label="Хаах">${icon('close')}</button></div><h2>Хадгалсан сонсгол.</h2><p>Зөвхөн таны хадгалах үйлдлээр энэ браузерт үлдэнэ.</p><div id="history-list"></div></dialog>
<dialog id="extension-dialog"><div class="dialog-heading"><span class="eyebrow">TOIL · CHROME</span><button class="icon-button" data-close aria-label="Хаах">${icon('close')}</button></div><h2>Яриа байгаа газарт.</h2><p>Үзэж буй видеогоо үргэлжлүүл. Toil яриа, орчуулга, нотолгоог яг хажууд нь харуулна.</p><ol class="extension-steps"><li><strong>Өргөтгөлөө нээ.</strong><p>Chrome-ийн Extensions хэсгийн Developer mode-ийг асааж, Load unpacked-аар төслийн <code>dist/extension</code> хавтсыг сонгоно.</p></li><li><strong>Энэ төхөөрөмжтэй холбо.</strong><p>Toil-ийн тохиргоонд доорх нэг удаагийн кодыг оруулна.</p><div class="pairing-display"><code id="extension-pairing-code">—</code><button class="button secondary" id="copy-pairing-code">Код хуулах</button></div><p id="extension-pairing-expiry" class="dialog-small"></p></li><li><strong>Видеогоо үз. Toil-ийг дар.</strong><p>YouTube эсвэл мэдээний tab дээр өргөтгөлөө дарж «Энэ tab-ийг сонсох»-ыг сонгоно. Зөвшөөрсөн сайтад видео илрэхэд самбар өөрөө гарч ирнэ.</p></li></ol><p class="dialog-small">Холбоос хуулахгүй. Дууг сонсож эхлэхэд Chrome нэг удаагийн даралт шаарддаг. Live сонсголд серверийн API түлхүүр хэрэгтэй.</p><div class="dialog-actions"><button class="button secondary" id="extension-refresh">Код шинэчлэх</button><button class="button primary" data-close>Ойлголоо</button></div></dialog>
<dialog id="speaker-dialog"><div class="dialog-heading"><h2 id="speaker-heading">Яригчийн нэр</h2><button class="icon-button" data-close aria-label="Хаах">${icon('close')}</button></div><form id="speaker-form"><label for="speaker-input">Яригчийн нэр</label><input id="speaker-input" type="text" maxlength="80"><div id="speaker-options" data-no-i18n hidden></div><div class="dialog-actions"><button class="button secondary" id="automatic-speaker" type="button" hidden>Автомат</button><button class="button primary" type="submit">Хадгалах</button></div></form></dialog>
<div class="toast" id="toast" role="status" hidden></div><div class="sr-only" id="announcer" aria-live="polite" aria-atomic="true"></div>`;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
type Language = 'mn' | 'en' | 'auto';
type Segment = {
  id: string;
  text: string;
  ms: number;
  final: boolean;
  version: number;
  language?: Language;
  translation?: string;
  translationState?: string;
  checks: { claim: Claim; result: Result }[];
  manual?: boolean;
  previousUtteranceId?: string;
  speakerId?: string;
  speakerLabel?: string;
  checkState?: string;
  checkError?: string;
  node: HTMLElement;
  tasks: Set<AbortController>;
  latency?: Record<string, number>;
};
const segments = new Map<string, Segment>();
const speakerNames = new Map<string, string>();
let editingSpeaker: string | undefined;
let selectedSpeaker: string | undefined;
let sessionId = crypto.randomUUID(),
  generation = 0,
  mode: 'live' | 'demo' = 'live',
  active = false,
  paused = false;
let starting = false,
  sessionLanguage: Language = 'auto',
  sessionCutoffDate: string | undefined,
  connectionRevision = 0;
let operatorToken = '',
  evidenceConfigured = false,
  translationConfigured = false,
  audioConfigured = false,
  audioProvider = 'gemini',
  exampleMode = false,
  continuationConfigured = false;
let verdictFilter: VerdictFilter = 'all';
let followFeed = true,
  tab: 'transcript' | 'checks' = 'transcript',
  elapsed = 0;
let toastTimer: ReturnType<typeof setTimeout>;
const jobs: { segment: Segment; version: number; run: number; type: 'check' | 'translation' }[] =
  [];
const workers = { check: 0, translation: 0 };
const feed = $('#feed');
function showSourceStage(example = false) {
  $('#player-content').innerHTML =
    `<div class="source-idle">${example ? 'Жишээ' : 'Эх сурвалж'}</div>`;
}
const live = new LiveCapture(
  onCapture,
  () => {},
  (running) => {
    active = running;
    if (!running) {
      paused = false;
      $('#player-tag').innerHTML = '<i></i>Дууссан';
    }
    updateControls();
  },
  (features) => {
    experience?.setAudioFeatures(features);
  },
);
function toast(message: string) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 5000);
}
function setStatus(state: string, description: string) {
  experience?.setSession(state);
  const labels: Record<string, string> = {
    ready: 'Бэлэн',
    connecting: 'Холбож байна',
    listening: 'Сонсож байна',
    'waiting-audio': 'Яриа хүлээж байна',
    finishing: 'Сүүлийн яриаг хүлээж байна',
    paused: 'Түр зогссон',
    stopped: 'Сонсгол дууссан',
    'limit-reached': 'Хугацаа дууссан',
    error: 'Анхаарах зүйл байна',
    example: 'Жишээ',
  };
  $('#session-state').className = `status-pill ${state}`;
  $('#session-state span').textContent = labels[state] || state;
  $('#session-description').textContent = description;
  $('#session-description').hidden = ['ready', 'example', 'stopped'].includes(state);
}
function updateControls() {
  if (!active) experience?.setSession(paused ? 'paused' : 'ready');
  $('#choose-speaker').hidden = !active || live.finishing;
  $('#start-live').hidden = active;
  $<HTMLButtonElement>('#start-live').disabled = starting;
  $<HTMLButtonElement>('#pause-session').disabled = !active || live.finishing;
  $<HTMLButtonElement>('#stop-session').disabled = live.finishing || (!active && !starting);
  $('#pause-session').innerHTML = icon(paused ? 'play' : 'pause');
  $('#pause-session').setAttribute('aria-label', paused ? 'Үргэлжлүүлэх' : 'Түр зогсоох');
  $<HTMLSelectElement>('#audio-source').disabled = active || starting;
  $<HTMLSelectElement>('#source-language').disabled =
    active || starting || audioProvider === 'chimege' || audioProvider === 'local';
  $<HTMLButtonElement>('#export-session').disabled = segments.size === 0;
}
function cancelSession() {
  generation++;
  live.stop();
  active = false;
  paused = false;
  starting = false;
  jobs.length = 0;
  for (const segment of segments.values()) {
    segment.tasks.forEach((task) => task.abort());
    if (segment.checkState === 'checking') {
      segment.checkState = 'cancelled';
      segment.checks = segment.checks.filter(({ result }) => result.status !== 'provisional');
    }
    if (segment.translationState === 'loading') segment.translationState = 'cancelled';
    renderSegment(segment);
  }
  updateControls();
}
function resetSession(nextMode: 'live' | 'demo' = 'live') {
  cancelSession();
  segments.clear();
  speakerNames.clear();
  selectedSpeaker = undefined;
  updateSpeakerButton();
  $('#segment-list').replaceChildren();
  sessionId = crypto.randomUUID();
  mode = nextMode;
  sessionLanguage = nextMode === 'demo' ? 'mn' : 'auto';
  sessionCutoffDate =
    nextMode === 'live'
      ? DateOnlySchema.safeParse($<HTMLInputElement>('#cutoff-date').value).data
      : undefined;
  elapsed = 0;
  followFeed = true;
  $('#session-clock').textContent = '00:00';
  $('#example-notice').hidden = nextMode !== 'demo';
  $('#jump-live').hidden = true;
  $('#feed-mode').textContent =
    nextMode === 'demo' ? 'ЖИШЭЭ · МОНГОЛ ЯРИА' : 'ЯРИА · МОНГОЛ ОРЧУУЛГА';
  setStatus('ready', 'Үзэж буй tab дээрээ Toil-ийг нээгээрэй.');
  showSourceStage(nextMode === 'demo');
  updateCounts();
}
function updateCounts() {
  const count = [...segments.values()].reduce((total, s) => total + s.checks.length, 0);
  $('#transcript-count').textContent = String(segments.size);
  $('#claim-count').textContent = String(count);
  $('#feed-empty').hidden = segments.size > 0;
  const filtered = tab === 'checks' && verdictFilter !== 'all';
  const empty = ![...segments.values()].some((segment) =>
    segment.checks.some(({ result }) => visibleVerdict(result)),
  );
  const noChecks = $('#no-checks');
  noChecks.hidden = tab !== 'checks' || segments.size === 0 || !empty;
  noChecks.textContent = filtered ? mn.noResults : 'Одоогоор шалгах мэдэгдэл алга.';
  $('#feed-summary').textContent = segments.size
    ? `${segments.size} хэсэг · ${count} мэдэгдэл`
    : 'Таны хяналтад.';
  updateControls();
}
function verdictView(verdict: string): [string, string, string] {
  if (verdict === 'SUPPORTED' || verdict === 'MOSTLY_SUPPORTED')
    return [
      'supported',
      'check',
      verdict === 'MOSTLY_SUPPORTED' ? 'Ихэнхдээ батлагдсан' : 'REAL · Батлагдсан',
    ];
  if (verdict === 'CONTRADICTED') return ['contradicted', 'close', 'FAKE · Худал'];
  if (verdict === 'MIXED_OR_MISLEADING') return ['mixed', 'mixed', 'Төөрөгдүүлсэн'];
  return ['insufficient', 'unknown', 'Нотолгоо хүрэлцээгүй'];
}
function renderEvidenceSource(source: Result['evidence'][number]) {
  const { kind, stance } = evidenceLabels(source, mn);
  return `<a class="evidence-source" ${isSafeSourceUrl(source.url) ? `href="${escape(source.url)}" target="_blank" rel="noopener noreferrer"` : ''}><span class="source-monogram">${escape(source.domain.slice(0, 1).toUpperCase())}</span><span><strong>${escape(source.publisher || source.domain)}</strong><span>${escape(source.title)}</span><small>${source.publisher && source.publisher !== source.domain ? `${escape(source.domain)} · ` : ''}<span data-source-kind>${kind}</span></small><small><span>${escape(source.publishedAt || mn.undated)}</span> · <span data-source-stance>${stance}</span></small></span>${icon('external')}</a><p class="source-excerpt">${escape(source.excerpt)}<br><small>${mn.summary}</small></p>${source.provenanceNotes ? `<p class="source-provenance">${escape(source.provenanceNotes)}</p>` : ''}`;
}
function renderClaimResult(claim: Claim, result: Result, expanded: boolean, segmentMs: number) {
  const card = document.createElement('div');
  card.className = 'check-result';
  card.dataset.checkId = claim.id;
  if (result.status === 'provisional') {
    card.classList.add('pending-claim');
    card.innerHTML = `<span class="checking-label"><span class="spinner" aria-hidden="true"></span>Эх сурвалжаар нягталж байна</span><p class="verdict-reason">${escape(claim.normalizedClaim)}</p>`;
    return card;
  }
  const [color, symbol, label] = result.status === 'unavailable'
    ? ['insufficient', 'unknown', document.documentElement.lang === 'en' ? 'Check unavailable' : 'Шалгах боломжгүй']
    : verdictView(result.verdict);
  card.innerHTML = `<details class="evidence-details" data-role="details"><summary><span class="verdict ${color}" data-verdict="${escape(result.verdict)}">${icon(symbol)}${label}</span><span class="source-count">${result.evidence.length ? `${result.evidence.length} эх сурвалж` : 'Дэлгэрэнгүй'}${icon('chevron')}</span></summary><div class="evidence-expanded"><div class="checked-claim"><span>ШАЛГАСАН МЭДЭГДЭЛ</span><p>${escape(claim.normalizedClaim)}</p></div><p>${escape(result.fullExplanationMn)}</p><div class="source-list">${result.evidence.map(renderEvidenceSource).join('')}</div>${result.missingEvidence.length ? `<p class="missing-evidence">${escape(result.missingEvidence.join(' '))}</p>` : ''}<div class="grounding-content"></div><div class="check-metadata">Шалгасан: ${escape(new Date(result.createdAt).toLocaleTimeString('mn-MN', { hour: '2-digit', minute: '2-digit' }))}${typeof result.durationMs === 'number' ? ` · ${(result.durationMs / 1000).toFixed(1)} сек` : ''}${mode === 'demo' ? ' · Жишээ' : ''}</div></div></details><p class="verdict-reason">${escape(result.conciseReasonMn)}</p>`;
  const speaker = speakerName(claim.speakerId, claim.speakerLabel, document.documentElement.lang);
  if (speaker) {
    const attribution = document.createElement('span');
    attribution.className = 'check-metadata';
    attribution.dataset.claimSpeaker = '';
    attribution.textContent = speaker;
    card.querySelector('.checked-claim')!.append(attribution);
  }
  const cutoff = claim.temporalContext?.cutoffDate;
  if (cutoff) {
    const date = document.createElement('p');
    date.className = 'check-metadata';
    const label = document.createElement('span');
    label.textContent = 'Баримтын хугацааны хязгаар';
    date.append(label, ` · ${cutoff}`);
    card.querySelector('.checked-claim')!.append(date);
  }
  if (claim.videoTimestampMs < segmentMs) {
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'timestamp';
    start.dataset.claimTime = String(claim.videoTimestampMs);
    start.title = 'Видеоны энэ мөчид очих';
    start.textContent = timestamp(claim.videoTimestampMs);
    start.onclick = () => seek(claim.videoTimestampMs);
    card.querySelector('.checked-claim')!.append(start);
  }
  if (result.grounding) {
    const disclosure = document.createElement('details');
    disclosure.innerHTML = `<summary>Хайлтын эх хариу ба санал</summary><pre>${escape(result.grounding.originalResponseText)}</pre>`;
    for (const html of result.grounding.searchSuggestionsHtml)
      if (trustedSuggestion(html)) {
        const frame = document.createElement('iframe');
        frame.title = 'Google хайлтын санал';
        frame.sandbox.add('allow-popups', 'allow-popups-to-escape-sandbox');
        frame.srcdoc = suggestionDocument(html);
        disclosure.append(frame);
      }
    card.querySelector('.grounding-content')!.append(disclosure);
  }
  card.querySelector('details')!.open = expanded;
  return card;
}
function visibleVerdict(result: Result) {
  return tab !== 'checks' || matchesVerdictFilter(result, verdictFilter);
}
function updateSegmentVisibility(segment: Segment) {
  const visible = new Set(
    segment.checks.filter(({ result }) => visibleVerdict(result)).map(({ claim }) => claim.id),
  );
  segment.node.hidden = tab === 'checks' && visible.size === 0;
  segment.node.querySelectorAll<HTMLElement>('[data-check-id]').forEach((card) => {
    card.hidden = !visible.has(card.dataset.checkId!);
  });
}
function renderSegment(segment: Segment) {
  const node = segment.node;
  node.classList.toggle('partial', !segment.final);
  if (!node.querySelector('.original-text')) {
    node.innerHTML =
      '<div class="segment-meta"><button class="timestamp" title="Видеоны энэ мөчид очих"></button><button type="button" class="speaker-label timestamp" aria-label="Яригчийн нэр өөрчлөх" hidden></button><span class="segment-language"></span><span class="segment-final"></span></div><p class="original-text"></p><div class="segment-translation"></div><div class="segment-check"></div>';
    node.querySelector('button')!.addEventListener('click', () => seek(segment.ms));
    node.querySelector('.speaker-label')!.addEventListener('click', () => {
      if (segment.speakerId) showSpeakerDialog(segment.speakerId);
    });
  }
  node.querySelector('.original-text')!.textContent = segment.text;
  node.querySelector('.timestamp')!.textContent = timestamp(segment.ms);
  const speaker = node.querySelector<HTMLButtonElement>('.speaker-label')!;
  speaker.textContent =
    speakerName(segment.speakerId, segment.speakerLabel, document.documentElement.lang) || '';
  speaker.hidden = !segment.speakerId;
  node.querySelector('.segment-language')!.textContent =
    segment.language === 'mn' ? 'МН' : segment.language === 'en' ? 'EN' : 'АВТО';
  node.querySelector('.segment-final')!.textContent = segment.final ? '' : 'Хөрвүүлж байна…';
  const translation = node.querySelector<HTMLElement>('.segment-translation')!;
  translation.innerHTML = segment.translation
    ? `<span>МОНГОЛ ОРЧУУЛГА</span><p>${escape(segment.translation)}</p>`
    : segment.translationState === 'error'
      ? '<p class="inline-note">Орчуулга амжилтгүй. Эх яриа хадгалагдлаа.</p>'
      : segment.translationState === 'loading'
        ? '<p class="inline-note">Монгол хэл рүү орчуулж байна…</p>'
        : segment.translationState === 'cancelled'
          ? '<p class="inline-note">Орчуулгыг зогсоосон. Эх яриа хадгалагдлаа.</p>'
          : '';
  const checkNode = node.querySelector<HTMLElement>('.segment-check')!;
  const resultKey = JSON.stringify([
    segment.version,
    segment.speakerLabel,
    segment.checks.map(({ result }) => [result.claimId, result.createdAt, result.status]),
    segment.checkState,
    segment.checkError,
  ]);
  if (checkNode.dataset.key !== resultKey) {
    checkNode.dataset.key = resultKey;
    const open = new Set(
      Array.from(checkNode.querySelectorAll<HTMLElement>('[data-check-id]'))
        .filter((card) => card.querySelector('details')?.open)
        .map((card) => card.dataset.checkId),
    );
    const status = document.createElement('div');
    const cards = segment.checks.map(({ claim, result }) =>
      renderClaimResult(claim, result, open.has(claim.id), segment.ms),
    );
    if (segment.checkState === 'checking' && !cards.length)
      status.innerHTML =
        '<span class="checking-label"><span class="spinner"></span>Эх сурвалжаар нягталж байна</span>';
    else if (segment.checkState === 'not-claim')
      status.innerHTML = '<span class="not-claim">Баримтат мэдэгдэл биш</span>';
    else if (segment.checkState === 'duplicate')
      status.innerHTML = '<span class="not-claim">Өмнөх ижил мэдэгдэлтэй давхардсан.</span>';
    else if (segment.checkState === 'error')
      status.innerHTML = `<span class="inline-note">${escape(segment.checkError || 'Шалгалт амжилтгүй.')}</span><button class="retry-button">Дахин шалгах</button>`;
    else if (segment.checkState === 'cancelled')
      status.innerHTML = '<span class="not-claim">Шалгалтыг зогсоосон</span>';
    checkNode.replaceChildren(...cards, ...(status.childNodes.length ? [status] : []));
    status
      .querySelector('.retry-button')
      ?.addEventListener('click', () => enqueue(segment, 'check'));
  }
  if (followFeed)
    requestAnimationFrame(() => {
      if (followFeed) feed.scrollTop = feed.scrollHeight;
    });
  else $('#jump-live').hidden = false;
  updateSegmentVisibility(segment);
}
function receiveTranscript(
  id: string,
  text: string,
  final: boolean,
  ms: number,
  manual = false,
  speakerId?: string,
  previousUtteranceId?: string,
) {
  let segment = segments.get(id);
  if (!segment) {
    const node = document.createElement('article');
    node.className = 'transcript-row';
    node.dataset.segmentId = id;
    segment = {
      id,
      text,
      final,
      ms: Math.max(0, ms),
      version: 1,
      language: sessionLanguage,
      checks: [],
      manual,
      previousUtteranceId,
      speakerId,
      speakerLabel: speakerId ? speakerNames.get(speakerId) : undefined,
      node,
      tasks: new Set(),
    };
    segments.set(id, segment);
    $('#segment-list').append(node);
  } else {
    if (segment.final && segment.text === text) return;
    if (segment.text !== text) {
      segment.version++;
      segment.tasks.forEach((task) => task.abort());
      segment.checks = [];
      segment.translation = undefined;
      segment.translationState = undefined;
      segment.checkState = undefined;
      segment.checkError = undefined;
      segment.latency = undefined;
    }
    segment.text = text;
    segment.final = final;
    segment.previousUtteranceId = previousUtteranceId;
    segment.speakerId = speakerId;
    segment.speakerLabel = speakerId ? speakerNames.get(speakerId) : undefined;
  }
  renderSegment(segment);
  updateCounts();
  if (final) {
    if (mode === 'demo' || evidenceConfigured || segment.manual) enqueue(segment, 'check');
    if (segment.language !== 'mn' && mode === 'live') enqueue(segment, 'translation');
    $('#announcer').textContent = 'Ярианы шинэ хэсэг нэмэгдлээ.';
  }
  if (segments.size > 500) {
    const first = segments.values().next().value as Segment;
    first.tasks.forEach((task) => task.abort());
    first.node.remove();
    segments.delete(first.id);
    updateCounts();
    toast('Хамгийн сүүлийн 500 хэсгийг хадгалж байна. Экспорт хийж болно.');
  }
}
function onCapture(event: PanelEvent) {
  if (event.type === 'transcript')
    receiveTranscript(
      event.id,
      event.text,
      event.final,
      event.timestampMs,
      false,
      event.speakerId,
      event.previousUtteranceId,
    );
  if (event.type === 'remove-transcript') {
    const segment = segments.get(event.id);
    if (segment && !segment.final) {
      segment.node.remove();
      segments.delete(event.id);
      updateCounts();
    }
  }
  if (event.type === 'status' && event.state !== 'checking')
    setStatus(
      event.state,
      (event.state === 'listening' && !evidenceConfigured ? mn.transcriptionOnly : event.message) ||
        (event.state === 'listening'
          ? 'Яриаг тасралтгүй хөрвүүлж байна.'
          : 'Сонсгол зогссон. Ярианы мөр хадгалагдлаа.'),
    );
  if (event.type === 'status' && event.state === 'finishing') updateControls();
  if (event.type === 'level') {
    const level = Math.min(1, Math.max(0, event.level));
    $('#audio-indicator').classList.toggle('receiving', level > 0.025);
    $('#audio-indicator span').textContent =
      level > 0.025
        ? 'Аудио орж байна'
        : active
          ? paused
            ? 'Түр зогссон'
            : 'Дуу хүлээж байна'
          : 'Аудио хүлээж байна';
    $('#audio-indicator').style.setProperty('--level', String(level));
  }
}
function enqueue(segment: Segment, type: 'check' | 'translation') {
  if (
    jobs.some(
      (job) => job.segment === segment && job.version === segment.version && job.type === type,
    )
  )
    return;
  if (jobs.length >= 24) {
    if (type === 'check') {
      segment.checkState = 'error';
      segment.checkError = 'Шалгалтын дараалал дүүрсэн. Дахин шалгаж болно.';
    } else segment.translationState = 'error';
    renderSegment(segment);
    return;
  }
  if (type === 'check') {
    segment.checkState = 'checking';
    segment.checkError = undefined;
  } else segment.translationState = 'loading';
  jobs.push({ segment, version: segment.version, run: generation, type });
  experience?.setBusy(true);
  renderSegment(segment);
  drain();
}
function drain() {
  for (const type of ['check', 'translation'] as const)
    while (workers[type] < 2) {
      const index = jobs.findIndex((job) => job.type === type);
      if (index < 0) break;
      const job = jobs.splice(index, 1)[0];
      workers[type]++;
      void processJob(job).finally(() => {
        workers[type]--;
        drain();
        experience?.setBusy(jobs.length > 0 || workers.check > 0 || workers.translation > 0);
      });
    }
}
async function processJob(job: (typeof jobs)[number]) {
  const { segment, version, run, type } = job;
  if (run !== generation || version !== segment.version || segments.get(segment.id) !== segment)
    return;
  const controller = new AbortController();
  segment.tasks.add(controller);
  const timeout = setTimeout(() => controller.abort(), type === 'check' ? 135000 : 60000);
  const valid = () =>
    run === generation && version === segment.version && segments.get(segment.id) === segment;
  const current = () => valid() && !controller.signal.aborted;
  try {
    if (mode === 'live' && !(type === 'check' ? evidenceConfigured || segment.manual : translationConfigured))
      throw new Error(
        type === 'check'
          ? 'Эх сурвалж шалгахын тулд Gemini холболтыг тохируулна уу.'
          : 'Орчуулгын Gemini холболт тохируулаагүй.',
      );
    const began = performance.now();
    const precedingTurns =
      mode === 'live' && type === 'check'
        ? [...segments.values()]
            .filter((turn) => turn.final && turn.ms < segment.ms)
            .sort((a, b) => a.ms - b.ms)
            .slice(-4)
            .map((turn) => turn.text.trim().slice(-500))
            .filter(Boolean)
        : undefined;
    const previous = segment.previousUtteranceId
      ? segments.get(segment.previousUtteranceId)
      : undefined;
    const continuation =
      type === 'check' &&
      previous?.final &&
      (previous.speakerId === segment.speakerId ||
        ((!previous.speakerId || !segment.speakerId) &&
          !validManualSpeaker(previous.speakerId) &&
          !validManualSpeaker(segment.speakerId)))
        ? ContinuationSchema.safeParse({
            text: previous.text.slice(-500),
            utteranceId: previous.id,
            videoTimestampMs: previous.ms,
          }).data
        : undefined;
    const response = await fetch(type === 'check' ? '/api/check/stream' : '/api/translate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(operatorToken ? { Authorization: `Bearer ${operatorToken}` } : {}),
      },
      body: JSON.stringify(
        type === 'check'
          ? {
              text: segment.text,
              precedingTurns,
              continuation,
              extractClaims: !segment.manual,
              sessionId,
              mode,
              cutoffDate: sessionCutoffDate,
              videoTimestampMs: segment.ms,
            }
          : { text: segment.text, language: segment.language || 'auto' },
      ),
      signal: controller.signal,
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new Error(
        problem.error?.message ||
          (response.status === 429
            ? 'Хүсэлтийн хязгаарт хүрсэн. Түр хүлээгээд дахин шалгана уу.'
            : 'Үйлчилгээтэй холбогдсонгүй.'),
      );
    }
    if (type === 'translation') {
      const data = TranslationResponseSchema.parse(await response.json());
      if (current()) {
        segment.translation = data.translation ?? undefined;
        segment.translationState = 'done';
        segment.latency = {
          ...segment.latency,
          translationMs: Math.round(performance.now() - began),
        };
      }
    } else {
      if (!response.body) throw new Error('Шалгалтын хариу хоосон байна. Дахин оролдоно уу.');
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = '',
        terminal = false,
        receivedBytes = 0;
      const applyLine = (line: string) => {
        if (!line.trim() || !current()) return;
        const event = CheckEventSchema.parse(JSON.parse(line));
        if (event.type === 'provisional' || event.type === 'result') {
          const index = segment.checks.findIndex(({ claim }) => claim.id === event.claim.id);
          const record = {
            claim: {
              ...event.claim,
              speakerId: segment.speakerId,
              speakerLabel: segment.speakerLabel,
            },
            result: event.result,
          };
          if (index === -1) segment.checks.push(record);
          else segment.checks[index] = record;
          if (event.type === 'result') terminal = true;
        }
        if (event.type === 'skipped') {
          terminal = true;
          segment.checkState = segment.checks.length
            ? 'done'
            : event.reason === 'duplicate'
              ? 'duplicate'
              : 'not-claim';
        }
        if (event.type === 'error') throw new Error(event.message);
        renderSegment(segment);
        updateCounts();
      };
      while (true) {
        const { done, value } = await reader.read();
        receivedBytes += value?.byteLength || 0;
        if (receivedBytes > 1048576)
          throw new Error('Шалгалтын хариу хэт том байна. Дахин оролдоно уу.');
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        lines.forEach(applyLine);
        if (done) {
          applyLine(buffer);
          break;
        }
      }
      if (current() && !terminal)
        throw new Error('Шалгалтын холболт дүгнэлт ирэхээс өмнө тасарлаа. Дахин оролдоно уу.');
      if (current()) {
        if (segment.checks.some(({ result }) => result.status === 'provisional'))
          throw new Error('Зарим мэдэгдлийн дүгнэлт ирсэнгүй. Дахин оролдоно уу.');
        if (segment.checkState === 'checking') segment.checkState = 'done';
        segment.latency = { ...segment.latency, checkMs: Math.round(performance.now() - began) };
      }
    }
  } catch (error) {
    if (valid()) {
      if (type === 'check') {
        segment.checks = segment.checks.filter(({ result }) => result.status !== 'provisional');
        segment.checkState = 'error';
        segment.checkError = controller.signal.aborted
          ? 'Шалгалтын хугацаа дууслаа. Дахин оролдоно уу.'
          : error instanceof Error
            ? error.message
            : 'Шалгалтын алдаа.';
      } else segment.translationState = 'error';
    }
  } finally {
    clearTimeout(timeout);
    controller.abort();
    segment.tasks.delete(controller);
    if (valid()) {
      renderSegment(segment);
      updateCounts();
    }
  }
}
function showSettings() {
  $('#export-menu').hidden = true;
  $<HTMLDialogElement>('#settings-dialog').showModal();
  void refreshConnection();
}
async function refreshConnection() {
  const revision = ++connectionRevision;
  try {
    const cloud = location.protocol === 'https:' || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const response = await fetch(cloud ? '/api/cloud/bootstrap' : '/api/local/bootstrap', { cache: 'no-store', ...(cloud && operatorToken ? {headers: {Authorization: `Bearer ${operatorToken}`}} : {}) });
    if (!response.ok) throw new Error('Локал сервертэй холбогдсонгүй. Серверээ дахин эхлүүлнэ үү.');
    const data = await response.json();
    if (revision !== connectionRevision) return;
    if (!cloud) operatorToken = typeof data.operatorToken === 'string' ? data.operatorToken : '';
    $('#pairing-code').textContent =
      typeof data.pairingCode === 'string' && /^\d{6}$/.test(data.pairingCode)
        ? data.pairingCode
        : '—';
    $('#pairing-expiry').textContent =
      typeof data.pairingExpiresAt === 'string'
        ? `${new Date(data.pairingExpiresAt).toLocaleTimeString('mn-MN', { hour: '2-digit', minute: '2-digit' })} хүртэл хүчинтэй. Код нэг удаа ашиглагдана.`
        : 'Төлөв шинэчлэх товчоор код авна уу.';
    $('#extension-pairing-code').textContent = $('#pairing-code').textContent;
    $('#extension-pairing-expiry').textContent = $('#pairing-expiry').textContent;
    evidenceConfigured = data.liveConfigured === true;
    translationConfigured = data.translationConfigured === true;
    audioConfigured = data.audioConfigured === true;
    audioProvider = String(data.audioProvider || 'gemini');
    exampleMode = data.exampleMode === true;
    if (!exampleMode) {
      $('#start-demo').textContent = 'Оруулах';
      $('#empty-example').textContent = 'Бичлэг оруулах';
    }
    continuationConfigured = data.continuationContext === true;
    if (['chimege', 'local'].includes(audioProvider)) $<HTMLSelectElement>('#source-language').value = 'mn';
    for (const [id, configured] of [
      ['stt-status', audioConfigured],
      ['translation-status', translationConfigured],
      ['evidence-status', evidenceConfigured],
    ] as const) {
      $(`#${id}`).textContent = id === 'stt-status' ? (configured ? 'Бэлэн' : 'Моделийг шалгана уу') : (configured ? 'Түлхүүр тохируулсан' : 'Тохиргоо шаардлагатай');
      $(`#${id}`).classList.toggle('configured', configured);
    }
    $('#provider-state').textContent =
      audioProvider === 'local'
        ? `${audioConfigured ? `Монгол яриа танигч бэлэн · ${data.audioDevice || 'CPU'}` : `Яриа танигч бэлэн биш · ${data.audioError || 'Серверээ шалгана уу'}`}. ${evidenceConfigured ? 'Баримт шалгах холболт тохирсон.' : 'Баримт шалгах түлхүүр шаардлагатай.'}`
        : `${audioConfigured ? 'Gemini яриа танигч бэлэн.' : 'Gemini холболтыг шалгана уу.'} ${evidenceConfigured ? 'Баримт шалгах холболт тохирсон.' : 'Баримт шалгах түлхүүр шаардлагатай.'}`;
    updateControls();
  } catch (error) {
    if (revision !== connectionRevision) return;
    evidenceConfigured = false;
    translationConfigured = false;
    audioConfigured = false;
    continuationConfigured = false;
    $('#provider-state').textContent =
      error instanceof Error ? error.message : 'Холболт амжилтгүй.';
    ['stt-status', 'translation-status', 'evidence-status'].forEach((id) => {
      $(`#${id}`).textContent = 'Сервертэй холбогдоогүй';
      $(`#${id}`).classList.remove('configured');
    });
    updateControls();
  }
}
async function beginLive(file?: File) {
  if (!audioConfigured) {
    showSettings();
    return;
  }
  const source = $<HTMLSelectElement>('#audio-source').value;
  if (source === 'file' && !file) {
    $<HTMLInputElement>('#audio-file').click();
    return;
  }
  if (active || starting) return;
  resetSession('live');
  const run = generation;
  starting = true;
  sessionLanguage = $<HTMLSelectElement>('#source-language').value as Language;
  updateControls();
  try {
    const options = {
      language: sessionLanguage,
      linkContinuousChunks: continuationConfigured,
      offsetMs: Number($<HTMLInputElement>('#sync-offset').value || 0) * 1000,
    };
    if (file) {
      await live.startFile(operatorToken, file, options);
      if (run !== generation) return;
      if (live.mediaElement) {
        live.mediaElement.className = 'uploaded-media';
        live.mediaElement.controls = false;
        $('#player-content').append(live.mediaElement);
      }
      $('#media-title').textContent = file.name;
    } else
      await live.start(operatorToken, {
        ...options,
        source: source === 'microphone' ? 'microphone' : 'tab',
      });
    if (run !== generation) return;
    if (live.running) {
      active = true;
      $('#player-tag').innerHTML = '<i></i>Сонсож байна';
    }
  } catch (error) {
    if (run === generation)
      setStatus('error', error instanceof Error ? error.message : 'Сонсгол эхлүүлж чадсангүй.');
  } finally {
    if (run === generation) {
      starting = false;
      updateControls();
    }
  }
}
function startExample() {
  if (!exampleMode) {
    $<HTMLSelectElement>('#audio-source').value = 'file';
    void beginLive();
    return;
  }
  resetSession('demo');
  sessionLanguage = 'mn';
  showSourceStage(true);
  $('#media-title').textContent = 'Монгол Улс ба НҮБ · Жишээ';
  $('#player-tag').innerHTML = '<i></i>Жишээ';
  setStatus('example', 'Урьдчилан нягталсан мэдэгдлүүд. Аудио дамжуулахгүй.');
  demoClaims.forEach((text, i) => receiveTranscript(`example-${i}`, text, true, i * 6000));
}
function seek(ms: number) {
  if (live.mediaElement) live.seekTo(ms);
  else
    toast(
      `${timestamp(ms)} · ${mode === 'demo' ? 'Жишээ ярианы цаг.' : 'Аудио сонсож эхэлснээс хойших цаг. Эх tab дээрээ видеогоо удирдана уу.'}`,
    );
}
function selectTab(next: typeof tab) {
  tab = next;
  for (const name of ['transcript', 'checks'] as const) {
    const button = $(`#tab-${name}`);
    button.classList.toggle('active', next === name);
    button.setAttribute('aria-selected', String(next === name));
    button.tabIndex = next === name ? 0 : -1;
  }
  feed.setAttribute('aria-labelledby', `tab-${next}`);
  $('#verdict-filter').hidden = next !== 'checks';
  $('#feed-mode').hidden = next === 'checks';
  segments.forEach(updateSegmentVisibility);
  updateCounts();
}
function completedChecks(checks: Segment['checks']) {
  return checks.filter(({ result }) => result.status !== 'provisional');
}
function serializableSegments() {
  return [...segments.values()].map((segment) => {
    const checks = completedChecks(segment.checks);
    return {
      id: segment.id,
      text: segment.text,
      ms: segment.ms,
      final: segment.final,
      version: segment.version,
      language: segment.language,
      translation: segment.translation,
      translationState: segment.translationState,
      checks,
      claim: checks[0]?.claim,
      result: checks[0]?.result,
      manual: segment.manual,
      previousUtteranceId: segment.previousUtteranceId,
      speakerId: segment.speakerId,
      speakerLabel: segment.speakerLabel,
      checkState: segment.checkState,
      checkError: segment.checkError,
      latency: segment.latency,
    };
  });
}
function download(format: 'json' | 'text') {
  const data = {
    schemaVersion: '2',
    brand: 'Toil',
    sessionId,
    mode,
    exportedAt: new Date().toISOString(),
    cutoffDate: sessionCutoffDate,
    timestampBasis: 'audio-session-with-manual-offset',
    segments: serializableSegments(),
  };
  const content =
    format === 'json'
      ? JSON.stringify(data, null, 2)
      : (mode === 'demo' ? 'ЖИШЭЭ СОНСГОЛ\n\n' : '') +
        (sessionCutoffDate ? `Баримтын хугацааны хязгаар · ${sessionCutoffDate}\n\n` : '') +
        data.segments
          .map(
            (s) =>
              `${timestamp(s.ms)} ${s.speakerId ? `${speakerName(s.speakerId, s.speakerLabel)} · ` : ''}${s.text}${s.translation ? `\n${s.translation}` : ''}${s.checks.map(({ claim, result }) => `\n${claim.normalizedClaim}\n${verdictView(result.verdict)[2]} — ${result.conciseReasonMn}\n${result.evidence.map((e) => `${e.title}: ${e.url}`).join('\n')}`).join('')}`,
          )
          .join('\n\n');
  const url = URL.createObjectURL(
    new Blob([content], {
      type: format === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
    }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `toil-${mode}-${new Date().toISOString().slice(0, 10)}.${format === 'json' ? 'json' : 'txt'}`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  $('#export-menu').hidden = true;
}
type Saved = {
  id: string;
  title: string;
  date: string;
  mode: 'demo' | 'live';
  cutoffDate?: string;
  segments: ReturnType<typeof serializableSegments>;
};
function savedSessions(): Saved[] {
  try {
    const data = JSON.parse(localStorage.getItem('toil-sessions-v2') || '[]');
    return Array.isArray(data)
      ? data
          .filter(
            (item) =>
              item &&
              typeof item.id === 'string' &&
              typeof item.title === 'string' &&
              typeof item.date === 'string' &&
              ['demo', 'live'].includes(item.mode) &&
              Array.isArray(item.segments) &&
              item.segments.length <= 500 &&
              item.segments.every(
                (segment: any) =>
                  segment &&
                  typeof segment.id === 'string' &&
                  typeof segment.text === 'string' &&
                  segment.text.length <= 4000 &&
                  (segment.previousUtteranceId === undefined ||
                    typeof segment.previousUtteranceId === 'string') &&
                  Number.isFinite(segment.ms) &&
                  segment.ms >= 0 &&
                  typeof segment.final === 'boolean' &&
                  Number.isInteger(segment.version) &&
                  (!segment.translation || typeof segment.translation === 'string') &&
                  (!segment.checkError || typeof segment.checkError === 'string') &&
                  (segment.speakerId === undefined ||
                    validManualSpeaker(segment.speakerId) ||
                    (typeof segment.speakerId === 'string' &&
                      /^capture-\d+\/speaker-(?:[1-9]|1[0-2])$/u.test(segment.speakerId))) &&
                  (segment.speakerLabel === undefined ||
                    (typeof segment.speakerLabel === 'string' &&
                      segment.speakerLabel.length <= 80)) &&
                  (segment.checks === undefined ||
                    (Array.isArray(segment.checks) &&
                      segment.checks.every(
                        (record: unknown) => CheckRecordSchema.safeParse(record).success,
                      ))) &&
                  (!segment.claim || ClaimSchema.safeParse(segment.claim).success) &&
                  (!segment.result || FactCheckResultSchema.safeParse(segment.result).success),
              ),
          )
          .slice(0, 10)
      : [];
  } catch {
    return [];
  }
}
function renderHistory() {
  const saved = savedSessions();
  $('#saved-count').textContent = String(saved.length);
  $('#history-list').innerHTML = saved.length
    ? saved
        .map(
          (item) =>
            `<div class="saved-row"><button data-open="${escape(item.id)}"><strong>${escape(item.title)}</strong><span>${escape(new Date(item.date).toLocaleDateString('mn-MN'))} · ${item.segments.length} хэсэг ${item.mode === 'demo' ? '· Жишээ' : ''}</span></button><button class="icon-button" data-delete="${escape(item.id)}" aria-label="Сонсгол устгах">${icon('trash')}</button></div>`,
        )
        .join('')
    : '<div class="history-empty">Хадгалсан сонсгол алга.<br>Экспорт цэсээс энэ төхөөрөмжид хадгалж болно.</div>';
  $('#history-list')
    .querySelectorAll<HTMLElement>('[data-open]')
    .forEach(
      (button) =>
        (button.onclick = () => {
          const item = saved.find((s) => s.id === button.dataset.open)!;
          resetSession(item.mode);
          sessionCutoffDate =
            item.mode === 'live' ? DateOnlySchema.safeParse(item.cutoffDate).data : undefined;
          for (const record of item.segments) {
            const node = document.createElement('article');
            node.className = 'transcript-row';
            node.dataset.segmentId = record.id;
            const segment: Segment = {
              ...record,
              checks: completedChecks(
                record.checks ??
                  (record.claim && record.result
                    ? [{ claim: record.claim, result: record.result }]
                    : []),
              ),
              checkState: record.checkState === 'checking' ? 'cancelled' : record.checkState,
              translationState:
                record.translationState === 'loading' ? 'cancelled' : record.translationState,
              node,
              tasks: new Set(),
            };
            if (segment.speakerId && segment.speakerLabel)
              speakerNames.set(segment.speakerId, segment.speakerLabel);
            segments.set(segment.id, segment);
            $('#segment-list').append(node);
            renderSegment(segment);
          }
          updateCounts();
          setStatus('stopped', 'Хадгалсан сонсголыг нээлээ.');
          $<HTMLDialogElement>('#history-dialog').close();
        }),
    );
  $('#history-list')
    .querySelectorAll<HTMLElement>('[data-delete]')
    .forEach(
      (button) =>
        (button.onclick = () => {
          localStorage.setItem(
            'toil-sessions-v2',
            JSON.stringify(saved.filter((s) => s.id !== button.dataset.delete)),
          );
          renderHistory();
        }),
    );
}
$('#extension-connect').addEventListener('click', () => {
  $<HTMLDialogElement>('#extension-dialog').showModal();
  void refreshConnection();
});
const sourceLinks = document.createElement('details');
sourceLinks.className = 'source-link-disclosure';
sourceLinks.innerHTML =
  '<summary>Видео эсвэл эфирийн холбоос нээх</summary><form id="source-form"><label class="sr-only" for="source-url">Бичлэгийн холбоос</label><input id="source-url" type="url" placeholder="YouTube, парламент эсвэл мэдээний холбоос" autocomplete="off" required/><button type="submit">Нээх ↗</button></form><p>Холбоос шинэ tab-д нээгдэнэ. Тэнд Toil өргөтгөлөө дарж сонсоно. Эндээс сонсох бол тухайн tab-аа хуваалцаарай.</p>';
$('#player').after(sourceLinks);
$('#source-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $<HTMLInputElement>('#source-url').value.trim();
  if (!isSafeSourceUrl(value))
    return toast('HTTPS ашигласан, нийтэд нээлттэй бичлэгийн зөв холбоос оруулна уу.');
  const url = new URL(value);
  window.open(url.href, '_blank', 'noopener,noreferrer');
  toast('Шинэ tab дээр Toil өргөтгөлөө дарж энэ бичлэгийг сонсоорой.');
});
$('#extension-refresh').addEventListener('click', () => void refreshConnection());
$('#copy-pairing-code').addEventListener('click', async () => {
  const code = $('#extension-pairing-code').textContent || '';
  if (!/^\d{6}$/.test(code)) return toast('Сервертэй холбогдоод кодоо шинэчилнэ үү.');
  try {
    await navigator.clipboard.writeText(code);
    toast('Холбох кодыг хууллаа.');
  } catch {
    const range = document.createRange();
    range.selectNodeContents($('#extension-pairing-code'));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    toast('Кодыг сонголоо. Ctrl+C дарж хуулна уу.');
  }
});
$('#start-live').addEventListener('click', () => void beginLive());
$('#audio-file').addEventListener('change', () => {
  const input = $<HTMLInputElement>('#audio-file');
  if (input.files?.[0]) void beginLive(input.files[0]);
  input.value = '';
});
$('#audio-source').addEventListener('change', () => {
  const source = $<HTMLSelectElement>('#audio-source').value;
  $('#capture-hint').innerHTML =
    `${icon('info')}${source === 'microphone' ? 'Микрофоны зөвшөөрөл хүснэ. Ойр орчны яриа сонсогдоно.' : source === 'file' ? 'Файлыг тоглуулж байх үед яриаг тасралтгүй хөрвүүлнэ. Файлыг серверт бүхлээр нь хадгалахгүй.' : 'Тоглож буй tab-аа сонгоод <strong>Share tab audio</strong>-г асаана. Өргөтгөлтэй бол тухайн хуудаснаасаа шууд эхлүүлнэ.'}`;
  $('#start-live').innerHTML =
    `${source === 'file' ? uploadIcon : source === 'microphone' ? micIcon : icon('play')}${source === 'file' ? 'Файл сонгох' : 'Эхлэх'}`;
});
$('#pause-session').addEventListener('click', async () => {
  if (!active) return;
  const run = generation;
  try {
    if (paused) await live.resume();
    else live.pause();
    if (run !== generation || !live.running || live.finishing) return;
    paused = live.paused;
    setStatus(
      paused ? 'paused' : 'listening',
      paused ? 'Дахин тоглуулахад сонсгол үргэлжилнэ.' : 'Яриаг тасралтгүй хөрвүүлж байна.',
    );
    updateControls();
  } catch {
    if (run === generation && !live.finishing)
      setStatus('error', 'Сонсголыг үргэлжлүүлж чадсангүй. Дахин эхлүүлнэ үү.');
  }
});
$('#stop-session').addEventListener('click', () => {
  if (live.running) {
    live.finishListening();
    return;
  }
  cancelSession();
  $('#player-tag').innerHTML = '<i></i>Дууссан';
  setStatus('stopped', 'Ярианы мөр болон дууссан шалгалтууд хадгалагдлаа.');
});
$('#new-session').addEventListener('click', () => {
  resetSession();
  toast('Шинэ сонсгол бэлэн.');
});
$('#mobile-new').addEventListener('click', () => {
  resetSession();
  toast('Шинэ сонсгол бэлэн.');
});
$('#start-demo').addEventListener('click', startExample);
$('#empty-example').addEventListener('click', startExample);
$('#workspace-nav').addEventListener('click', () => feed.focus());
for (const id of ['settings-button', 'mobile-settings', 'connection-button'])
  $(`#${id}`).addEventListener('click', showSettings);
$<HTMLInputElement>('#cutoff-date').addEventListener('change', (event) => {
  if (!active && !starting && !segments.size && mode === 'live')
    sessionCutoffDate = DateOnlySchema.safeParse(
      (event.currentTarget as HTMLInputElement).value,
    ).data;
});
$('#refresh-connection').addEventListener('click', () => void refreshConnection());
$('#method-button').addEventListener('click', () =>
  $<HTMLDialogElement>('#method-dialog').showModal(),
);
const settingsMethod = document.createElement('button');
settingsMethod.type = 'button';
settingsMethod.className = 'text-button';
settingsMethod.textContent = 'Баримт шалгах зарчим';
settingsMethod.addEventListener('click', () => {
  $<HTMLDialogElement>('#settings-dialog').close();
  $<HTMLDialogElement>('#method-dialog').showModal();
});
$('#settings-dialog .dialog-actions').before(settingsMethod);
const cloudAccess = document.createElement('div');
cloudAccess.hidden = location.protocol !== 'https:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
cloudAccess.innerHTML = '<label class="offset-label" for="cloud-token">Серверийн хандалтын токен</label><input id="cloud-token" type="password" autocomplete="off" placeholder="Toil access token"/><button type="button" class="text-button" id="cloud-connect">Холбох</button>';
$('#settings-dialog .dialog-actions').before(cloudAccess);
$('#cloud-connect').addEventListener('click', () => {
  const input = $<HTMLInputElement>('#cloud-token');
  operatorToken = input.value.trim();
  input.value = '';
  void refreshConnection();
});
const pairingDetails = document.createElement('details');
pairingDetails.className = 'dialog-small';
pairingDetails.innerHTML =
  '<summary>Chrome өргөтгөл холбох</summary><p>Chrome-д <code>dist/extension</code>-ийг Load unpacked-аар нээгээд өргөтгөлийн тохиргоонд энэ кодыг оруулна.</p><p><strong>Холбох код: <code id="pairing-code">—</code></strong><br><span id="pairing-expiry">Төлөв шинэчлэх товчоор код авна уу.</span></p><button class="text-button" id="revoke-pairings" type="button">Өргөтгөлийн холболтуудыг салгах</button>';
$('#settings-dialog .dialog-actions').before(pairingDetails);
$('#revoke-pairings').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('#revoke-pairings');
  button.disabled = true;
  try {
    const response = await fetch('/api/local/pairings', {
      method: 'DELETE',
      headers: operatorToken ? { Authorization: `Bearer ${operatorToken}` } : {},
    });
    if (!response.ok) throw new Error('Өргөтгөлийн холболт салгаж чадсангүй.');
    await refreshConnection();
    toast('Өргөтгөлийн холболтуудыг салгалаа.');
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Холболт салгаж чадсангүй.');
  } finally {
    button.disabled = false;
  }
});
$('#history-button').addEventListener('click', () => {
  renderHistory();
  $<HTMLDialogElement>('#history-dialog').showModal();
});
$('#mobile-history').addEventListener('click', () => {
  renderHistory();
  $<HTMLDialogElement>('#history-dialog').showModal();
});
document
  .querySelectorAll<HTMLElement>('[data-close]')
  .forEach((button) => button.addEventListener('click', () => button.closest('dialog')!.close()));
document.querySelectorAll('dialog').forEach((dialog) =>
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        dialog.close();
    }
  }),
);
function updateSpeakerButton() {
  const button = $('#choose-speaker');
  const label = selectedSpeaker && speakerNames.get(selectedSpeaker);
  button.toggleAttribute('data-no-i18n', !!label);
  button.textContent = label || 'Яригч сонгох';
}
function showSpeakerDialog(speakerId?: string) {
  editingSpeaker = speakerId;
  $('#speaker-heading').textContent = speakerId ? 'Яригчийн нэр' : 'Яригч сонгох';
  $('#automatic-speaker').hidden = !!speakerId;
  const input = $<HTMLInputElement>('#speaker-input');
  input.required = validManualSpeaker(speakerId);
  input.value = speakerNames.get(speakerId || selectedSpeaker || '') || '';
  const choices = speakerId ? [] : speakerChoices(speakerNames.values(), input.value);
  const options = $('#speaker-options');
  options.hidden = !choices.length;
  options.replaceChildren(
    ...choices.map((name) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button secondary';
      button.textContent = name;
      button.addEventListener('click', () => selectSpeaker(name));
      return button;
    }),
  );
  $<HTMLDialogElement>('#speaker-dialog').showModal();
}
function selectSpeaker(label?: string) {
  if (!active || live.finishing) return;
  selectedSpeaker = label
    ? ([...speakerNames].find(([id, name]) => validManualSpeaker(id) && name === label)?.[0] ??
      newManualSpeaker())
    : undefined;
  if (selectedSpeaker && label) speakerNames.set(selectedSpeaker, label);
  live.selectSpeaker(selectedSpeaker);
  updateSpeakerButton();
  $<HTMLDialogElement>('#speaker-dialog').close();
}
$('#choose-speaker').addEventListener('click', () => showSpeakerDialog());
$('#automatic-speaker').addEventListener('click', () => selectSpeaker());
$('#speaker-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const speakerId = editingSpeaker;
  const label =
    $<HTMLInputElement>('#speaker-input').value.replace(/\s+/gu, ' ').trim().slice(0, 80) ||
    undefined;
  if (!speakerId) {
    selectSpeaker(label);
    return;
  }
  if (validManualSpeaker(speakerId) && !label) return;
  if (label) speakerNames.set(speakerId, label);
  else speakerNames.delete(speakerId);
  for (const segment of segments.values()) {
    if (segment.speakerId !== speakerId) continue;
    segment.speakerLabel = label;
    for (const { claim } of segment.checks) claim.speakerLabel = label;
    renderSegment(segment);
  }
  updateSpeakerButton();
  $<HTMLDialogElement>('#speaker-dialog').close();
});
$('#manual-check').addEventListener('click', () => {
  $('#manual-mode-label').textContent =
    mode === 'demo'
      ? 'Жишээ горим · урьдчилан нягталсан сан. Бусад мэдэгдэлд нотолгоо хүрэлцээгүй гэж харуулна.'
      : 'Шууд горим · албан ёсны бүртгэл болон эх сурвалжийн хайлт.';
  $<HTMLDialogElement>('#manual-dialog').showModal();
  $<HTMLTextAreaElement>('#manual-text').focus();
});
$('#manual-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $<HTMLTextAreaElement>('#manual-text').value.trim();
  if (text.length < 3) return;
  receiveTranscript(crypto.randomUUID(), text, true, elapsed, true);
  $<HTMLDialogElement>('#manual-dialog').close();
  $<HTMLTextAreaElement>('#manual-text').value = '';
});
for (const name of ['transcript', 'checks'] as const)
  $(`#tab-${name}`).addEventListener('click', () => selectTab(name));
$<HTMLSelectElement>('#verdict-filter').addEventListener('change', (event) => {
  const value = (event.currentTarget as HTMLSelectElement).value;
  verdictFilter = verdictFilters.find((filter) => filter === value) ?? 'all';
  segments.forEach(updateSegmentVisibility);
  updateCounts();
});
$('.panel-tabs').addEventListener('keydown', (event) => {
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    selectTab(
      event.key === 'Home'
        ? 'transcript'
        : event.key === 'End'
          ? 'checks'
          : tab === 'transcript'
            ? 'checks'
            : 'transcript',
    );
    $(`#tab-${tab}`).focus();
  }
});
feed.addEventListener(
  'scroll',
  () => {
    followFeed = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 65;
    $('#jump-live').hidden = followFeed || segments.size === 0;
  },
  { passive: true },
);
$('#jump-live').addEventListener('click', () => {
  followFeed = true;
  feed.scrollTo({
    top: feed.scrollHeight,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
  $('#jump-live').hidden = true;
});
$('#export-session').addEventListener('click', () => {
  $('#export-menu').hidden = !$('#export-menu').hidden;
  $('#export-session').setAttribute('aria-expanded', String(!$('#export-menu').hidden));
});
document.addEventListener('click', (event) => {
  if (!(event.target as Element).closest('.export-wrap')) {
    $('#export-menu').hidden = true;
    $('#export-session').setAttribute('aria-expanded', 'false');
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') $('#export-menu').hidden = true;
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'n' &&
    !(event.target as Element).closest('input,textarea')
  ) {
    event.preventDefault();
    resetSession();
  }
});
$('#export-json').addEventListener('click', () => download('json'));
$('#export-text').addEventListener('click', () => download('text'));
$('#save-session').addEventListener('click', () => {
  try {
    const saved = savedSessions().filter((s) => s.id !== sessionId);
    saved.unshift({
      id: sessionId,
      title: [...segments.values()][0]?.text.slice(0, 65) || 'Сонсгол',
      date: new Date().toISOString(),
      mode,
      cutoffDate: sessionCutoffDate,
      segments: serializableSegments(),
    });
    localStorage.setItem('toil-sessions-v2', JSON.stringify(saved.slice(0, 10)));
    renderHistory();
    $('#export-menu').hidden = true;
    toast('Энэ төхөөрөмжид хадгаллаа.');
  } catch {
    toast('Браузерын хадгалах зай хүрэлцэхгүй байна. Экспорт хийж болно.');
  }
});
setInterval(() => {
  if (active && !paused) {
    elapsed = live.currentTimeMs;
    $('#session-clock').textContent = timestamp(elapsed);
  }
}, 1000);
window.addEventListener('beforeunload', () => {
  cancelSession();
  experience?.destroy();
  interfaceLanguage?.destroy();
});
const experience = mountExperience();
const interfaceLanguage = mountInterfaceLanguage();
showSourceStage();
setStatus('ready', '');
renderHistory();
void refreshConnection();
const speechReadyPoll = window.setInterval(async () => {
  if (audioConfigured || audioProvider !== 'local') return;
  try {
    const response = await fetch('/api/health', {cache: 'no-store'});
    if (response.ok && (await response.json()).audioConfigured === true) {
      window.clearInterval(speechReadyPoll);
      void refreshConnection();
    }
  } catch { /* The settings panel already shows connection failures. */ }
}, 2500);
