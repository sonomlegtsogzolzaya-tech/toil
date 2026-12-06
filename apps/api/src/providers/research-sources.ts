import type { Claim } from '../../../../packages/contracts/src/index.js';

const budget = /төсөв|төсвийн|аудит|шилэн данс|\bbudget\b|\baudit(?:s|ed)?\b/iu;
const trade = /гаал[ьи]|гадаад худалдаа|экспорт|импорт|\bcustoms\b|\b(?:import|export)s?\b/iu;

export function researchSources(claim: Claim) {
  const publishers: string[] = [];
  const guidance: string[] = [];
  if (budget.test(claim.originalText)) {
    publishers.push('audit.mn', 'mof.gov.mn', 'shilendans.gov.mn');
    guidance.push(
      'For Mongolian public finance, distinguish a draft budget, an enacted allocation, reported execution, and audited execution. Cite the specific fiscal year, entity, and table or report. A headline or an agency landing page cannot establish a numerical claim.',
    );
  }
  if (trade.test(claim.originalText)) {
    publishers.push('customs.gov.mn', 'gaali.mn', '1212.mn');
    guidance.push(
      'For Mongolian foreign trade, verify the reporting period, commodity scope, and unit. Distinguish physical quantity from customs value and total trade from exports or imports alone.',
    );
  }
  const defaults =
    claim.claimType === 'legal'
      ? ['legalinfo.mn', 'parliament.mn']
      : claim.claimType === 'scientific'
        ? ['who.int', 'pubmed.ncbi.nlm.nih.gov']
        : claim.claimType === 'numeric'
          ? ['1212.mn', 'nso.mn', 'mongolbank.mn']
          : ['un.org', 'un.int'];
  return {
    publishers: [...new Set([...publishers, ...defaults])].join(', '),
    guidance: guidance.join(' '),
  };
}
