import { mountPresence } from './presence/motion.js';
import type { AudioFeatures } from './audio-features.js';
const menuIcon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M5 9h14M5 15h14"/></svg>';
export function mountExperience() {
  const entry = document.createElement('section');
  entry.className = 'minimal-hero';
  entry.setAttribute('aria-labelledby', 'hero-heading');
  entry.innerHTML = `<button type="button" class="skip-link" data-screen-live>Шууд сонсгол руу очих</button><nav class="floating-nav" aria-label="Үндсэн цэс"><button type="button" class="nav-wordmark" aria-label="Toil эхлэл" data-screen-home>toil</button><div class="nav-links"><button type="button" data-screen-live>Шууд</button><button type="button" class="screen-back" data-screen-home aria-label="Буцах">←</button><button id="experience-history">Сонсголууд</button></div><button id="experience-menu" class="nav-enter" aria-label="Үндсэн цэс нээх" aria-haspopup="dialog">${menuIcon}</button></nav><div class="presence-host" id="presence-host" role="img" aria-label="Хөдөлгөөнт хүний 3D дүр"><img class="presence-poster" src="/presence/assets/poster.png" alt=""/></div><div class="hero-content"><h1 id="hero-heading">Сонс.<br> <span>Нягтал.</span></h1><button type="button" class="minimal-start" data-screen-live>Эхлэх</button></div><button id="presence-motion" class="presence-pause" aria-pressed="false" aria-label="Дүрийн хөдөлгөөнийг түр зогсоох">Ⅱ</button></section>`;
  document.querySelector('#app')!.prepend(entry);
  const workspace = document.querySelector<HTMLElement>('.main')!;
  workspace.id = 'workspace';
  workspace.tabIndex = -1;
  const app = document.querySelector<HTMLElement>('#app')!;
  const hero = entry.querySelector<HTMLElement>('.hero-content')!;
  let screenLive = false;
  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  const scrollWorkspace = () => changeScreen(true);
  function changeScreen(live: boolean) {
    if (live === screenLive) return;
    screenLive = live;
    app.dataset.screen = live ? 'live' : 'landing';
    hero.inert = live;
    workspace.inert = !live;
    workspace.setAttribute('aria-hidden', String(!live));
    presence.setFraming(live);
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => (live ? workspace : entry.querySelector<HTMLElement>('.minimal-start')!)?.focus({preventScroll:true}), query.matches ? 0 : 950);
  }
  app.dataset.screen = 'landing';
  workspace.inert = true;
  workspace.setAttribute('aria-hidden', 'true');
  entry.querySelectorAll('[data-screen-live]').forEach(button => button.addEventListener('click', scrollWorkspace));
  entry.querySelectorAll('[data-screen-home]').forEach(button => button.addEventListener('click', () => changeScreen(false)));
  const menu = document.createElement('dialog');
  menu.id = 'experience-menu-dialog';
  menu.className = 'experience-menu-dialog';
  menu.setAttribute('aria-label', 'Үндсэн цэс');
  menu.innerHTML = '<button class="menu-close icon-button" aria-label="Хаах">×</button>';
  menu.append(document.querySelector('.sidebar')!);
  document.body.append(menu);
  document.querySelector('#experience-menu')!.addEventListener('click', () => menu.showModal());
  menu.querySelector('.menu-close')!.addEventListener('click', () => menu.close());
  menu.addEventListener('click', (event) => {
    if (event.target === menu) menu.close();
  });
  menu
    .querySelectorAll('button:not(.menu-close),a')
    .forEach((button) => button.addEventListener('click', () => menu.close(), { capture: true }));
  document.querySelector('#workspace-nav')!.addEventListener('click', scrollWorkspace);
  document
    .querySelector('#experience-history')!
    .addEventListener('click', () =>
      document.querySelector<HTMLButtonElement>('#history-button')!.click(),
    );
  document.querySelector('#history-list')!.addEventListener('click', (event) => {
    if ((event.target as Element).closest('[data-open]')) scrollWorkspace();
  });
  const text = (selector: string, value: string) => {
    const el = document.querySelector(selector);
    if (el) el.textContent = value;
  };
  document
    .querySelectorAll(
      '.brand-caption,.nav-section-label,.sidebar-note,.sidebar-index,.sidebar-footer,.page-heading .eyebrow,.page-heading>div>p,.source-footnote,.stage-edge-label,.empty-index,.empty-sound,.empty-steps,.feed-empty>p,.dialog-heading .eyebrow',
    )
    .forEach((el) => el.remove());
  document.querySelector<HTMLElement>('.panel-footer')!.hidden = true;
  text('.page-heading h1', 'Шууд');
  text('#start-demo', 'Жишээ');
  text('#export-session', 'Татах');
  text('label[for="source-language"]', 'Хэл');
  text('#extension-connect', 'Өргөтгөл');
  document.querySelector<HTMLElement>('#feed-empty h2')!.hidden = true;
  text('#tab-transcript', 'Яриа');
  text('#tab-checks', 'Баримт');
  document
    .querySelector('#tab-transcript')!
    .insertAdjacentHTML('beforeend', '<span id="transcript-count">0</span>');
  document
    .querySelector('#tab-checks')!
    .insertAdjacentHTML('beforeend', '<span id="claim-count">0</span>');
  const extension = document.querySelector('#extension-connect')!;
  document.querySelector('.heading-actions')!.prepend(extension);
  document.querySelector('.extension-invite')!.remove();
  const hint = document.querySelector('#capture-hint')!;
  const help = document.createElement('details');
  help.className = 'capture-help';
  help.innerHTML = '<summary>Тусламж</summary>';
  hint.before(help);
  help.append(hint);
  const secondary = document.createElement('details');
  secondary.className = 'secondary-controls';
  secondary.innerHTML='<summary>Нэмэлт</summary>';
  help.before(secondary);
  secondary.append(document.querySelector('.source-link-disclosure')!, help);
  const details = document.querySelector('.session-details')!;
  document.querySelector('#provider-state')!.after(details);
  document.querySelector('#connection-button')!.setAttribute('hidden', '');
  const setup = document.createElement('details');
  setup.className = 'setup-help';
  setup.innerHTML = '<summary>Тусламж</summary>';
  document.querySelector('.setup-steps')!.before(setup);
  setup.append(document.querySelector('.setup-steps')!);
  const intro = document.querySelector('#settings-dialog>p');
  if (intro) setup.prepend(intro);
  text('.source-link-disclosure>summary', 'Холбоос');
  text('#example-notice', 'Жишээ. Шууд биш.');
  text('#settings-dialog h2', 'Тохиргоо');
  text('#manual-dialog h2', 'Мэдэгдэл');
  text('#manual-dialog>p', 'Мэдэгдэл оруулна уу.');
  text('#history-dialog h2', 'Сонсголууд');
  text('#history-dialog>p', 'Энэ төхөөрөмжид.');
  text('#method-dialog h2', 'Зарчим');
  text('#extension-dialog h2', 'Өргөтгөл');
  document.querySelector<HTMLTextAreaElement>('#manual-text')!.placeholder = 'Мэдэгдэл';
  document.querySelector<HTMLElement>('#empty-example')!.hidden = true;
  const footer = document.querySelector('.workspace-footer')!;
  footer.innerHTML =
    '<a href="/presence/assets/LeePerrySmith_License.txt" target="_blank" rel="noopener noreferrer">Lee Perry-Smith · CC BY 3.0</a>';
  const presence = mountPresence(document.querySelector<HTMLElement>('#presence-host')!);
  let session = 'ready',
    busy = false,
    enabled = true;
  const update = () =>
    presence.setState(
      ['listening', 'waiting-audio', 'connecting'].includes(session)
        ? 'listening'
        : busy
          ? 'thinking'
          : 'idle',
    );
  const motion = document.querySelector<HTMLButtonElement>('#presence-motion')!,
    query = matchMedia('(prefers-reduced-motion: reduce)');
  const motionPreference = () => {
    motion.hidden = query.matches;
  };
  query.addEventListener('change', motionPreference);
  motionPreference();
  motion.addEventListener('click', () => {
    enabled = !enabled;
    presence.setMotion(enabled);
    motion.setAttribute('aria-pressed', String(!enabled));
    motion.textContent = enabled ? 'Ⅱ' : '▷';
    motion.setAttribute(
      'aria-label',
      enabled ? 'Дүрийн хөдөлгөөнийг түр зогсоох' : 'Дүрийн хөдөлгөөнийг үргэлжлүүлэх',
    );
  });
  return {
    setSession(next: string) {
      session = next;
      update();
    },
    setBusy(next: boolean) {
      busy = next;
      update();
    },
    setAudioFeatures(features: AudioFeatures) {
      presence.setAudioFeatures(features);
    },
    destroy() {
      clearTimeout(focusTimer);
      presence.destroy();
      query.removeEventListener('change', motionPreference);
    },
  };
}
