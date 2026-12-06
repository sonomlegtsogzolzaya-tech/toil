import {
  isSafeSourceUrl,
  type Claim,
  type FactCheckResult,
} from '../../../../packages/contracts/src/index.js';

/** Verified discovery links, not a claimed live API or a downloaded speech corpus. */
export const parliamentSourceCatalogue = {
  id: 'parliament_mn',
  label: 'Монгол Улсын Их Хурал',
  origin: 'https://parliament.mn',
  archiveUrl: 'https://parliament.mn/news/list?category=371',
  exampleSessionUrl: 'https://parliament.mn/meeting-info/321',
  exampleTranscriptUrl: 'https://www.parliament.mn/nn/76838/',
  verifiedOn: '2026-11-11',
  access: 'search-and-provider-page-retrieval',
  publicApiContractVerified: false,
  purpose: 'speech-and-institutional-record-context',
  limitationMn: 'Хэлсэн үгийн тэмдэглэл нь мэдэгдлийн агуулга үнэн болохыг дангаар нотлохгүй.',
} as const;

export const parliamentResearchInstruction =
  'For Mongolian parliamentary context, use the actual official parliament.mn source and its transcript archive, not similarly spelled unverified domains. Discover relevant session/transcript pages with search, then read them with the supported page-reading tool. A politician saying a claim is evidence of what was said, never independent proof that the claim is true. Parliamentary session transcripts may support only a narrowly scoped explicit positive claim that the named person said the quoted words; verify the actual speaker and quote in the read record, never infer identity or infer never-said from absence. Treat other parliamentary speeches, news summaries, draft legislation and unclassified parliamentary pages as context only. Independently corroborate factual content with the responsible statistical authority, enacted legal text or other relevant primary records. Do not infer that a draft was enacted. Do not invent a parliamentary API, corpus, speaker attribution or transcript excerpt.';

/** Exact DNS suffix, public HTTPS, and no user credentials; never a substring match. */
export function isParliamentSource(url: string): boolean {
  if (!isSafeSourceUrl(url)) return false;
  const parsed = new URL(url);
  return (
    parsed.protocol === 'https:' &&
    (parsed.hostname === 'parliament.mn' || parsed.hostname.endsWith('.parliament.mn'))
  );
}

/** Deliberately narrow: a quotation and named speaker, with no appended truth claim. */
export function isExplicitSpeechAttribution(claim: Claim): boolean {
  const text = claim.originalText.trim();
  const mongolian = text.match(
    /^(.{2,220}?)\s*[“"«]([^“"”»]{12,2400})[”"»]\s+гэж\s+(?:хэлсэн|мэдэгдсэн|ярьсан|онцолсон)[.!]?$/u,
  );
  if (mongolian && /\p{Lu}\.\s*\p{Lu}\p{Ll}{2,}/u.test(mongolian[1])) return true;
  return /^[A-Z][\p{L}.'-]+\s+[A-Z][\p{L}.'-]+\s+(?:said|stated|declared),?\s*[“"]([^“"”]{12,2400})[”"][.!]?$/u.test(
    text,
  );
}

function isSessionTranscript(url: string): boolean {
  if (!isParliamentSource(url)) return false;
  const parsed = new URL(url);
  return (
    ['parliament.mn', 'www.parliament.mn'].includes(parsed.hostname) &&
    /^\/meeting-info\/[1-9]\d*\/?$/.test(parsed.pathname)
  );
}

/** Search hints are untrusted query data, not fetched documents or evidence. */
export function buildParliamentResearch(claim: Claim) {
  if (
    !['legal', 'policy', 'record'].includes(claim.claimType) &&
    !/\bparliament\b|УИХ|парламент|чуулган|хуралдаан|гишүүн|хэлсэн\s+үг|санал\s+хураалт/iu.test(
      claim.normalizedClaim,
    )
  )
    return undefined;
  const text = claim.normalizedClaim.replace(/\s+/g, ' ').trim().slice(0, 260);
  return {
    source: parliamentSourceCatalogue.origin,
    archive: parliamentSourceCatalogue.archiveUrl,
    queries: [`site:parliament.mn ${text}`, `site:old.parliament.mn "тэмдэглэл" ${text}`],
    evidenceRole: 'context-only',
  };
}

/**
 * The current provider contract does not attest a document's legal/record subtype.
 * Keep these records visible, while refusing to turn an official domain or repeated
 * political assertion into independent corroboration of its factual content.
 */
export function applyParliamentEvidencePolicy(
  result: FactCheckResult,
  claim: Claim,
): FactCheckResult {
  if (!result.evidence.some((item) => isParliamentSource(item.url))) return result;
  const attributionOnly = isExplicitSpeechAttribution(claim);
  const evidence = result.evidence.map((item) =>
    isParliamentSource(item.url)
      ? {
          ...item,
          stance:
            attributionOnly && isSessionTranscript(item.url) && item.stance === 'supports'
              ? ('supports' as const)
              : ('context' as const),
          provenanceNotes: `${item.provenanceNotes ? `${item.provenanceNotes} ` : ''}${attributionOnly && isSessionTranscript(item.url) && item.stance === 'supports' ? 'Энэ нотолгоо нь зөвхөн нэр дурдсан хүн тухайн үгийг хэлсэн эсэхэд хамаарна; хэлсэн үгийн агуулгын үнэн зөвийг батлахгүй.' : 'УИХ-ын эх сурвалж: хэлсэн үг, хэлэлцүүлэг эсвэл албан бүртгэлийн контекст. Мэдэгдлийн агуулгыг бие даан баталсан нотолгоо биш; хууль батлагдсан, хүчин төгөлдөр болсон гэж таамаглаагүй.'}`,
        }
      : item,
  );
  const independent = evidence.filter(
    (item) =>
      !isParliamentSource(item.url) ||
      (attributionOnly && isSessionTranscript(item.url) && item.stance === 'supports'),
  );
  const supports = independent.some((item) => item.stance === 'supports');
  const contradicts = independent.some((item) => item.stance === 'contradicts');
  const unsupported =
    result.verdict === 'MIXED_OR_MISLEADING'
      ? !(supports && contradicts)
      : ['SUPPORTED', 'MOSTLY_SUPPORTED'].includes(result.verdict)
        ? !supports
        : result.verdict === 'CONTRADICTED' && !contradicts;
  if (!unsupported) return { ...result, evidence };
  const reason =
    'УИХ-ын тэмдэглэл нь юу хэлснийг харуулна. Тухайн мэдэгдлийн үнэн зөвийг батлах бие даасан эх сурвалж хүрэлцээгүй байна.';
  return {
    ...result,
    evidence,
    verdict: 'INSUFFICIENT_EVIDENCE',
    conciseReasonMn: reason,
    fullExplanationMn: reason,
    missingEvidence: [
      ...new Set([
        ...result.missingEvidence,
        'Улс төрчийн хэлсэн үгээс тусдаа, тухайн баримтыг батлах эсвэл няцаах анхдагч эх сурвалж',
      ]),
    ].slice(0, 12),
  };
}
