import css from './panel.css';
import inTruthCss from './intruth-overlay.css';
import inTruthAdapterCss from './intruth-adapter.css';
import { copy, verdictKey, type Copy } from './i18n.js';
import { icon } from './icons.js';
import { speakerChoices, speakerName } from './speakers.js';
import { evidenceLabels } from './evidence-labels.js';
import { matchesVerdictFilter, verdictFilters, type VerdictFilter } from './verdict-filter.js';
import {
  escape as e,
  safeUrl,
  timestamp,
  downloadReport,
  trustedSuggestion,
  suggestionDocument,
} from './export.js';
import type { Entry, PanelEvent, PanelActions, Evidence } from './types.js';
// Brief UI labels only; preserve the original evidence descriptions and
// accessible action names, and never shorten the underlying claim.
const compactCopy = (lang: string): Copy => ({
  ...copy(lang),
  ...(lang === 'en' ? {
    ready: 'Ready', searching: 'Checking', empty: 'No claims yet',
    provisional: 'Checking', supported: 'Supported', mostly: 'Mostly supported',
    contradicted: 'Contradicted', mixed: 'Context needed', insufficient: 'Unverified',
    evidence: 'Evidence', export: 'Export', demoNotice: 'Demo · Not live',
    sessionOnly: 'Session only', font: 'Text size', filterVerdicts: 'Verdicts',
    noResults: 'No matches', chooseSpeaker: 'Speaker',
  } : {
    ready: 'Бэлэн', searching: 'Нягталж байна', empty: 'Мэдэгдэл алга',
    provisional: 'Нягталж байна', supported: 'Дэмжигдсэн', mostly: 'Ихэнхдээ зөв',
    contradicted: 'Зөрчилтэй', mixed: 'Утга дутуу', insufficient: 'Нотолгоо дутуу',
    transcript: 'Яриа', evidence: 'Нотолгоо', export: 'Татах',
    demoNotice: 'Жишээ · Шууд биш', sessionOnly: 'Зөвхөн энэ сессэд',
    filterVerdicts: 'Дүгнэлт', noResults: 'Үр дүн алга', chooseSpeaker: 'Яригч',
  }),
});
export class EvidencePanel {
  readonly root: ShadowRoot;
  entries: Entry[] = [];
  transcripts = new Map<
    string,
    { text: string; final: boolean; timestampMs: number; speakerId?: string; speakerLabel?: string }
  >();
  private words: Copy;
  private activeTab = 'feed';
  private filter: VerdictFilter = 'all';
  private retryable = new Set<string>();
  private expanded = new Set<string>();
  private renderedCards = new WeakMap<HTMLElement, string>();
  private minimized = false;
  private focused = false;
  private level = 0;
  private modal = '';
  private state = 'ready';
  private transcriptionOnly = false;
  private activeSpeaker?: string;
  private knownSpeakers: string[] = [];
  private demo: boolean;
  private actions: PanelActions;
  private embedded: boolean;
  private lang = 'mn';
  private transcriptLang = 'mn';
  private eventsBound = false;
  private releasePosition?: () => void;
  private returnFocus: HTMLElement | null = null;
  constructor(
    readonly host: HTMLElement,
    actions: PanelActions,
    options: { demo?: boolean; embedded?: boolean; language?: string } = {},
  ) {
    this.demo = options.demo ?? true;
    this.embedded = options.embedded ?? false;
    this.lang = options.language || 'mn';
    this.words = compactCopy(this.lang);
    this.actions = actions;
    host.lang = this.lang;
    this.root = host.attachShadow({ mode: 'open' });
    this.mount();
  }
  private mount() {
    this.releasePosition?.();
    const w = this.words;
    // InTruth's original header, transcript, claims and verdict sections
    // (Risha Panigrahi, licensed in docs/INTRUTH-LICENSE.txt). Only the
    // bindings are adapted to Toil's existing event and evidence pipeline.
    this.root.innerHTML = `<style>${css}\n${inTruthCss}\n${inTruthAdapterCss}</style><section id="rtfc-panel" class="panel" aria-label="${w.lens}">
 <header id="rtfc-header" class="panel-head ${this.embedded ? '' : 'drag-handle'}" ${this.embedded ? '' : `tabindex="0" title="${w.move}" aria-label="${w.move}"`}>
 <span><span class="rtfc-dot dot"></span>Toil</span><div class="rtfc-header-actions">
 <button id="rtfc-settings" data-action="settings" aria-label="${w.settings}" title="${w.settings}">⚙</button>
 <button id="rtfc-export" data-action="export" title="${w.export}">↓ ${w.export}</button>
 ${this.embedded ? '' : `<button id="rtfc-close" data-action="close" aria-label="${w.close}">✕</button>`}
 </div></header>
 <div id="rtfc-settings-drawer" class="hidden">
 <div class="rtfc-setting-row"><span class="rtfc-setting-label">${this.lang === 'en' ? 'Panel size' : 'Самбарын хэмжээ'}</span><div class="rtfc-setting-options"><button data-panel-size="320">S</button><button data-panel-size="340" class="active">M</button><button data-panel-size="420">L</button></div></div>
 <div class="rtfc-setting-row"><span class="rtfc-setting-label">${w.font}</span><div class="rtfc-setting-options"><button data-panel-font="small">S</button><button data-panel-font="normal" class="active">M</button><button data-panel-font="large">L</button></div></div>
 <div class="rtfc-setting-row"><span class="rtfc-setting-label">${w.filterVerdicts}</span><div class="rtfc-setting-options">${verdictFilters.map(filter => `<button data-panel-filter="${filter}" aria-pressed="false">${w[filter]}</button>`).join('')}</div></div>
 ${this.actions.settings ? `<button class="rtfc-toggle-btn" data-action="connection">${this.lang === 'en' ? 'Connection settings' : 'Холболтын тохиргоо'}</button>` : ''}
 </div>
 <div class="status-message hidden rtfc-error-toast" role="status" data-message></div>
 <div id="rtfc-body">
 <div id="rtfc-claims-section"><div class="rtfc-section-header"><span class="rtfc-section-label">${this.lang === 'en' ? 'Live claims' : 'Шууд мэдэгдэл'}</span><span class="subtle" data-count>0</span></div><ul id="rtfc-claim-feed"></ul></div>
 <div id="rtfc-transcript-section">
 <div class="rtfc-section-header"><button class="rtfc-toggle-btn" data-tab="transcript" id="transcript-tab" aria-label="${w.transcript}" aria-controls="panel-feed">${w.transcript} ▾</button><div class="status-line"><span data-status>${w.ready}</span>${this.actions.chooseSpeaker ? `<button class="seek" data-action="choose-speaker" hidden>${w.chooseSpeaker}</button>` : ''}<span class="status-time" data-time>00:00</span></div></div>
 <div id="rtfc-transcript-feed"></div><p id="rtfc-interim" class="live-text" data-live>${w.empty}</p>
 <div class="audio-line sr-only"><div class="wave" aria-hidden="true">${Array.from({ length: 18 }, () => '<i></i>').join('')}</div><button class="privacy" data-action="privacy">${icon('shield')}${w.privacy}</button></div>
 </div>
 <div id="rtfc-verdicts-section"><div class="rtfc-section-header"><button class="rtfc-section-label rtfc-toggle-btn" id="feed-tab" data-tab="feed" aria-controls="panel-feed">${this.lang === 'en' ? 'Verdicts' : 'Дүгнэлтүүд'}</button><div id="rtfc-speaker-editor"></div></div>
 <div class="feed-bar"><div class="filter rtfc-setting-options" role="group" aria-label="${w.filterVerdicts}">${verdictFilters.map((filter) => `<button data-filter="${filter}" aria-pressed="false">${w[filter]}</button>`).join('')}</div><span class="subtle" data-source-count>0 ${w.sourceCount}</span></div>
 <div class="feed" id="panel-feed" role="region" aria-labelledby="feed-tab"><p class="rtfc-empty">${w.empty}</p></div>
 </div></div>
 <footer class="panel-foot"><div class="foot-actions"><span class="lang">${this.lang.toUpperCase()}</span><span class="spacer"></span>${this.actions.finish ? `<button class="ib hidden" data-action="finish" aria-label="${w.finishListening}" title="${w.finishListening}">■</button>` : ''}<button class="ib" data-action="manual" aria-label="${w.manual}" title="${w.manual}">+</button><button class="ib" data-action="focus" aria-label="${w.focus}" title="${w.focus}">↗</button><button class="ib" data-action="minimize" aria-label="${w.minimize}" title="${w.minimize}">−</button><button class="ib" data-action="clear" aria-label="${w.clear}" title="${w.clear}">${icon('trash')}</button></div><p class="demo-label">${this.demo ? w.demoNotice : w.sessionOnly}</p><a class="intruth-credit" href="https://github.com/rpanigrahi222/intruth-factcheck" target="_blank" rel="noopener noreferrer">InTruth · Risha Panigrahi</a></footer>
 ${this.embedded ? '' : '<button class="resize-handle" aria-label="' + w.resize + '" title="' + w.resize + '">◢</button>'}<div class="sr-only" role="status" aria-live="polite" data-announcement></div></section><button class="pulse hidden" data-action="minimize" aria-label="${w.expand}">toil<span class="pulse-badge">0</span></button>`;
    this.q('.lang').insertAdjacentHTML(
      'afterend',
      `<button class="ib interface-toggle" data-action="interface-language" aria-label="Interface language / Интерфейсийн хэл" title="Interface language / Интерфейсийн хэл">${this.lang === 'en' ? 'EN' : 'MN'}<small>↔</small></button>`,
    );
    if (!this.eventsBound) {
      this.eventsBound = true;
      this.root.addEventListener('click', (event) => this.handleClick(event));
      this.root.addEventListener('keydown', (event) => {
        const key = event as KeyboardEvent;
        if (key.key === 'Escape') {
          this.closeModal();
        }
        if (
          key.key === 'Enter' &&
          !key.isComposing &&
          (event.target as HTMLElement).id === 'speaker-name'
        ) {
          key.preventDefault();
          this.q<HTMLButtonElement>('[data-save-speaker]').click();
        }
        if (
          (key.key === 'ArrowLeft' || key.key === 'ArrowRight') &&
          (event.target as HTMLElement).matches('[role=tab]')
        ) {
          key.preventDefault();
          this.activeTab =
            (event.target as HTMLElement).dataset.tab === 'feed' ? 'transcript' : 'feed';
          this.renderFeed();
          this.q<HTMLButtonElement>(`[data-tab=${this.activeTab}]`).focus();
        }
      });
    }
    if (!this.embedded) this.releasePosition = this.setupPosition();
    this.renderFeed();
  }
  private q<T extends Element = HTMLElement>(s: string) {
    return this.root.querySelector<T>(s)!;
  }
  setMode(demo: boolean) {
    this.demo = demo;
    this.q('.demo-label').textContent = demo ? this.words.demoNotice : this.words.sessionOnly;
  }
  setFont(large: boolean) {
    this.q('.panel').classList.toggle('large', large);
    this.q<HTMLElement>('.panel').dataset.fontSize=large?'large':'normal';
  }
  setTranscriptLanguage(lang: string) {
    this.transcriptLang = lang;
    this.q('.lang').textContent = lang === 'en' ? 'EN' : 'MN';
  }
  /** Rebuild only presentation. Entries, transcript IDs, filters, notes and poses survive. */
  setInterfaceLanguage(lang: 'mn' | 'en') {
    if (this.lang === lang) return;
    const scroll = this.q('.feed').scrollTop;
    const large = this.q('.panel').classList.contains('large');
    this.closeModal();
    this.lang = lang;
    this.words = compactCopy(lang);
    this.host.lang = lang;
    this.mount();
    this.setFont(large);
    this.setTranscriptLanguage(this.transcriptLang);
    this.q('.panel').classList.toggle('hidden', this.minimized);
    this.q('.pulse').classList.toggle('hidden', !this.minimized);
    this.receive({ type: 'status', state: this.state });
    this.q('.feed').scrollTop = scroll;
    this.q<HTMLButtonElement>('[data-action="interface-language"]').focus();
  }
  receive(event: PanelEvent) {
    if (event.type === 'level') {
      this.level = Math.max(0, Math.min(1, event.level));
      this.root
        .querySelectorAll<HTMLElement>('.wave i')
        .forEach((bar, i) => (bar.style.height = `${3 + this.level * (5 + ((i * 7) % 12))}px`));
      return;
    }
    if (event.type === 'active-speaker') {
      this.activeSpeaker = event.label;
      if (event.choices) this.knownSpeakers = event.choices;
      this.updateSpeakerControl();
      return;
    }
    if (event.type === 'status') {
      this.state = event.state;
      if (event.transcriptionOnly && !this.transcriptionOnly) {
        this.transcriptionOnly = true;
        this.activeTab = 'transcript';
        this.renderFeed();
      }
      this.updateSpeakerControl();
      const finish = this.root.querySelector<HTMLButtonElement>('[data-action="finish"]');
      if (finish) {
        finish.classList.toggle(
          'hidden',
          this.demo || !['listening', 'checking', 'finishing'].includes(this.state),
        );
        finish.disabled = this.state === 'finishing';
      }
      const labels: Record<string, string> = {
        idle: 'ready',
        ready: 'ready',
        connecting: 'connecting',
        listening: 'listening',
        checking: 'searching',
        finishing: 'finishing',
        searching: 'searching',
        paused: 'paused',
        stopped: 'stopped',
        error: 'error',
      };
      this.q('[data-status]').textContent =
        this.words[(labels[event.state] || 'ready') as keyof Copy];
      const message =
        this.transcriptionOnly && event.state === 'listening'
          ? this.words.transcriptionOnly
          : event.message;
      if (message && !(this.demo && message === 'Туршилтын жишээ · Шууд шалгалт биш')) {
        this.q('[data-message]').textContent = message;
        this.q('[data-message]').classList.remove('hidden');
      } else this.q('[data-message]').classList.add('hidden');
      if (event.state === 'error' || event.state === 'stopped') this.renderFeed();
      return;
    }
    if (event.type === 'check-retry') {
      if (event.available) this.retryable.add(event.id);
      else this.retryable.delete(event.id);
      this.renderFeed();
      return;
    }
    if (event.type === 'remove-transcript') {
      if (!this.transcripts.delete(event.id)) return;
      const latest = [...this.transcripts.values()].at(-1);
      this.q('[data-live]').textContent = latest?.text || this.words.empty;
      this.q('[data-time]').textContent = latest ? timestamp(latest.timestampMs) : '00:00';
      this.renderFeed();
      return;
    }
    if (event.type === 'transcript') {
      this.transcripts.set(event.id, {
        text: event.text,
        final: event.final,
        timestampMs: event.timestampMs,
        speakerId: event.speakerId,
        speakerLabel: event.speakerLabel,
      });
      if (this.transcripts.size > 120)
        this.transcripts.delete(this.transcripts.keys().next().value!);
      this.q('[data-live]').textContent = event.text;
      this.q('[data-time]').textContent = timestamp(event.timestampMs);
      this.renderFeed();
      return;
    }
    if (event.type === 'claim') {
      const found = this.entries.find((x) => x.claim.id === event.claim.id);
      if (found) {
        if (JSON.stringify(found.result) !== JSON.stringify(event.result))
          found.history.push(found.result);
        found.result = event.result;
        found.claim = event.claim;
      } else this.entries.unshift({ claim: event.claim, result: event.result, history: [] });
      this.entries = this.entries.slice(0, 80);
      this.renderFeed();
      if (event.result.status !== 'provisional')
        this.q('[data-announcement]').textContent =
          `${this.words[verdictKey[event.result.verdict] || 'insufficient']}: ${event.claim.normalizedClaim}`;
    }
  }
  private updateSpeakerControl() {
    const button = this.root.querySelector<HTMLButtonElement>('[data-action="choose-speaker"]');
    if (!button) return;
    button.hidden = this.demo || !['listening', 'checking'].includes(this.state);
    button.textContent = this.activeSpeaker || this.words.chooseSpeaker;
    button.setAttribute(
      'aria-label',
      this.activeSpeaker
        ? `${this.words.chooseSpeaker} · ${this.activeSpeaker}`
        : this.words.chooseSpeaker,
    );
  }
  removeClaims(ids: readonly string[]) {
    this.entries = this.entries.filter(({ claim }) => !ids.includes(claim.id));
    for (const id of ids) this.expanded.delete(id);
    this.renderFeed();
  }
  clear() {
    this.entries = [];
    this.transcripts.clear();
    this.activeSpeaker = undefined;
    this.knownSpeakers = [];
    if (this.transcriptionOnly) this.activeTab = 'feed';
    this.transcriptionOnly = false;
    this.updateSpeakerControl();
    this.expanded.clear();
    this.retryable.clear();
    this.q('[data-live]').textContent = this.words.empty;
    this.q('[data-time]').textContent = '00:00';
    this.receive({ type: 'level', level: 0 });
    this.renderFeed();
  }
  private renderFeed() {
    const w = this.words;
    const transcriptSummary = this.q('#rtfc-transcript-feed');
    const final = [...this.transcripts.values()].filter(t => t.final).slice(-6);
    transcriptSummary.textContent = final.map(t => t.text).join(' ');
    const last=[...this.transcripts.values()].at(-1);
    this.q('[data-live]').classList.toggle('hidden',last?.final===true);
    this.q('#rtfc-claim-feed').innerHTML = this.entries.slice(0, 6).map(({claim,result}) => `<li class="rtfc-claim-bullet rtfc-claim-bullet--${this.verdictColor(result)}">${e(claim.normalizedClaim)}</li>`).join('') || `<li class="rtfc-claim-empty">${w.empty}</li>`;
    this.q('[data-count]').textContent = String(this.entries.length);
    this.q('.pulse-badge').textContent = String(this.entries.length);
    this.q('[data-source-count]').textContent =
      `${new Set(this.entries.flatMap((x) => x.result.evidence.map((s) => s.url))).size} ${w.sourceCount}`;
    this.root
      .querySelectorAll<HTMLElement>('[data-tab]')
      .forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === this.activeTab)));
    this.q('.feed').setAttribute('aria-labelledby', `${this.activeTab}-tab`);
    this.q('.feed-bar').classList.toggle('hidden', this.activeTab === 'transcript');
    this.q('#rtfc-transcript-feed').classList.toggle('hidden', this.activeTab === 'transcript');
    this.root.querySelectorAll<HTMLElement>('[data-filter],[data-panel-filter]').forEach((b) => {
      const selected=(b.dataset.filter||b.dataset.panelFilter)===this.filter;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    if (this.activeTab === 'transcript') {
      this.q('.feed').innerHTML =
        [...this.transcripts.entries()]
          .sort((a, b) => a[1].timestampMs - b[1].timestampMs)
          .map(
            ([id, t]) =>
              `<div class="transcript-row ${t.final ? '' : 'pending'}" data-transcript-id="${e(id)}"><button class="seek" data-seek="${t.timestampMs}" title="${w.timeNote}">${timestamp(t.timestampMs)}</button>${this.actions.labelSpeaker && t.final ? `<button class="seek" data-speaker="${e(id)}">${e(speakerName(t.speakerId, t.speakerLabel, this.lang) || w.labelSpeaker)}</button> ` : ''}${e(t.text)}${this.actions.retryCheck && this.retryable.has(id) ? ` <button class="seek" data-retry="${e(id)}">${w.retry}</button>` : ''}</div>`,
          )
          .join('') || this.emptyHtml();
      return;
    }
    const list = this.entries
      .filter(({ result }) => matchesVerdictFilter(result, this.filter))
      .sort((a, b) => b.claim.videoTimestampMs - a.claim.videoTimestampMs);
    this.renderCards(this.q('.feed'), list);
  }
  private renderCards(feed: HTMLElement, entries: Entry[]) {
    if (!entries.length) {
      feed.innerHTML = this.entries.length
        ? `<div class="empty"><p>${this.words.noResults}</p></div>`
        : this.emptyHtml();
      return;
    }
    const cards = [...feed.querySelectorAll<HTMLElement>(':scope > [data-claim-id]')];
    const existing = new Map(cards.map((card) => [card.dataset.claimId, card]));
    const viewportTop = feed.getBoundingClientRect().top;
    const readingCard =
      feed.scrollTop > 0
        ? cards.find((card) => card.getBoundingClientRect().bottom > viewportTop)
        : undefined;
    const readingTop = readingCard?.getBoundingClientRect().top;
    const readingId = readingCard?.dataset.claimId;
    const visibleIds = new Set(entries.map(({ claim }) => claim.id));
    for (const child of [...feed.children]) {
      const id = (child as HTMLElement).dataset.claimId;
      if (!id || !visibleIds.has(id)) child.remove();
    }
    const template = document.createElement('template');
    let cursor = feed.firstElementChild;
    for (const entry of entries) {
      const known = existing.get(entry.claim.id);
      const html = this.entryHtml(entry);
      const suggestions = entry.result.grounding?.searchSuggestionsHtml ?? [];
      const signature = JSON.stringify([html, suggestions]);
      let card: HTMLElement;
      if (known && this.renderedCards.get(known) === signature) card = known;
      else {
        template.innerHTML = html;
        card = template.content.firstElementChild as HTMLElement;
        this.renderedCards.set(card, signature);
        card
          .querySelectorAll<HTMLIFrameElement>('iframe[data-suggestion-index]')
          .forEach((frame) => {
            const suggestion = suggestions[Number(frame.dataset.suggestionIndex)];
            if (suggestion && trustedSuggestion(suggestion))
              frame.srcdoc = suggestionDocument(suggestion);
          });
        if (known) {
          const focused = this.root.activeElement;
          const wasFocused = focused?.matches('[data-expand]') && known.contains(focused);
          known.replaceWith(card);
          if (known === cursor) cursor = card;
          if (wasFocused)
            card.querySelector<HTMLElement>('[data-expand]')?.focus({ preventScroll: true });
        }
      }
      if (card !== cursor) feed.insertBefore(card, cursor);
      cursor = card.nextElementSibling;
    }
    if (readingId && readingTop !== undefined) {
      const anchor = feed.querySelector<HTMLElement>(`[data-claim-id="${CSS.escape(readingId)}"]`);
      if (anchor) feed.scrollTop += anchor.getBoundingClientRect().top - readingTop;
    }
  }
  private emptyHtml() {
    const w = this.words;
    return `<p class="rtfc-empty empty">${w.empty}</p>`;
  }
  private verdictColor(r: Entry['result']) {
    return r.status === 'provisional' ? 'pending' : r.verdict === 'SUPPORTED' ? 'green' : r.verdict === 'MOSTLY_SUPPORTED' ? 'teal' : r.verdict === 'CONTRADICTED' ? 'red' : r.verdict === 'MIXED_OR_MISLEADING' ? 'yellow' : 'grey';
  }
  private entryHtml(entry: Entry) {
    const { claim: c, result: r } = entry,
      w = this.words;
    if (r.grounding && !r.grounding.searchSuggestionsHtml.every(trustedSuggestion))
      return `<article class="entry INSUFFICIENT_EVIDENCE" data-claim-id="${e(c.id)}"><h3 class="claim">${e(c.normalizedClaim)}</h3><p>Google хайлтын санал аюулгүй байдлын шалгалт давсангүй. Үйлчилгээний дүгнэлтийг харуулаагүй.</p></article>`;
    const key = verdictKey[r.verdict] || 'insufficient',
      isOpen = this.expanded.has(c.id);
    const speaker = speakerName(c.speakerId, c.speakerLabel, this.lang);
    const speakerTag =
      this.actions.labelSpeaker && c.utteranceId && this.transcripts.get(c.utteranceId)?.final
        ? `<button class="card-speaker" data-speaker="${e(c.utteranceId)}" title="${w.labelSpeaker}">${e(speaker || w.labelSpeaker)}</button>`
        : speaker
          ? `<p class="subtle">${e(speaker)}</p>`
          : '';
    const color = this.verdictColor(r);
    const unavailable = this.lang === 'en' ? 'Check unavailable' : 'Шалгах боломжгүй';
    return `<article class="entry rtfc-verdict rtfc-verdict--${color} ${e(r.verdict)} ${e(r.status)}" data-claim-id="${e(c.id)}"><div class="entry-top rtfc-verdict-header"><span class="verdict rtfc-badge rtfc-badge--${color}">${r.status === 'provisional' ? w.provisional : r.status === 'unavailable' ? unavailable : w[key]}</span><button class="seek rtfc-timestamp" data-seek="${c.videoTimestampMs}" title="${w.timeNote}">${timestamp(c.videoTimestampMs)}</button></div><h3 class="claim rtfc-claim">${e(c.normalizedClaim)}</h3>${speakerTag}<p class="reason rtfc-explanation">${e(r.conciseReasonMn)}</p>${r.status === 'provisional' && this.state !== 'error' ? '<div class="skeleton" aria-hidden="true"></div>' : ''}<div class="card-bottom rtfc-sources">${r.evidence.map((s, i) => {const url=safeUrl(s.url);return url ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${this.lang === 'en' ? 'Source' : 'Эх сурвалж'} ${i+1}</a>` : '';}).join('')}<button class="disclosure" data-expand="${e(c.id)}" aria-expanded="${isOpen}">${w.evidence} ›</button></div>${this.groundingHtml(entry)}${isOpen ? this.detailHtml(entry) : ''}</article>`;
  }
  private groundingHtml(entry: Entry) {
    const grounding = entry.result.grounding;
    if (!grounding) return '';
    return `<div class="grounding"><span>Google Search · Gemini</span>${grounding.searchSuggestionsHtml.map((_, index) => `<iframe class="search-suggestion" data-grounding-id="${e(entry.claim.id)}" data-suggestion-index="${index}" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" title="Google хайлтын санал ${index + 1}"></iframe>`).join('')}<details class="provider-original"><summary>Gemini эх хариуг бүтнээр харах</summary><pre>${e(grounding.originalResponseText)}</pre><p>Дээрх нь үйлчилгээний эх хариу. Мэдэгдэл, дууны өнгө нь нотолгоо биш.</p></details></div>`;
  }
  private detailHtml(entry: Entry) {
    const { claim: c, result: r, history, note } = entry,
      w = this.words;
    return `<div class="detail"><div class="evidence-meta"><span>${r.status === 'provisional' ? w.provisional : r.status === 'unavailable' ? (this.lang === 'en' ? 'Check unavailable' : 'Шалгах боломжгүй') : r.status === 'revised' ? w.revised : w.grounded}</span><span>${e(speakerName(c.speakerId, c.speakerLabel, this.lang) || w.unknownSpeaker)}</span><span>${w.timeNote}</span></div><h3>${w.original}</h3><p>${e(c.originalText)}</p><h3>${w.why}</h3><p>${e(r.fullExplanationMn)}</p>${c.temporalContext?.cutoffDate ? `<h3>${w.cutoff}</h3><p>${e(c.temporalContext.cutoffDate)}</p>` : ''}${r.evidence.map((s) => this.sourceHtml(s)).join('')}<h3>${w.missing}</h3><p>${r.missingEvidence.map(e).join('<br>') || w.speakerNote}</p>${history.length ? `<div class="revision-list">${history.map((prev, i) => `<div>v${i + 1} · ${e(prev.status)} · ${e(prev.createdAt.slice(11, 19))}</div>`).join('')}<div>v${history.length + 1} · ${e(r.status)} · ${e(r.createdAt.slice(11, 19))}</div></div>` : ''}${note ? `<h3>${w.report}</h3><p>${e(note)}</p>` : ''}<button class="note-button" data-note="${e(c.id)}">${icon('flag')} ${w.report}</button></div>`;
  }
  private sourceHtml(s: Evidence) {
    const w = this.words;
    const url = safeUrl(s.url);
    const { kind, stance } = evidenceLabels(s, w);
    return `<div class="source"><div class="source-title"><span>${e(s.publisher || s.domain)}</span><span data-source-stance>${stance}</span></div>${url ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(s.title)} ${icon('external')}</a>` : `<span>${e(s.title)}</span>`}<small>${s.publisher && s.publisher !== s.domain ? `${e(s.domain)} · ` : ''}<span data-source-kind>${kind}</span></small><blockquote>${e(s.excerpt)}</blockquote><small>${w.summary}</small><small>${w.published}: ${e(s.publishedAt?.slice(0, 10) || w.undated)}</small><small>${w.access}: ${e(s.accessedAt.slice(0, 10))}</small>${s.provenanceNotes ? `<small>${e(s.provenanceNotes)}</small>` : ''}</div>`;
  }
  private handleClick(event: Event) {
    const t = (event.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    const d = t.dataset;
    if (d.action === 'interface-language') {
      this.setInterfaceLanguage(this.lang === 'mn' ? 'en' : 'mn');
      return;
    }
    if (d.tab) {
      this.activeTab = d.tab === 'transcript' && this.activeTab === 'transcript' ? 'feed' : d.tab;
      this.renderFeed();
    }
    const filter = verdictFilters.find((item) => item === (d.filter||d.panelFilter));
    if (filter) {
      this.filter = filter;
      this.renderFeed();
    }
    if (d.seek) this.actions.seek(Number(d.seek));
    if (d.expand) {
      if (this.expanded.has(d.expand)) this.expanded.delete(d.expand);
      else this.expanded.add(d.expand);
      this.renderFeed();
    }
    if (d.retry && this.actions.retryCheck && t instanceof HTMLButtonElement) {
      t.disabled = true;
      void this.actions.retryCheck(d.retry).then((ok) => {
        if (!ok && t.isConnected) {
          t.disabled = false;
          this.q('[data-announcement]').textContent = this.words.error;
        }
      });
    }
    if (d.note) this.openModal('note', d.note);
    if (d.action === 'choose-speaker') this.openModal('active-speaker');
    if (d.speaker) this.openModal('speaker', d.speaker);
    if (d.speakerChoice !== undefined) {
      this.q<HTMLInputElement>('#speaker-name').value = d.speakerChoice;
      this.q<HTMLButtonElement>('[data-save-speaker]').click();
    }
    if (
      (d.saveSpeaker && this.actions.labelSpeaker) ||
      (d.saveSpeaker === '' && this.actions.chooseSpeaker)
    ) {
      const input = this.q<HTMLInputElement>('#speaker-name');
      const dialog = input.closest('.modal')!;
      const controls = dialog.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
        'input, [data-save-speaker], [data-speaker-choice]',
      );
      controls.forEach((control) => (control.disabled = true));
      const save = d.saveSpeaker
        ? this.actions.labelSpeaker!(d.saveSpeaker, input.value)
        : this.actions.chooseSpeaker!(input.value);
      void save
        .then(() => {
          if (dialog.isConnected) this.closeModal();
        })
        .catch((error: unknown) => {
          if (!dialog.isConnected) return;
          dialog.querySelector('[role=status]')!.textContent =
            error instanceof Error ? error.message : this.words.error;
          controls.forEach((control) => (control.disabled = false));
          input.focus();
        });
    }
    if (d.action === 'save-session' && this.actions.saveSession) {
      const status = this.q('[data-export-error]');
      t.setAttribute('disabled', '');
      void this.actions
        .saveSession()
        .then((omitted) => {
          status.textContent = omitted ? this.words.savedWithoutGoogle : this.words.sessionSaved;
        })
        .catch((error: unknown) => {
          status.textContent = error instanceof Error ? error.message : this.words.error;
        })
        .finally(() => t.removeAttribute('disabled'));
    }
    if (d.action === 'print-session' && this.actions.printSession) {
      const status = this.q('[data-export-error]');
      t.setAttribute('disabled', '');
      const include = this.q<HTMLInputElement>('#include-transcript').checked;
      const claimId = this.root.querySelector<HTMLSelectElement>('#export-claim')?.value;
      void this.actions
        .printSession(include, claimId)
        .catch((error: unknown) => {
          status.textContent = error instanceof Error ? error.message : this.words.error;
        })
        .finally(() => t.removeAttribute('disabled'));
    }
    if (d.export) {
      const select = this.root.querySelector<HTMLSelectElement>('#export-claim');
      const entries = this.entries.filter(
        ({ claim, result }) =>
          result.status !== 'provisional' && (!select || claim.id === select.value),
      );
      try {
        downloadReport(
          d.export,
          entries,
          this.q<HTMLInputElement>('#include-transcript').checked,
          this.demo,
        );
      } catch (error) {
        this.q('[data-export-error]').textContent =
          error instanceof Error ? error.message : 'Тайлан үүсгэсэнгүй.';
      }
    }
    if (d.action === 'minimize') {
      this.minimized = !this.minimized;
      this.q('.panel').classList.toggle('hidden', this.minimized);
      this.q('.pulse').classList.toggle('hidden', !this.minimized);
      if (!this.embedded) {
        this.host.style.width = this.minimized ? '48px' : this.focused ? '420px' : '340px';
        this.host.style.height = this.minimized ? '48px' : 'min(620px, calc(100vh - 88px))';
      }
    }
    if (d.action === 'focus') {
      this.focused = !this.focused;
      if (!this.embedded)
        this.host.style.width = this.focused
          ? 'min(420px, calc(100vw - 24px))'
          : 'min(340px, calc(100vw - 24px))';
      else {
        this.expanded = this.focused ? new Set(this.entries.map((x) => x.claim.id)) : new Set();
        this.renderFeed();
      }
    }
    if (d.action === 'finish' && this.actions.finish && t instanceof HTMLButtonElement) {
      t.disabled = true;
      void this.actions.finish().catch((error: unknown) => {
        if (!t.isConnected || this.state === 'finishing') return;
        this.receive({
          type: 'status',
          state: this.state,
          message: error instanceof Error ? error.message : this.words.error,
        });
      });
    }
    if (d.action === 'close') {
      this.actions.stop();
      this.host.remove();
    }
    if (d.action === 'clear') {
      this.actions.stop();
      this.actions.clear();
      this.clear();
      this.receive({ type: 'status', state: 'stopped', message: this.words.clearDone });
    }
    if (d.action === 'settings') this.q('#rtfc-settings-drawer').classList.toggle('hidden');
    if (d.action === 'connection') this.actions.settings?.();
    if (d.panelSize && !this.embedded) {
      const size = Number(d.panelSize);
      this.host.style.width = `min(${size}px, calc(100vw - 24px))`;
      this.root.querySelectorAll<HTMLElement>('[data-panel-size]').forEach(b => b.classList.toggle('active',b===t));
      const rect=this.host.getBoundingClientRect();
      if(rect.right>window.innerWidth-8){this.host.style.right='16px';this.host.style.left='auto';}
      this.actions.position?.(this.host.getBoundingClientRect().left,rect.top,rect.width);
    }
    if (d.panelFont) {
      this.setFont(d.panelFont === 'large');
      this.q<HTMLElement>('.panel').dataset.fontSize=d.panelFont;
      this.root.querySelectorAll<HTMLElement>('[data-panel-font]').forEach(b => b.classList.toggle('active',b===t));
    }
    if (
      d.action === 'privacy' ||
      d.action === 'export' ||
      d.action === 'manual' ||
      d.action === 'method'
    )
      this.openModal(d.action);
    if (d.action === 'dismiss') this.closeModal();
    if (d.action === 'submit') {
      const input = this.q<HTMLTextAreaElement>('#manual-text');
      if (input.value.trim()) {
        this.actions.check(input.value.trim());
        this.closeModal();
      }
    }
    if (d.action === 'save-note') {
      const entry = this.entries.find((x) => x.claim.id === this.modal.slice(5));
      if (entry) entry.note = this.q<HTMLTextAreaElement>('#note-text').value.slice(0, 2000);
      this.closeModal();
      this.renderFeed();
    }
    if (d.action === 'font') {
      this.setFont(this.q<HTMLSelectElement>('#font-size').value === 'large');
      this.closeModal();
    }
  }
  openModal(kind: string, id = '') {
    this.closeModal();
    this.returnFocus = this.root.activeElement as HTMLElement | null;
    this.modal = kind === 'note' ? 'note:' + id : kind;
    const w = this.words;
    let title = '',
      body = '';
    if (kind === 'privacy') {
      title = w.privacy;
      body = `<p>${w.privacyDetail}</p><p>${w.sessionOnly}</p><p>${w.methodBody}</p>`;
    }
    if (kind === 'method') {
      title = w.methodology;
      body = `<p>${w.methodBody}</p><p>${w.demoExplanation}</p>`;
    }
    if (kind === 'export') {
      title = w.exportTitle;
      const completed = this.entries.filter(({ result }) => result.status !== 'provisional');
      const individual = completed.some((entry) => entry.result.grounding);
      body = `<p>${individual ? 'Gemini / Google Search-ийн нэг дүнг эх хариу, хайлтын саналтай нь хувийн хэрэглээнд хадгална.' : w.exportHint}</p>${individual ? `<label for="export-claim">Хадгалах мэдэгдэл</label><select id="export-claim">${completed.map((entry) => `<option value="${e(entry.claim.id)}">${timestamp(entry.claim.videoTimestampMs)} · ${e(entry.claim.normalizedClaim.slice(0, 85))}</option>`).join('')}</select>` : ''}<label><input type="checkbox" id="include-transcript" checked>${w.includeTranscript}</label><div class="export-grid">${(individual ? ['json', 'html'] : ['json', 'md', 'csv', 'html']).map((f) => `<button data-export="${f}">${f.toUpperCase()} ${icon('download')}</button>`).join('')}</div>${this.actions.printSession ? `<button class="secondary" data-action="print-session">${w.print}</button>` : ''}${this.actions.saveSession ? `<button class="secondary" data-action="save-session">${w.saveSession}</button>` : ''}<p role="status" data-export-error></p>`;
    }
    if (kind === 'manual') {
      title = w.manual;
      body = `<p>${this.demo ? w.manualDemo : w.methodBody}</p><label for="manual-text">${w.placeholder}</label><textarea id="manual-text" maxlength="4000" placeholder="${w.placeholder}"></textarea><button class="primary" data-action="submit">${w.check}${icon('arrow')}</button>`;
    }
    if (kind === 'speaker' || kind === 'active-speaker') {
      const active = kind === 'active-speaker';
      title = active ? w.chooseSpeaker : w.labelSpeaker;
      const turn = this.transcripts.get(id);
      const currentName = active ? this.activeSpeaker : turn?.speakerLabel;
      const otherNames = speakerChoices(
        [...this.transcripts.values()].map((item) => item.speakerLabel).concat(this.knownSpeakers),
        currentName,
      );
      body = `<p class="speaker-sample">${e(turn?.text || '')}</p><label for="speaker-name">${w.speakerName}</label><input id="speaker-name" type="text" maxlength="80" value="${e(currentName || '')}">${active ? `<button type="button" data-speaker-choice="">${w.automaticSpeaker}</button>` : ''}${otherNames.length ? `<div class="speaker-choices">${otherNames.map((name) => `<button type="button" data-speaker-choice="${e(name)}">${e(name)}</button>`).join('')}</div>` : ''}<button class="primary" data-save-speaker="${e(id)}">${w.save}</button><p role="status"></p>`;
    }
    if (kind === 'note') {
      title = w.report;
      body = `<label for="note-text">${w.reportHint}</label><textarea id="note-text" maxlength="2000">${e(this.entries.find((x) => x.claim.id === id)?.note || '')}</textarea><p>${w.sessionOnly}</p><button class="primary" data-action="save-note">${w.save}</button>`;
    }
    if (kind === 'settings') {
      title = w.settingsTitle;
      body = `<label for="font-size">${w.font}</label><select id="font-size"><option value="normal">${w.medium}</option><option value="large">${w.large}</option></select><p>${w.sessionOnly} · ${this.demo ? w.noAudio : w.privacy}</p><button class="primary" data-action="font">${w.save}</button>`;
    }
    const shade = document.createElement('div');
    shade.className = 'modal-shade';
    shade.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${title}"><div class="modal-head"><h2>${title}</h2><button class="ib" data-action="dismiss" aria-label="${w.cancel}">${icon('close')}</button></div>${body}</div>`;
    this.q('.panel').append(shade);
    const focus = shade.querySelector<HTMLElement>(
      kind === 'speaker' || kind === 'active-speaker'
        ? '#speaker-name'
        : 'textarea,input,select,button',
    );
    focus?.focus();
    shade.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Tab') return;
      const els = [
        ...shade.querySelectorAll<HTMLElement>(
          'button:not(:disabled),textarea,input:not(:disabled),select,a',
        ),
      ];
      const idx = els.indexOf(this.root.activeElement as HTMLElement);
      if (ev.shiftKey && idx === 0) {
        ev.preventDefault();
        els.at(-1)?.focus();
      } else if (!ev.shiftKey && idx === els.length - 1) {
        ev.preventDefault();
        els[0]?.focus();
      }
    });
  }
  closeModal() {
    this.root.querySelector('.modal-shade')?.remove();
    this.modal = '';
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected) target.focus();
    else if (target?.dataset.speaker) {
      const claimId = target.closest<HTMLElement>('[data-claim-id]')?.dataset.claimId;
      const card = claimId ? `[data-claim-id="${CSS.escape(claimId)}"] ` : '';
      this.root
        .querySelector<HTMLElement>(`${card}[data-speaker="${CSS.escape(target.dataset.speaker)}"]`)
        ?.focus();
    }
  }
  private setupPosition() {
    const h = this.q<HTMLElement>('.drag-handle');
    let start: { x: number; y: number; left: number; top: number } | undefined;
    const clamp = () => {
      const r = this.host.getBoundingClientRect();
      this.host.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8))}px`;
      this.host.style.top = `${Math.max(8, Math.min(r.top, window.innerHeight - r.height - 8))}px`;
      this.host.style.right = 'auto';
    };
    h.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      const rect = this.host.getBoundingClientRect();
      start = { x: ev.clientX, y: ev.clientY, left: rect.left, top: rect.top };
      h.setPointerCapture(ev.pointerId);
    });
    h.addEventListener('pointermove', (ev) => {
      if (!start) return;
      this.host.style.left = `${start.left + ev.clientX - start.x}px`;
      this.host.style.top = `${start.top + ev.clientY - start.y}px`;
      this.host.style.right = 'auto';
      clamp();
    });
    h.addEventListener('pointerup', () => {
      start = undefined;
      const r = this.host.getBoundingClientRect();
      if (window.innerWidth - r.right < 32) {
        this.host.style.right = '16px';
        this.host.style.left = 'auto';
      }
      this.actions.position?.(r.left, r.top, r.width);
    });
    h.addEventListener('keydown', (ev) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home'].includes(ev.key)) return;
      ev.preventDefault();
      if (ev.key === 'Home') {
        this.host.style.left = 'auto';
        this.host.style.right = '16px';
        this.host.style.top = '16px';
        const reset = this.host.getBoundingClientRect();
        this.actions.position?.(reset.left, reset.top, reset.width);
        return;
      }
      const r = this.host.getBoundingClientRect();
      this.host.style.left = `${r.left + (ev.key === 'ArrowLeft' ? -16 : ev.key === 'ArrowRight' ? 16 : 0)}px`;
      this.host.style.top = `${r.top + (ev.key === 'ArrowUp' ? -16 : ev.key === 'ArrowDown' ? 16 : 0)}px`;
      clamp();
      const moved = this.host.getBoundingClientRect();
      this.actions.position?.(moved.left, moved.top, moved.width);
    });
    const resize = this.q<HTMLElement>('.resize-handle');
    let edge = 0;
    resize.addEventListener('pointerdown', (ev) => {
      edge = this.host.getBoundingClientRect().right;
      resize.setPointerCapture(ev.pointerId);
    });
    resize.addEventListener('pointermove', (ev) => {
      if (!resize.hasPointerCapture(ev.pointerId)) return;
      const width = Math.max(320, Math.min(520, edge - ev.clientX, window.innerWidth - 24));
      this.host.style.width = `${width}px`;
      this.host.style.left = `${edge - width}px`;
      this.host.style.right = 'auto';
      clamp();
    });
    resize.addEventListener('pointerup', () => {
      const resized = this.host.getBoundingClientRect();
      this.actions.position?.(resized.left, resized.top, resized.width);
    });
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }
}
