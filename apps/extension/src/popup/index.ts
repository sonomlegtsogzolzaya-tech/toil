import { mountInterfaceLanguage } from '../../../../packages/design-system/interface-language.js';
mountInterfaceLanguage({ extension: 'popup' });
import {
  DEFAULT_SETTINGS,
  errorMessage,
  permissionOrigin,
  readSettings,
  type Mode,
  type SessionState,
} from '../shared/protocol.js';
import type { AutoActivation } from '../shared/auto-sites.js';
import type { PageContext } from '../shared/page.js';
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const startButton = document.querySelector<HTMLButtonElement>('#start')!;
const stopButton = document.querySelector<HTMLButtonElement>('#stop')!;
const auto = document.querySelector<HTMLInputElement>('#auto-site')!;
const speechLanguage = document.querySelector<HTMLSelectElement>('#languageSelect')!;
speechLanguage.addEventListener('change', () => {
  cachedSettings = { ...cachedSettings, language: speechLanguage.value === 'en' ? 'en' : 'mn' };
});
let cachedSettings = DEFAULT_SETTINGS;
let currentTabId: number | undefined;
let supported = false;
let site: string | undefined;
let preferences: AutoActivation = { enabled: false, sites: [] };
let autoEnabled = false;
let activeLive = false;
const selectedMode = () =>
  document.querySelector<HTMLInputElement>('input[name="mode"]:checked')!.value as Mode;
function modeLabel() {
  startButton.textContent =
    selectedMode() === 'live' ? 'Эхлэх' : 'Жишээ';
}
function showState(state?: SessionState) {
  const finishing = state?.status === 'finishing';
  const active =
    !!state && ['listening', 'checking', 'connecting', 'finishing'].includes(state.status);
  activeLive = active && state.mode === 'live';
  stopButton.hidden = !active;
  stopButton.disabled = finishing;
  startButton.disabled = !supported || finishing || activeLive;
  stopButton.textContent =
    active && state.tabId !== currentTabId
      ? 'Өмнөхийг дуусгах'
      : 'Дуусгах';
  if (state?.message) status.textContent = state.message;
}
void (async () => {
  const [settings, context, capture] = await Promise.all([
    readSettings(),
    chrome.runtime.sendMessage({ target: 'background', type: 'get-page-context' }),
    chrome.runtime.sendMessage({ target: 'background', type: 'get-state' }),
  ]);
  cachedSettings = { ...settings, mode: 'live' };
  speechLanguage.value = cachedSettings.language;
  document.querySelector<HTMLInputElement>('input[value="live"]')!.checked = true;
  const legacyMode = document.querySelector<HTMLInputElement>('input[value="demo"]');
  if (legacyMode) { legacyMode.disabled = true; legacyMode.closest('label')?.setAttribute('hidden', ''); }
  if (!context?.ok) throw new Error(context?.error || 'Одоогийн tab-ийг шалгаж чадсангүй.');
  const page = context.page as PageContext;
  currentTabId = context.tabId;
  supported = page.supported;
  site = context.site;
  preferences = context.preferences;
  autoEnabled = context.autoEnabled;
  document.querySelector('#page-title')!.textContent = page.title || 'Одоогийн хуудас';
  document.querySelector('#page-site')!.textContent = page.hostname || 'Chrome-ийн дотоод хуудас';
  document.querySelector('#page-kind')!.textContent = !supported
    ? 'ЭНД АЖИЛЛАХГҮЙ'
    : page.kind === 'youtube'
      ? 'YOUTUBE'
      : page.kind === 'parliament'
        ? 'УИХ · ШУУД ХУУДАС'
        : page.kind === 'news'
          ? 'МЭДЭЭНИЙ ХУУДАС'
          : page.hasMedia
            ? 'ВИДЕО / АУДИО ИЛЭРЛЭЭ'
            : 'ОДООГИЙН TAB';
  auto.checked = autoEnabled;
  auto.disabled = !site || !supported;
  modeLabel();
  showState(capture?.state);
  if (!supported)
    status.textContent =
      'Видео эсвэл эфир нээнэ үү.';
  else if (!page.hasMedia)
    status.textContent =
      'Видео хүлээж байна.';
  else if(!capture?.state?.message)
    status.textContent = 'Бэлэн';
})().catch((error) => {
  status.textContent = errorMessage(error);
  status.classList.add('error');
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.captureState) showState(changes.captureState.newValue);
});
document.querySelector('#saved-sessions')!.addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('options.html#sessions') });
});
document
  .querySelector('#options')!
  .addEventListener('click', () => void chrome.runtime.openOptionsPage());
document
  .querySelectorAll('input[name="mode"]')
  .forEach((input) => input.addEventListener('change', modeLabel));
auto.addEventListener('change', async () => {
  const enabled = auto.checked;
  if (!site) return;
  auto.disabled = true;
  status.classList.remove('error');
  try {
    if (enabled && !(await chrome.permissions.request({ origins: [site] })))
      throw new Error('Автомат самбарт энэ сайтын хандалтыг зөвшөөрөх хэрэгтэй.');
    const sites = enabled
      ? [...new Set([...(preferences.enabled ? preferences.sites : []), site])]
      : preferences.sites.filter((value) => value !== site);
    const response = await chrome.runtime.sendMessage({
      target: 'background',
      type: 'set-auto-sites',
      preferences: { enabled: sites.length > 0, sites },
    });
    if (!response?.ok) throw new Error(response?.error || 'Автомат тохиргоог хадгалж чадсангүй.');
    preferences = response.preferences;
    autoEnabled = enabled;
    if (!enabled && site !== permissionOrigin(cachedSettings.endpoint))
      await chrome.permissions.remove({ origins: [site] });
    status.textContent = enabled
      ? 'Энэ сайтад видео илэрвэл самбар өөрөө нээгдэнэ. Дуу зөвхөн таны «Сонсох» товшилтоор дамжина.'
      : 'Энэ сайт дээр автомат самбарыг унтраалаа.';
  } catch (error) {
    auto.checked = autoEnabled;
    status.textContent = errorMessage(error);
    status.classList.add('error');
  } finally {
    auto.disabled = !supported;
  }
});
startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  status.classList.remove('error');
  status.textContent = 'Энэ tab-ийг холбож байна…';
  try {
    const mode = selectedMode(),
      settings = { ...cachedSettings, mode };
    if (
      mode === 'live' &&
      !(await chrome.permissions.request({ origins: [permissionOrigin(settings.endpoint)] }))
    )
      throw new Error(
        'Локал серверийн хандалтыг зөвшөөрөөгүй байна. Холболтын тохиргоог нээнэ үү.',
      );
    await chrome.storage.session.set({ settings });
    const response = await chrome.runtime.sendMessage({
      target: 'background',
      type: 'start',
      mode,
      tabId: currentTabId,
    });
    if (!response?.ok) throw new Error(response?.error || 'Сонсгол эхлүүлж чадсангүй.');
    showState(response.state);
    window.close();
  } catch (error) {
    status.textContent = errorMessage(error);
    status.classList.add('error');
  } finally {
    startButton.disabled = !supported || activeLive;
  }
});
stopButton.addEventListener('click', async () => {
  stopButton.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ target: 'background', type: 'finish' });
    if (!response?.ok) throw new Error(response?.error || 'Сонсголыг дуусгаж чадсангүй.');
  } catch (error) {
    status.textContent = errorMessage(error);
    status.classList.add('error');
    stopButton.disabled = false;
  }
});
