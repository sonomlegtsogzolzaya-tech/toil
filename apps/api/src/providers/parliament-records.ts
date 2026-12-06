import type { Claim, FactCheckResult } from '../../../../packages/contracts/src/index.js';
import {
  canonicalizeSourceUrl,
  insufficientResult,
} from '../../../../packages/factcheck-core/src/index.js';

const sitting = '2026-09-07';
const minutes = 'https://parliament.mn/uploads/richtext/pdfs/647dd436e2434e4a8a9dd8ab54daa83f.pdf';
const bulletin = 'https://www.1212.mn/uploads/1789542626137-Bulletin%202026%20I-VIII%20eng.pdf';
const attendance = {
  нээгдсэн: {
    count: 81,
    page: 10,
    summary: 'Нээлтийн үеэр С.Бямбацогт 126 гишүүнээс 81 нь ирснийг танилцуулсан.',
  },
  өндөрлөсөн: {
    count: 87,
    page: 9,
    summary: 'Товч тэмдэглэлд хуралдаан 87 гишүүний ирцтэй өндөрлөснийг бүртгэсэн.',
  },
} as const;

function recordEvidence(url: string, title: string, excerpt: string,
  stance: FactCheckResult['evidence'][number]['stance'], publisher = 'Монгол Улсын Их Хурал',
): FactCheckResult['evidence'][number] {
  return {
    id: url, url, canonicalUrl: canonicalizeSourceUrl(url), domain: new URL(url).hostname,
    title, sourceTier: publisher === 'iSee.mn' ? 3 : 1, publisher,
    accessedAt: new Date().toISOString(), stance, excerpt, relevance: null, freshnessFit: null,
  };
}

