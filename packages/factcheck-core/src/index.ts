import {
  ClaimSchema,
  FactCheckResultSchema,
  type CheckRequest,
  type Claim,
  type EvidenceItem,
  type FactCheckResult,
} from '../../contracts/src/index.js';
import { checkWorthiness, normalizeTranscript } from '../../mongolian-nlp/src/index.js';

export function createClaim(request: CheckRequest, indexedQuestion = false): Claim | null {
  const normalized = normalizeTranscript(request.text),
    worthiness = checkWorthiness(normalized.normalized);
  if (!worthiness.worthy && !indexedQuestion) return null;
  return ClaimSchema.parse({
    id: crypto.randomUUID(),
    sessionId: request.sessionId,
    originalText: request.text,
    normalizedClaim: normalized.normalized,
    language: normalized.language,
    checkworthiness: 1,
    claimType: worthiness.type,
    entities: normalized.entities,
    temporalContext: request.cutoffDate ? { cutoffDate: request.cutoffDate } : undefined,
    videoTimestampMs: request.videoTimestampMs,
  });
}
export function provisionalResult(claim: Claim, demo = false): FactCheckResult {
  return FactCheckResultSchema.parse({
    claimId: claim.id,
    status: 'provisional',
    verdict: 'INSUFFICIENT_EVIDENCE',
    conciseReasonMn: 'Мэдэгдлийг илрүүллээ. Эх сурвалжийг шалгаж байна.',
    fullExplanationMn: 'Энэ бол түр төлөв. Ярианы өнгө, итгэлтэй байдал нь нотолгоо болохгүй.',
    evidence: [],
    missingEvidence: ['Бие даасан эх сурвалж'],
    confidence: {
      claimExtraction: null,
      speakerAttribution: 0,
      evidenceCoverage: null,
      verdictStability: null,
    },
    modelInfo: {
      provider: demo ? 'demo' : 'pending',
      model: 'none',
      promptVersion: 'tol-evidence-v1',
    },
    createdAt: new Date().toISOString(),
    demo,
    revision: 1,
  });
}
export function insufficientResult(claim: Claim, reason: string, demo = false): FactCheckResult {
  return {
    ...provisionalResult(claim, demo),
    status: 'grounded',
    conciseReasonMn: reason,
    fullExplanationMn: reason,
    revision: 2,
  };
}
/** An unavailable service is not evidence, and cannot produce a truth verdict. */
export function unavailableResult(claim: Claim, reason: string): FactCheckResult {
  return {
    ...provisionalResult(claim),
    status: 'unavailable',
    conciseReasonMn: reason.slice(0, 1000),
    fullExplanationMn: reason.slice(0, 6000),
    modelInfo: { provider: 'unavailable', model: 'none', promptVersion: 'tol-evidence-v1' },
    revision: 2,
  };
}
export function canonicalizeSourceUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
  url.hostname = url.hostname.toLowerCase();
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/$/, '');
  return url.toString();
}
/** Tier is a routing hint, never an accuracy score. Unknown domains stay unranked. */
export function sourceTier(domain: string): 1 | 2 | 3 | 4 {
  const fiscalPublishers = [
    'audit.mn',
    'mof.gov.mn',
    'shilendans.gov.mn',
    'customs.gov.mn',
    'gaali.mn',
  ];
  if (fiscalPublishers.includes(domain.replace(/^www\./u, ''))) return 1;
  const primary = [
    'un.org',
    'un.int',
    'legalinfo.mn',
    '1212.mn',
    'nso.mn',
    'mongolbank.mn',
    'parliament.mn',
    'gec.gov.mn',
    'who.int',
  ];
  return primary.some((d) => domain === d || domain.endsWith(`.${d}`)) ? 1 : 4;
}
export function enforceEvidencePolicy(
  result: FactCheckResult,
  claim: Claim,
  providerSourceUrls?: Set<string>,
): FactCheckResult {
  let evidence: EvidenceItem[] = result.evidence.filter(
    (e) => !providerSourceUrls || providerSourceUrls.has(canonicalizeSourceUrl(e.url)),
  );
  const cutoff = claim.temporalContext?.cutoffDate;
  const excludedForTime = cutoff
    ? evidence.filter((e) => !e.publishedAt || e.publishedAt > cutoff).length
    : 0;
  if (cutoff) evidence = evidence.filter((e) => e.publishedAt && e.publishedAt <= cutoff);
  const seen = new Set<string>();
  evidence = evidence.filter((e) => {
    const key = canonicalizeSourceUrl(e.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const supportive = evidence.filter((e) => e.stance === 'supports'),
    contradictory = evidence.filter((e) => e.stance === 'contradicts');
  let verdict = result.verdict;
  const reasons = [...result.missingEvidence];
  if (excludedForTime)
    reasons.push('Огнооны хязгаарт нийцсэн, хэвлэгдсэн огноо нь баталгаатай эх сурвалж хэрэгтэй.');
  if (supportive.length && contradictory.length && verdict !== 'INSUFFICIENT_EVIDENCE')
    verdict = 'MIXED_OR_MISLEADING';
  const strong = (items: EvidenceItem[]) =>
    items.some((e) => e.sourceTier === 1) ||
    new Set(items.filter((e) => e.sourceTier <= 2).map((e) => e.domain)).size >= 2;
  if (
    (['SUPPORTED', 'MOSTLY_SUPPORTED'].includes(verdict) && !strong(supportive)) ||
    (verdict === 'CONTRADICTED' && !strong(contradictory)) ||
    excludedForTime > 0 ||
    (!evidence.length && verdict !== 'INSUFFICIENT_EVIDENCE')
  )
    verdict = 'INSUFFICIENT_EVIDENCE';
  const downgraded = verdict === 'INSUFFICIENT_EVIDENCE' && result.verdict !== verdict;
  const reason = downgraded
    ? 'Энэ дүгнэлтийг батлах хангалттай, шалгаж болох эх сурвалж олдсонгүй.'
    : result.conciseReasonMn;
  return FactCheckResultSchema.parse({
    ...result,
    evidence,
    verdict,
    conciseReasonMn: reason,
    fullExplanationMn: downgraded ? reason : result.fullExplanationMn,
    missingEvidence: [...new Set(reasons)],
    confidence: { ...result.confidence, evidenceCoverage: null, verdictStability: null },
  });
}
export function redactPII(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[и-мэйл]')
    .replace(/(?<!\d)(?:\+976[ -]?)?\d{4}[ -]?\d{4}(?!\d)/g, '[утас]');
}
