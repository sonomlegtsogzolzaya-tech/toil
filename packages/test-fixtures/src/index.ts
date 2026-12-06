import { type Claim, type FactCheckResult, type EvidenceItem } from '../../contracts/src/index.js';
import { enforceEvidencePolicy, insufficientResult } from '../../factcheck-core/src/index.js';
/** Authored examples, backed by the UN's public record. These are demos, not benchmark results. */
export const demoClaims = [
  'Монгол Улс 1961 онд НҮБ-д элссэн.',
  'Монгол Улс 1945 онд НҮБ-д элссэн.',
  'Монгол Улс НҮБ-ын 101 дэх гишүүн болсон.',
  'Монгол Улсын нийт хүн ам 10 сая болсон.',
];
function fixtureKey(text: string) {
  return text.normalize('NFC').toLowerCase().replace(/[.!?]/g, '').replace(/\s+/g, ' ').trim();
}
export function demoResult(claim: Claim): FactCheckResult {
  const index = demoClaims.findIndex((text) => fixtureKey(text) === fixtureKey(claim.originalText));
  if (index < 0 || index === 3)
    return {
      ...insufficientResult(
        claim,
        'Демо сан энэ мэдэгдлийг шалгах эх сурвалжгүй. Шууд горимд бодит хайлт хийнэ.',
        true,
      ),
      modelInfo: { provider: 'demo', model: 'authored-fixtures', promptVersion: 'tol-evidence-v1' },
    };
  const url =
    'https://mongolia.un.org/en/155515-mongolia-celebrates-its-60th-anniversary-its-accession-un';
  const evidence: EvidenceItem = {
    id: 'un-mongolia-1961',
    url,
    canonicalUrl: url,
    domain: 'mongolia.un.org',
    publisher: 'Монгол дахь НҮБ',
    title: 'Монгол Улс НҮБ-д элссэний 60 жилийн ой',
    publishedAt: '2021-10-27',
    accessedAt: '2026-10-23T00:00:00Z',
    sourceTier: 1,
    stance: index === 1 ? 'contradicts' : 'supports',
    excerpt:
      'НҮБ-ын тэмдэглэлд Монгол Улс 1961 оны 10 дугаар сарын 27-нд 101 дэх гишүүнээр элссэн гэж дурдсан.',
    relevance: 1,
    freshnessFit: 1,
    provenanceNotes:
      '2026-10-23-нд НҮБ-ын эх хуудсыг дахин нягталсан жишээ. Монгол тайлбар нь хураангуй, шууд эшлэл биш.',
  };
  const reason =
    index === 1
      ? 'НҮБ-ын тэмдэглэлд элссэн оныг 1961 гэж заасан.'
      : 'НҮБ-ын албан тэмдэглэл энэ мэдэгдлийг дэмжиж байна.';
  return enforceEvidencePolicy(
    {
      ...insufficientResult(claim, reason, true),
      verdict: index === 1 ? 'CONTRADICTED' : 'SUPPORTED',
      evidence: [evidence],
      missingEvidence: [],
      fullExplanationMn:
        'Монгол Улс 1961 оны 10 дугаар сарын 27-нд НҮБ-ын 101 дэх гишүүн болсон. Энэ бол урьдчилан нягталсан демо жишээ; шууд хайлтын үр дүн биш.',
      modelInfo: { provider: 'demo', model: 'authored-fixtures', promptVersion: 'tol-evidence-v1' },
    },
    claim,
  );
}