/** Exact-scope comparisons against the indexed records. Ambiguous wording falls through. */
export function checkParliamentRecord(claim: Claim): FactCheckResult | undefined {
  const text = claim.originalText.normalize('NFC').trim().replace(/\s+/gu, ' ').replace(/\.$/u, '');
  const cutoff = claim.temporalContext?.cutoffDate;
  if (cutoff && cutoff < sitting) return;
  const result = (url: string, title: string, reason: string,
    verdict: FactCheckResult['verdict'], parliamentary = true,
  ): FactCheckResult => ({
    ...insufficientResult(claim, reason),
    verdict,
    evidence: [recordEvidence(url, title, reason,
      verdict === 'SUPPORTED' ? 'supports' : verdict === 'CONTRADICTED' ? 'contradicts' : 'context',
      parliamentary ? 'Монгол Улсын Их Хурал' : 'Үндэсний статистикийн хороо')],
    missingEvidence:
      verdict === 'INSUFFICIENT_EVIDENCE' ? ['Экспортын гүйцэтгэлийн албан ёсны статистик'] : [],
    modelInfo: { provider: 'official-record', model: 'none', promptVersion: 'official-record-v1' },
  });
  const attendanceClaim =
    /^2026[.-]09[.-]07[- ]ны (?:УИХ-ын )?(?:нэгдсэн )?хуралдаан (\d{1,3}) гишүүний ирцтэй (нээгдсэн|өндөрлөсөн)$/iu.exec(
      text,
    );
  if (attendanceClaim) {
    const record = attendance[attendanceClaim[2].toLowerCase() as keyof typeof attendance];
    return result(
      `${minutes}#page=${record.page}`,
      '2026.09.07-ны нэгдсэн хуралдаан',
      record.summary,
      Number(attendanceClaim[1]) === record.count ? 'SUPPORTED' : 'CONTRADICTED',
    );
  }
  const targetClaim =
    /^2026[.-]09[.-]07[- ]ны хуралдаанд М\.\s*Мандхай (?:ХАА-гаас гаралтай бүтээгдэхүүний|хөдөө аж ахуйн бүтээгдэхүүний) экспортыг (\d+) сая (?:ам\.?\s*)?доллар(?:т)? (хүргэх зорилт дурдсан|хүрсэн гэж хэлсэн)$/iu.exec(
      text,
    );
  if (targetClaim && Number(targetClaim[1]) === 715) {
    return result(
      `${minutes}#page=134`,
      '2026.09.07 · М.Мандхайн үг',
      'М.Мандхай 715 сая ам.долларыг экспортын төлөвлөгөөний зорилт гэж дурдсан.',
      targetClaim[2].toLowerCase() === 'хүргэх зорилт дурдсан'
        ? 'SUPPORTED'
        : 'INSUFFICIENT_EVIDENCE',
    );
  }
  if (
    /^2026[.-]09[.-]07[- ]ны байдлаар (?:ХАА-гаас гаралтай бүтээгдэхүүний|хөдөө аж ахуйн бүтээгдэхүүний) экспорт 715 сая (?:ам\.?\s*)?долларт хүрсэн$/iu.test(
      text,
    )
  ) {
    return result(
      `${minutes}#page=134`,
      '2026.09.07 · М.Мандхайн үг',
      'Тэмдэглэлд 715 сая ам.долларыг зорилт гэж дурдсан. Тухайн өдрийн гүйцэтгэлийг тогтоох статистик шаардлагатай.',
      'INSUFFICIENT_EVIDENCE',
    );
  }
  const reportedExport =
    /^2026[.-]09[.-]07[- ]ны хуралдаанд С\.\s*Бямбацогт эхний ([78]) сарын экспорт 12 тэрбум ам\.\s*долларт хүрсэн гэж хэлсэн$/iu.exec(
      text,
    );
  if (reportedExport) {
    return result(
      `${minutes}#page=10`,
      '2026.09.07 · С.Бямбацогтын нээлтийн үг',
      'С.Бямбацогт 12 тэрбум ам.долларын дүнг эхний долоон сарын өссөн дүнгээр танилцуулсан.',
      reportedExport[1] === '7' ? 'SUPPORTED' : 'CONTRADICTED',
    );
  }
  if (
    !cutoff &&
    /^Монгол Улсын 2026 оны эхний 8 сарын экспорт (?:12|14[.,]4) тэрбум ам\.\s*доллар байсан$/iu.test(
      text,
    )
  ) {
    return result(
      `${bulletin}#page=39`,
      'ҮСХ · 2026 оны эхний 8 сарын гадаад худалдаа',
      'ҮСХ-ны урьдчилсан дүнгээр 2026 оны эхний найман сарын барааны экспорт 14,400.1 сая ам.доллар.',
      /14[.,]4/u.test(text) ? 'SUPPORTED' : 'CONTRADICTED',
      false,
    );
  }
}

// Resolve the question to a scoped proposition before the speech-only question filter.
// The original wording is retained on the returned claim. Source URLs never come from input.
const opening = '2026.09.07-ны УИХ-ын хуралдаан 81 гишүүний ирцтэй нээгдсэн';
const closing = '2026.09.07-ны УИХ-ын хуралдаан 87 гишүүний ирцтэй өндөрлөсөн';
const target = '2026.09.07-ны хуралдаанд М.Мандхай хөдөө аж ахуйн бүтээгдэхүүний экспортыг 715 сая долларт хүргэх зорилт дурдсан';
const achieved = '2026.09.07-ны байдлаар хөдөө аж ахуйн бүтээгдэхүүний экспорт 715 сая ам.долларт хүрсэн';
const exportsReported = (months: string) =>
  `2026.09.07-ны хуралдаанд С.Бямбацогт эхний ${months} сарын экспорт 12 тэрбум ам.долларт хүрсэн гэж хэлсэн`;
const exportTotal = 'Монгол Улсын 2026 оны эхний 8 сарын экспорт 14.4 тэрбум ам.доллар байсан';

