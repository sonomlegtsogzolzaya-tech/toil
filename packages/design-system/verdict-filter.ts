import type { Result } from './types.js';

export const verdictFilters = ['all', 'flagged', 'accurate'] as const;
export type VerdictFilter = (typeof verdictFilters)[number];

export function matchesVerdictFilter(result: Result, filter: VerdictFilter): boolean {
  if (filter === 'all') return true;
  if (result.status === 'provisional') return false;
  if (filter === 'flagged')
    return result.verdict === 'CONTRADICTED' || result.verdict === 'MIXED_OR_MISLEADING';
  return result.verdict === 'SUPPORTED' || result.verdict === 'MOSTLY_SUPPORTED';
}
