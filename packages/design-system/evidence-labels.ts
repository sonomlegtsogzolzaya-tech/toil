import type { Copy } from './i18n.js';
import type { Evidence } from './types.js';

export function evidenceLabels(source: Evidence, words: Copy) {
  const stance =
    source.stance === 'supports'
      ? words.support
      : source.stance === 'contradicts'
        ? words.contradict
        : source.stance === 'context'
          ? words.context
          : words.unclear;
  const kind =
    source.sourceTier === 1
      ? words.officialPublisher
      : source.sourceTier === 2 || source.sourceTier === 3
        ? words.secondary
        : words.unclassifiedPublisher;
  return { kind, stance };
}