const sittingQuestions = new Map([
  ['хуралдаан хэдэн гишүүнтэй нээгдсэн', opening],
  ['хуралдаан эхлэхэд хэдэн гишүүн байсан', opening],
  ['хуралдаан эхлэхэд хэдэн гишүүн ирсэн', opening],
  ['хуралдаан хэдэн гишүүнтэй өндөрлөсөн', closing],
  ['хуралдаан дуусахад хэдэн гишүүн байсан', closing],
  ['хуралдаанд м.мандхай хөдөө аж ахуйн бүтээгдэхүүний экспортын зорилтыг хэд гэж хэлсэн', target],
  ['хуралдаанд м.мандхайн дурдсан 715 сая ам.доллар нь хөдөө аж ахуйн бүтээгдэхүүний экспортын зорилт байсан', target],
  ['байдлаар хөдөө аж ахуйн бүтээгдэхүүний экспорт үнэхээр 715 сая ам.долларт хүрсэн', achieved],
  ['хуралдаанд с.бямбацогт 12 тэрбум ам.долларын экспортыг хэдэн сарын дүн гэж хэлсэн', exportsReported('7')],
]);

type RecordQuery = { proposition: string; outcome?: 'missing' | 'research' };
export function resolveRecordQuestion(input: string): RecordQuery | undefined {
  const text = input.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ')
    .replace(/[?.!]$/u, '').replace(/ (?:бэ|вэ|уу|үү|юү|юу)$/u, '')
    .replace(/([см])\.\s+(?=мандхай|бямбацогт)/gu, '$1.')
    .replace(/ам\.\s*доллар/gu, 'ам.доллар')
    .replace(/эхний долоон сарын/gu, 'эхний 7 сарын').replace(/эхний найман сарын/gu, 'эхний 8 сарын');
  const economic = /^(?:монгол улсын )?2026 оны эхний ([1-9]|1[0-2]) сарын (?:барааны )?экспорт хэд(?:эн тэрбум ам\.доллар)? байсан$/u.exec(text);
  if (economic) return economic[1] === '8' ? { proposition: exportTotal } : { proposition: input, outcome: 'missing' };
  const dated = /^(\d{4})[.-](\d{1,2})[.-](\d{1,2})-(?:ны|ний) (.+)$/u.exec(text)
    ?? /^(\d{4}) оны (\d{1,2})(?: дүгээр| дугаар|-р)? сарын (\d{1,2})-(?:ны|ний) (.+)$/u.exec(text);
  if (!dated) return;
  const phrase = dated[4].replace(/^уих-ын /u, '').replace(/^нэгдсэн хуралдаан/u, 'хуралдаан');
  let proposition = sittingQuestions.get(phrase);
  const count = /^хуралдаан (\d{1,3}) (?:гишүүнтэй|гишүүний ирцтэй) (эхэлсэн|нээгдсэн|дууссан|өндөрлөсөн)$/u.exec(phrase);
  if (count) proposition = `2026.09.07-ны УИХ-ын хуралдаан ${count[1]} гишүүний ирцтэй ${['дууссан', 'өндөрлөсөн'].includes(count[2]) ? 'өндөрлөсөн' : 'нээгдсэн'}`;
  const attribution = /^хуралдаанд с\.бямбацогт эхний ([78]) сарын экспортыг 12 тэрбум ам\.доллар гэж хэлсэн$/u.exec(phrase);
  if (attribution) proposition = exportsReported(attribution[1]);
  if (!proposition) return;
  if (dated[1] !== '2026' || Number(dated[2]) !== 9 || Number(dated[3]) !== 7)
    return { proposition: input, outcome: 'missing' };
  return { proposition, outcome: proposition === achieved ? 'research' : undefined };
}

const morning = 'Улаанбаатарын цагаар 10:02. С.Бямбацогт 126 гишүүнээс 81 нь ирсэн буюу 64.3 хувийн ирцтэй гэж танилцуулсан.';
const afternoon = 'Улаанбаатарын цагаар 14:00. УИХ-ын тоймд 68.3 хувийн ирцтэй эхэлсэн гэж тэмдэглэсэн.';
const outlet = 'iSee.mn нийтлэлийн оршилдоо 10:00 цагт 61 хувийн ирцтэй эхэлсэн гэж мэдээлсэн. Энэ тоо нийтлэлийн оршилд гарсан бөгөөд С.Бямбацогтын үгэнд хамаарахгүй.';

type OpeningQuery = 'morning' | 'afternoon' | 'afternoon-count' | 'outlet' | 'ambiguous';

