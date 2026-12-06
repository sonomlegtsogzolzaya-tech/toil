import { reportHtml, trustedSuggestion } from '../../../../packages/design-system/export.js';
import type { CheckRecord } from '../../../../packages/contracts/src/index.js';

const button = document.querySelector<HTMLButtonElement>('#print-report')!;
const status = document.querySelector<HTMLElement>('#report-status')!;
button.addEventListener('click', () => window.print());

void (async () => {
  const id = location.hash.slice(1);
  const response = await chrome.runtime.sendMessage({
    target: 'background',
    type: 'read-report',
    id,
  });
  if (!response?.ok || !response.report) throw new Error('Тайлангийн холбоосын хугацаа дууссан.');
  const {
    records,
    demo,
    includeTranscript,
  }: { records: CheckRecord[]; demo: boolean; includeTranscript: boolean } = response.report;
  if (
    records.some(
      ({ result }) =>
        result.grounding && !result.grounding.searchSuggestionsHtml.every(trustedSuggestion),
    )
  )
    throw new Error('Хайлтын санал аюулгүй байдлын шалгалт давсангүй.');
  const entries = records.map(({ claim, result }) => ({ claim, result, history: [] }));
  const page = new DOMParser().parseFromString(
    reportHtml(entries, includeTranscript, demo),
    'text/html',
  );
  document.head.append(...page.head.querySelectorAll('style'));
  document.querySelector('#sheet')!.replaceChildren(...page.body.childNodes);
  status.hidden = true;
  button.disabled = false;
})().catch(() => {
  status.textContent = 'Тайланг нээж чадсангүй. Toil-оос дахин нээнэ үү.';
});
