import { mn } from './i18n.js';
import type { Entry } from './types.js';
import { speakerName } from './speakers.js';
import { evidenceLabels } from './evidence-labels.js';
import { isSafeSourceUrl, verdictLabels } from '../contracts/src/index.js';
export function trustedSuggestion(html: string): boolean {
  if (typeof document === 'undefined' || html.length > 60000) return false;
  const template = document.createElement('template');
  template.innerHTML = html;
  if (
    template.content.querySelector(
      'script,meta,base,iframe,frame,object,embed,form,input,textarea,button,link',
    )
  )
    return false;
  for (const element of template.content.querySelectorAll('*'))
    for (const attribute of element.attributes) {
      if (/^on/i.test(attribute.name)) return false;
      if (
        ['href', 'xlink:href', 'action', 'formaction'].includes(attribute.name.toLowerCase()) &&
        !isSafeSourceUrl(attribute.value)
      )
        return false;
    }
  return true;
}
export const suggestionDocument = (html: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src https:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><body>${html}</body>`;
function assertIndividualExport(entries: Entry[]) {
  if (entries.some((entry) => entry.result.grounding) && entries.length !== 1)
    throw new Error('Gemini / Google Search-ийн дүнг нэг нэгээр нь хувийн хэрэглээнд хадгална.');
}
export const escape = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
export function safeUrl(value: string): string | undefined {
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return;
    return u.href;
  } catch {
    return;
  }
}
export const timestamp = (ms: number) =>
  `${Math.floor(ms / 60000)
    .toString()
    .padStart(2, '0')}:${Math.floor((ms / 1000) % 60)
    .toString()
    .padStart(2, '0')}`;
export function reportData(entries: Entry[], includeTranscript: boolean, demo: boolean) {
  assertIndividualExport(entries);
  return {
    schemaVersion: '1.0',
    brand: 'ТОЛЬ AI',
    createdAt: new Date().toISOString(),
    mode: demo ? 'demo' : 'live',
    disclaimer: 'AI-generated; verify primary sources. ' + (demo ? mn.demoNotice : ''),
    claims: entries.map(({ claim, result, history, note }) => ({
      claim: includeTranscript ? claim : { ...claim, originalText: undefined },
      result,
      history,
      note,
    })),
  };
}
const reportStyles = `
  :root{font:15px/1.55 system-ui,sans-serif;color:#18261f;background:#f5f6f4}
  body{margin:0;padding:28px}
  .report-toolbar,.report-sheet,#report-status{max-width:820px;margin:auto}
  .report-toolbar{display:flex;justify-content:flex-end;margin-block-end:12px}
  .report-toolbar button{background:#18261f;color:white;border:0;border-radius:8px;padding:10px 16px;font:inherit;cursor:pointer}
  .report-toolbar button:disabled{opacity:.45}
  .report-sheet{background:white;border:1px solid #dce3dc;border-radius:14px;padding:32px;overflow-wrap:anywhere}
  h1{font-size:32px;margin:0 0 6px}h2{font-size:19px;margin:4px 0;break-after:avoid}
  .report-meta{color:#50655a}.report-meta p{margin:.4em 0}
  .report-counts{display:flex;flex-wrap:wrap;gap:12px 22px;margin:20px 0;padding:12px 0;border-block:1px solid #dce3dc;break-inside:avoid}
  .report-counts span{display:flex;gap:6px}.report-counts strong{font-variant-numeric:tabular-nums}
  .report-card{border-bottom:1px solid #dce3dc;padding:14px 0}.report-card p{margin:.45em 0}
  .report-card footer{color:#50655a;margin-top:.7em}
  .report-source{margin:.65em 0;break-inside:avoid}
  small{color:#50655a}a{color:#184a38;text-underline-offset:2px}
  blockquote{border-left:2px solid #86a493;margin-left:0;padding-left:12px;break-inside:avoid}
  .report-sheet > footer{margin:22px 0 0;color:#50655a;font-size:.85em}
  @page{size:A4;margin:16mm}
  @media print{
    :root{background:white}body{margin:0;padding:0;font-size:11pt}
    .report-toolbar,#report-status{display:none}
    .report-sheet{border:0;border-radius:0;padding:0;max-width:none}
    .report-source a::after{content:' (' attr(href) ')';font-size:.82em}
  }
  @media screen and (max-width:560px){body{padding:12px}.report-sheet{padding:18px}}
`;

export function reportHtml(entries: Entry[], includeTranscript: boolean, demo: boolean) {
  assertIndividualExport(entries);
  const cards = [...entries]
    .sort((a, b) => a.claim.videoTimestampMs - b.claim.videoTimestampMs)
    .map(({ claim, result, history, note }) => {
      const speaker = speakerName(claim.speakerId, claim.speakerLabel);
      const grounding = result.grounding
        ? `<section><h3>Gemini эх хариу · Google Search</h3><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escape(result.grounding.originalResponseText)}</pre>${result.grounding.searchSuggestionsHtml.map((html) => `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" title="Google хайлтын санал" style="width:100%;height:240px;border:0" srcdoc="${escape(suggestionDocument(html))}"></iframe>`).join('')}</section>`
        : '';
      const sources = result.evidence
        .map((source) => {
          const href = safeUrl(source.url);
          const { kind, stance } = evidenceLabels(source, mn);
          return `<div class="report-source">${href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(source.title)}</a>` : escape(source.title)}<br><small>${escape(source.domain)} · <span data-source-kind>${kind}</span> · ${escape(source.publishedAt || mn.undated)} · <span data-source-stance>${stance}</span></small><p>${escape(source.excerpt)}<br><small>${mn.summary}</small></p>${source.provenanceNotes ? `<p><small>${escape(source.provenanceNotes)}</small></p>` : ''}</div>`;
        })
        .join('');
      return `<article class="report-card"><small>${timestamp(claim.videoTimestampMs)}${speaker ? ` · ${escape(speaker)}` : ''} · ${escape(verdictLabels[result.verdict as keyof typeof verdictLabels] || result.verdict)}</small><h2>${escape(claim.normalizedClaim)}</h2>${includeTranscript ? `<blockquote>${escape(claim.originalText)}</blockquote>` : ''}<p>${escape(result.conciseReasonMn)}</p><p>${escape(result.fullExplanationMn)}</p>${sources}<p>${escape(result.missingEvidence.join(' '))}</p>${grounding}<footer><small>${escape(result.modelInfo?.provider)} / ${escape(result.modelInfo?.model)}${history.length ? ` · ${history.length} засвар` : ''}</small></footer>${note ? `<p>${mn.report}: ${escape(note)}</p>` : ''}</article>`;
    })
    .join('');
  const summary = entries.some(({ result }) => result.grounding)
    ? ''
    : `<div class="report-counts">${Object.entries(verdictLabels)
        .map(([verdict, label]) => {
          const count = entries.filter(({ result }) => result.verdict === verdict).length;
          return count ? `<span><strong>${count}</strong> ${escape(label)}</span>` : '';
        })
        .join('')}</div>`;
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}`;
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>Toil · Баримтын тайлан</title><style>${reportStyles}</style></head><body><main class="report-sheet"><h1>Баримтын тайлан</h1><div class="report-meta"><p>Toil · ${date} · ${entries.length} мэдэгдэл</p>${demo ? `<p>${mn.demoNotice}</p>` : ''}</div>${summary}${cards}<footer>${mn.methodBody}</footer></main></body></html>`;
}
export function downloadReport(
  format: string,
  entries: Entry[],
  includeTranscript: boolean,
  demo: boolean,
) {
  if (entries.some((entry) => entry.result.grounding)) {
    assertIndividualExport(entries);
    if (!['json', 'html'].includes(format))
      throw new Error(
        'Gemini-ийн нэг дүнг эх хариу, хайлтын саналтай нь JSON эсвэл HTML болгон хадгална.',
      );
    if (
      !entries.every((entry) =>
        entry.result.grounding?.searchSuggestionsHtml.every(trustedSuggestion),
      )
    )
      throw new Error('Хайлтын санал аюулгүй байдлын шалгалт давсангүй.');
  }
  const data = reportData(entries, includeTranscript, demo);
  let text = '',
    mime = 'text/plain;charset=utf-8';
  if (format === 'json') {
    text = JSON.stringify(data, null, 2);
    mime = 'application/json';
  }
  if (format === 'md') {
    text =
      `# ТОЛЬ AI\n\n${data.disclaimer}\n\n` +
      entries
        .map(
          ({ claim, result, note }) =>
            `## ${timestamp(claim.videoTimestampMs)} ${claim.normalizedClaim}\n\n${result.verdict} · ${result.status}\n\n${result.conciseReasonMn}\n\n${includeTranscript ? '> ' + claim.originalText + '\n\n' : ''}${result.evidence.map((s) => `- ${s.title}: ${safeUrl(s.url) || ''} (${s.stance})`).join('\n')}\n\n${note || ''}`,
        )
        .join('\n\n');
  }
  if (format === 'csv') {
    const cell = (v: unknown) =>
      '"' +
      String(v ?? '')
        .replace(/^[=+@\-\t\r]/, "'$&")
        .replace(/"/g, '""') +
      '"';
    text =
      '\uFEFF' +
      [
        ['timestamp', 'claim', 'verdict', 'reason', 'sources'],
        ...entries.map(({ claim, result }) => [
          timestamp(claim.videoTimestampMs),
          claim.normalizedClaim,
          result.verdict,
          result.conciseReasonMn,
          result.evidence.map((s) => s.url).join(' | '),
        ]),
      ]
        .map((r) => r.map(cell).join(','))
        .join('\r\n');
    mime = 'text/csv;charset=utf-8';
  }
  if (format === 'html') {
    text = reportHtml(entries, includeTranscript, demo);
    mime = 'text/html;charset=utf-8';
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `tol-evidence-${new Date().toISOString().slice(0, 10)}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
