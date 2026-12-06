import {
  DateOnlySchema,
  type Claim,
  type FactCheckResult,
} from '../../../../packages/contracts/src/index.js';
import { ApiError } from '../security/guards.js';

// Only fetch known article paths from identified publishers. Search redirects and
// URL query parameters are never sent by the date check.
const articlePaths = new Map<string, RegExp>([
  ['mongolia.un.org', /^\/(?:en|mn)\/\d+-[\p{L}\d%_.-]+\/?$/u],
  ['news.un.org', /^\/[a-z]{2}\/story\/\d{4}\/\d{2}\/\d+\/?$/u],
  ['www.who.int', /^\/news\/(?:item|room\/fact-sheets\/detail)\/[\w%.()-]+\/?$/u],
  ['parliament.mn', /^\/(?:nn\/\d+|news\/[\w%-]+)\/?$/u],
  ['www.parliament.mn', /^\/nn\/\d+\/?$/u],
]);

function articleUrl(value: string): string | undefined {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    !articlePaths.get(url.hostname)?.test(url.pathname)
  )
    return undefined;
  url.hash = '';
  return url.href;
}

function dateValue(text: string | undefined): string | undefined {
  const match = text
    ?.trim()
    .match(
      /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u,
    );
  return DateOnlySchema.safeParse(match?.[1]).data;
}

function attributes(tag: string) {
  return new Map(
    [...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu)].map(
      ([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare],
    ),
  );
}

function isArticleOf(record: Record<string, unknown>, url: string) {
  const type: unknown = record['@type'];
  if (
    typeof type !== 'string' ||
    !['Article', 'NewsArticle', 'Report', 'ScholarlyArticle'].includes(type)
  )
    return false;
  const page = record.mainEntityOfPage;
  const address =
    page && typeof page === 'object'
      ? (page as Record<string, unknown>)['@id']
      : (page ?? record.url);
  return typeof address === 'string' && address.replace(/\/$/u, '') === url.replace(/\/$/u, '');
}

export function publisherDate(html: string, cutoff: string, url?: string): string | undefined {
  const uncommented = html.replace(/<!--[\s\S]*?-->/gu, '');
  const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/iu.exec(uncommented)?.[1];
  if (head === undefined) return;
  const metadata = head.replace(
    /<(script|style|template|noscript|title)\b[^>]*>[\s\S]*?<\/\1\s*>/giu,
    '',
  );
  const publication: (string | undefined)[] = [];
  const modification: (string | undefined)[] = [];
  for (const [tag] of metadata.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu)) {
    const fields = attributes(tag);
    const field = (
      fields.get('property') ??
      fields.get('itemprop') ??
      fields.get('name')
    )?.toLowerCase();
    if (field === 'article:published_time' || field === 'datepublished')
      publication.push(dateValue(fields.get('content')));
    if (
      field === 'article:modified_time' ||
      field === 'datemodified' ||
      field === 'og:updated_time'
    )
      modification.push(dateValue(fields.get('content')));
  }
  if (url) {
    const markup = uncommented.replace(/<(template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '');
    const scripts = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/giu;
    for (const [, attrs, value] of markup.matchAll(scripts)) {
      if (attributes(attrs).get('type')?.toLowerCase() !== 'application/ld+json') continue;
      let parsed: unknown;
      try {
        // Some publishers append a semicolon to an otherwise valid JSON-LD object.
        parsed = JSON.parse(value.trim().replace(/;$/u, ''));
      } catch {
        continue;
      }
      for (const article of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!article || typeof article !== 'object' || !isArticleOf(article, url)) continue;
        if ('datePublished' in article)
          publication.push(
            dateValue(
              typeof article.datePublished === 'string' ? article.datePublished : undefined,
            ),
          );
        if ('dateModified' in article)
          modification.push(
            dateValue(typeof article.dateModified === 'string' ? article.dateModified : undefined),
          );
      }
    }
  }
  if ([...publication, ...modification].some((date) => !date || date > cutoff)) return;
  const published = new Set(publication);
  if (published.size === 1) return published.values().next().value;
}

async function readPublisherDate(
  fetcher: typeof fetch,
  url: string,
  cutoff: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const deadline = AbortSignal.timeout(3500);
  try {
    const response = await fetcher(url, {
      headers: { Accept: 'text/html' },
      redirect: 'error',
      credentials: 'omit',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!response.ok || !/^text\/html\b/iu.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel();
      return;
    }
    const reader = response.body?.getReader();
    if (!reader) return;
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (total <= 256000) {
        const { done, value } = await reader.read();
        if (done) return publisherDate(Buffer.concat(chunks).toString('utf8'), cutoff, url);
        total += value.length;
        if (total > 256000) return;
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch {
    if (signal?.aborted) throw new ApiError(499, 'CANCELLED', 'Хүсэлтийг цуцаллаа.');
    return undefined;
  }
}

export async function attestPublicationDates(
  result: FactCheckResult,
  claim: Claim,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<FactCheckResult> {
  const cutoff = claim.temporalContext?.cutoffDate;
  if (!cutoff || !result.evidence.length) return result;
  const urls = [
    ...new Set(
      result.evidence.map(({ url }) => articleUrl(url)).filter((url): url is string => !!url),
    ),
  ].slice(0, 4);
  const dates = new Map(
    await Promise.all(
      urls.map(
        async (url) => [url, await readPublisherDate(fetcher, url, cutoff, signal)] as const,
      ),
    ),
  );
  return {
    ...result,
    evidence: result.evidence.map((item) => {
      const url = articleUrl(item.url);
      const publishedAt = url ? dates.get(url) : undefined;
      return publishedAt
        ? {
            ...item,
            publishedAt,
            provenanceNotes: [
              item.provenanceNotes,
              'Хэвлэгдсэн огноог нийтлэгчийн хуудасны мета мэдээллээс авсан.',
            ]
              .filter(Boolean)
              .join(' '),
          }
        : item;
    }),
  };
}
