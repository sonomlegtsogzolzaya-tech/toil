import { isSafeSourceUrl, verdictLabels } from '../../../../packages/contracts/src/index.js';
import { timestamp } from '../../../../packages/design-system/export.js';
import { speakerName } from '../../../../packages/design-system/speakers.js';
import type { SavedSession } from '../shared/saved-sessions.js';
import { mountInterfaceLanguage } from '../../../../packages/design-system/interface-language.js';
mountInterfaceLanguage({ extension: 'options' });
import {
  errorMessage,
  permissionOrigin,
  readSettings,
  validateSettings,
} from '../shared/protocol.js';
import { SITE_GROUPS, readAutoActivation, type AutoActivation } from '../shared/auto-sites.js';
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const status = document.getElementById('status')!;
const tokenState = document.getElementById('token-state')!;
let autoPreferences: AutoActivation = { enabled: false, sites: [] };
async function renderAutoSites() {
  autoPreferences = await readAutoActivation();
  field('auto-enabled').checked = autoPreferences.enabled;
  const list = document.getElementById('auto-sites')!;
  list.replaceChildren();
  const known = new Set(SITE_GROUPS.flatMap((group) => group.sites));
  const groups = [
    ...SITE_GROUPS,
    ...autoPreferences.sites
      .filter((site) => !known.has(site))
      .map((site) => ({
        label: site.replace(/^https?:\/\//, '').replace(/\/\*$/, ''),
        sites: [site],
      })),
  ];
  for (const group of groups) {
    const label = document.createElement('label');
    label.className = 'site-choice';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.sites = JSON.stringify(group.sites);
    input.checked = group.sites.every((site) => autoPreferences.sites.includes(site));
    const text = document.createElement('span');
    text.textContent = group.label;
    label.append(input, text);
    list.append(label);
  }
}
void renderAutoSites().catch((error) => {
  document.getElementById('auto-status')!.textContent = errorMessage(error);
});
document.getElementById('save-auto')!.addEventListener('click', async () => {
  const button = document.getElementById('save-auto') as HTMLButtonElement;
  const notice = document.getElementById('auto-status')!;
  button.disabled = true;
  try {
    const enabled = field('auto-enabled').checked;
    const sites = [
      ...new Set(
        [...document.querySelectorAll<HTMLInputElement>('#auto-sites input:checked')].flatMap(
          (input) => JSON.parse(input.dataset.sites!) as string[],
        ),
      ),
    ];
    if (enabled && !sites.length)
      throw new Error(
        'Самбар гарч ирэх сайтаа сонгоно уу. Бусад сайтыг тухайн tab-ийн Toil цэснээс нэмж болно.',
      );
    if (enabled && !(await chrome.permissions.request({ origins: sites })))
      throw new Error('Сонгосон сайтуудын хандалтыг зөвшөөрөөгүй тул автомат самбарыг асаасангүй.');
    const response = await chrome.runtime.sendMessage({
      target: 'background',
      type: 'set-auto-sites',
      preferences: { enabled, sites },
    });
    if (!response?.ok) throw new Error(response?.error || 'Автомат тохиргоог хадгалж чадсангүй.');
    const endpoint = permissionOrigin((await readSettings()).endpoint);
    const removed = autoPreferences.sites.filter(
      (site) => (!enabled || !sites.includes(site)) && site !== endpoint,
    );
    if (removed.length) await chrome.permissions.remove({ origins: removed });
    await renderAutoSites();
    notice.textContent = enabled
      ? 'Хадгаллаа. Сонгосон сайтад видео илрэхэд самбар нээгдэнэ. Дуу авахын тулд toolbar дахь Toil-ийг дарна.'
      : 'Автомат самбарыг унтраалаа. Toolbar-аас гараар нээж болно.';
  } catch (error) {
    notice.textContent = errorMessage(error);
  } finally {
    button.disabled = false;
  }
});
void (async () => {
  const settings = await readSettings();
  field('endpoint').value = settings.endpoint;
  field('language').value = settings.language;
  field('mode').value = settings.mode;
  field('font').value = settings.font;
  field('cutoff').value = settings.cutoffDate || '';
  const { accessToken } = await chrome.storage.session.get('accessToken');
  tokenState.textContent = accessToken ? 'Энэ сессэд токен тохируулсан.' : 'Токен тохируулаагүй.';
})().catch((error) => {
  status.textContent = errorMessage(error);
});
document.getElementById('settings-form')!.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.classList.remove('error');
  const button = document.querySelector<HTMLButtonElement>('.primary')!;
  button.disabled = true;
  try {
    const settings = validateSettings({
      endpoint: field('endpoint').value,
      language: field('language').value,
      mode: 'live',
      cutoffDate: field('cutoff').value || undefined,
      font: field('font').value,
    });
    const permission = await chrome.permissions.request({
      origins: [permissionOrigin(settings.endpoint)],
    });
    if (!permission) throw new Error('Серверт хандах эрх олгоогүй тул тохиргоог хадгалсангүй.');
    const token = field('token').value.trim();
    if (/^sk[-_]|^AIza[A-Za-z0-9_-]{20}|^AQ\./i.test(token))
      throw new Error(
        'API түлхүүрийг браузерт хадгалахгүй. Серверээс олгосон богино хугацааны токен ашиглана уу.',
      );
    const prior = await readSettings();
    if (prior.endpoint !== settings.endpoint && !token) {
      await chrome.storage.session.remove('accessToken');
      tokenState.textContent = 'Сервер солигдсон тул өмнөх токеныг устгалаа.';
    }
    await chrome.storage.session.set({ settings, ...(token ? { accessToken: token } : {}) });
    field('token').value = '';
    if (token) tokenState.textContent = 'Энэ сессэд токен тохируулсан.';
    status.textContent = 'Хадгаллаа. Сонсголыг дахин эхлүүлэхэд шинэ тохиргоо үйлчилнэ.';
  } catch (error) {
    status.textContent = errorMessage(error);
    status.classList.add('error');
  } finally {
    button.disabled = false;
  }
});
document.getElementById('pair-server')!.addEventListener('click', async () => {
  const button = document.getElementById('pair-server') as HTMLButtonElement;
  button.disabled = true;
  try {
    const endpoint = validateSettings({ endpoint: field('endpoint').value }).endpoint;
    if (!['localhost', '127.0.0.1'].includes(new URL(endpoint).hostname))
      throw new Error('Холбох код зөвхөн энэ компьютерийн localhost серверт үйлчилнэ.');
    const code = field('pair-code').value.trim();
    if (!/^\d{6}$/.test(code)) throw new Error('Студийн 6 оронтой кодыг оруулна уу.');
    if (!(await chrome.permissions.request({ origins: [permissionOrigin(endpoint)] })))
      throw new Error('Серверийн хандалтыг зөвшөөрөөгүй.');
    const response = await fetch(new URL('/api/pair', endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok || typeof result.accessToken !== 'string')
      throw new Error(result.error?.message || 'Холбож чадсангүй. Сервер болон кодыг шалгана уу.');
    const settings = validateSettings({
      endpoint,
      language: field('language').value,
      mode: 'live',
      font: field('font').value,
      cutoffDate: field('cutoff').value || undefined,
    });
    await chrome.storage.session.set({ settings, accessToken: result.accessToken });
    field('mode').value = 'live';
    field('pair-code').value = '';
    field('token').value = '';
    tokenState.textContent = 'Локал сервертэй холбогдлоо.';
    status.textContent = 'Бэлэн. Мэдээний tab дээр toolbar-аас «Шууд» эхлүүлнэ үү.';
    status.classList.remove('error');
  } catch (error) {
    status.textContent = errorMessage(error);
    status.classList.add('error');
  } finally {
    button.disabled = false;
  }
});
document.getElementById('delete-data')!.addEventListener('click', async () => {
  const response = await chrome.runtime.sendMessage({ target: 'background', type: 'delete-data' });
  if (response?.ok) {
    await renderAutoSites();
    field('token').value = '';
    tokenState.textContent = 'Токеныг устгалаа.';
    status.textContent = 'Сонсголыг зогсоож, энэ сессийн бичвэр ба токеныг устгалаа.';
  } else {
    status.textContent = response?.error || 'Устгах боломжгүй байна.';
    status.classList.add('error');
  }
});

const savedList = document.querySelector<HTMLUListElement>('#saved-list')!;
const savedStatus = document.querySelector<HTMLParagraphElement>('#saved-status')!;
const savedDetail = document.querySelector<HTMLElement>('#saved-detail')!;
const savedMessage = (type: string, id?: string) =>
  chrome.runtime.sendMessage({ target: 'background', type, id });

function textElement(tag: string, text: string) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function showSession(session: SavedSession) {
  savedDetail.dataset.sessionId = session.id;
  savedDetail.replaceChildren(textElement('h3', session.title));
  if (session.verdicts.length) {
    const print = document.createElement('button');
    print.type = 'button';
    print.className = 'text-button';
    print.textContent = 'PDF болгон хэвлэх';
    print.addEventListener('click', async () => {
      try {
        const response = await savedMessage('print-saved-session', session.id);
        if (!response?.ok) throw new Error(response?.error || 'Тайланг нээж чадсангүй.');
      } catch (error) {
        savedStatus.textContent = errorMessage(error);
      }
    });
    savedDetail.append(print);
  }
  if (session.mode === 'demo') savedDetail.append(textElement('p', 'Жишээ'));
  if (session.omitted)
    savedDetail.append(
      textElement('p', 'Google хайлтаар шалгасан дүгнэлтийг тусад нь хадгалж болно.'),
    );
  if (session.transcript.length) {
    const transcript = document.createElement('details');
    transcript.open = true;
    transcript.append(textElement('summary', 'Яриа'));
    for (const turn of [...session.transcript].sort((a, b) => a.timestampMs - b.timestampMs)) {
      const name = speakerName(turn.speakerId, turn.speakerLabel, document.documentElement.lang);
      transcript.append(
        textElement(
          'p',
          `${timestamp(turn.timestampMs)} · ${name ? name + ' · ' : ''}${turn.text}`,
        ),
      );
    }
    savedDetail.append(transcript);
  }
  const verdicts = [...session.verdicts].sort(
    (a, b) => a.claim.videoTimestampMs - b.claim.videoTimestampMs,
  );
  for (const { claim, result } of verdicts) {
    const card = document.createElement('section');
    card.append(
      textElement('h4', claim.normalizedClaim),
      textElement('p', `${timestamp(claim.videoTimestampMs)} · ${verdictLabels[result.verdict]}`),
      textElement('p', result.fullExplanationMn),
    );
    for (const source of result.evidence) {
      if (!isSafeSourceUrl(source.url)) continue;
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = source.title;
      const line = document.createElement('p');
      line.append(link);
      card.append(line);
    }
    savedDetail.append(card);
  }
  savedDetail.hidden = false;
}

async function renderSaved() {
  try {
    const response = await savedMessage('list-saved-sessions');
    if (!response?.ok) throw new Error('Хадгалсан сонсголыг нээж чадсангүй.');
    const sessions: Pick<SavedSession, 'id' | 'title' | 'savedAt' | 'mode'>[] = response.sessions;
    savedStatus.textContent = sessions.length ? '' : 'Хадгалсан сонсгол алга.';
    savedList.replaceChildren();
    if (!sessions.some(({ id }) => id === savedDetail.dataset.sessionId)) {
      savedDetail.replaceChildren();
      savedDetail.hidden = true;
    }
    for (const session of sessions) {
      const item = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'text-button';
      open.textContent = session.title;
      open.addEventListener('click', async () => {
        try {
          const result = await savedMessage('open-saved-session', session.id);
          if (!result?.ok || !result.session) throw new Error('Сонсгол олдсонгүй.');
          showSession(result.session);
        } catch (error) {
          savedStatus.textContent = errorMessage(error);
        }
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-button';
      remove.textContent = 'Устгах';
      remove.setAttribute('aria-label', `Сонсгол устгах · ${session.title}`);
      remove.addEventListener('click', async () => {
        try {
          const result = await savedMessage('delete-saved-session', session.id);
          if (!result?.ok) throw new Error('Сонсголыг устгаж чадсангүй.');
          await renderSaved();
        } catch (error) {
          savedStatus.textContent = errorMessage(error);
        }
      });
      item.append(
        open,
        textElement('small', new Date(session.savedAt).toLocaleDateString('mn-MN')),
        remove,
      );
      savedList.append(item);
    }
  } catch (error) {
    savedStatus.textContent = errorMessage(error);
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.savedSessions) void renderSaved();
});
void renderSaved();
if (location.hash === '#sessions') document.getElementById('sessions')!.scrollIntoView();
