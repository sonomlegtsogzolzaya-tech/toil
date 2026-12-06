import type { Result } from './types.js';

export function canArchiveResult(result: Result): boolean {
  return (
    result.status !== 'provisional' && !result.grounding && result.modelInfo?.provider !== 'gemini'
  );
}