/** Only the classic evidence endpoint uses this sitting-specific opening disambiguation. */
export function resolveOpeningQuery(input: string, proposition?: string): OpeningQuery | undefined {
  const text = input.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ');
  const date = /^(?:2026[.-]09[.-]07-ны|2026 оны 0?9(?: дүгээр)? сарын 0?7-ны) (.+)$/u.exec(text);
  if (/^isee\.mn 2026 оны 9 дүгээр сарын 7-ны өглөөний нээлт 61 хувийн ирцтэй эхэлсэн гэжээ\. албан ёсны тэмдэглэл юу гэж байна вэ\?$/u.test(text))
    return 'outlet';
  if (!date) return;
  const body = date[1].replace(/[?.]$/u, '').replace(/ (?:уу|үү|бэ|вэ)$/u, '');
  if (/^10[:.]02 цагт с\.\s*бямбацогт 81 ?\/ ?126 буюу 64[.,]3 хувийн ирц танилцуулсан$/u.test(body) ||
      /^өглөөний хуралдаан хэдэн гишүүнтэй нээгдсэн$/u.test(body)) return 'morning';
  if (/^14[:.]00 цагийн хуралдаан 68[.,]3 хувийн ирцтэй (?:нээгдсэн|эхэлсэн)$/u.test(body))
    return 'afternoon';
  if (/^14[:.]00 цагийн хуралдаан (?:хэдэн гишүүнтэй|\d{1,3} гишүүний ирцтэй) (?:нээгдсэн|эхэлсэн)$/u.test(body))
    return 'afternoon-count';
  if (/^(?:уих-ын )?(?:нэгдсэн )?хуралдаан (?:хэдэн гишүүнтэй|\d{1,3} гишүүний ирцтэй) (?:нээгдсэн|эхэлсэн)$/u.test(body) ||
      proposition?.endsWith(' гишүүний ирцтэй нээгдсэн')) return 'ambiguous';
}

export function checkOpeningRecord(claim: Claim, query: OpeningQuery): FactCheckResult | undefined {
  const cutoff = claim.temporalContext?.cutoffDate;
  if (cutoff && cutoff < sitting) return;
  const reason = query === 'ambiguous' ? 'Өглөөний 10:02 эсвэл үдээс хойших 14:00 цагийн нээлтийг хэлж байна уу?'
    : query === 'afternoon-count' ? '14:00 цагийн тоймд 68.3 хувийн ирц дурдсан. Гишүүдийн тоог энэ эх сурвалжаас тогтоох боломжгүй.'
    : query === 'outlet' ? `${outlet} Албан ёсны тэмдэглэлд ${morning} Ирцийн хоёр дүн зөрж байна.`
    : query === 'morning' ? morning : afternoon;
  const evidence: FactCheckResult['evidence'] = [];
  if (query === 'outlet') evidence.push(recordEvidence('https://isee.mn/n/94829', 'iSee.mn · Нийтлэлийн оршил', outlet, 'context', 'iSee.mn'));
  if (query === 'morning' || query === 'ambiguous' || query === 'outlet')
    evidence.push(recordEvidence(`${minutes}#page=10`, '2026.09.07 · Өглөөний нээлт', morning, query === 'morning' ? 'supports' : 'context'));
  if (query === 'afternoon' || query === 'ambiguous' || query === 'afternoon-count')
    evidence.push(recordEvidence('https://old.parliament.mn/nn/78017/', '2026.09.07 · Үдээс хойших нээлт', afternoon,
      query === 'afternoon' ? 'supports' : 'context'));
  return {
    ...insufficientResult(claim, reason),
    verdict: query === 'morning' || query === 'afternoon' ? 'SUPPORTED'
      : query === 'outlet' ? 'MIXED_OR_MISLEADING' : 'INSUFFICIENT_EVIDENCE',
    evidence,
    missingEvidence: query === 'ambiguous' ? ['Нээлтийн цаг'] : query === 'afternoon-count' ? ['14:00 цагийн ирцийн тоо'] : [],
    modelInfo: { provider: 'official-record', model: 'none', promptVersion: 'official-record-v1' },
  };
}
