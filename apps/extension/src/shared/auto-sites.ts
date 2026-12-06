export interface AutoActivation {
  enabled: boolean;
  sites: string[];
}
export const AUTO_STORAGE_KEY = 'autoActivation';
export const AUTO_SCRIPT_ID = 'toil-auto-media';
export const SITE_GROUPS = [
  { label: 'YouTube', sites: ['https://*.youtube.com/*', 'https://youtu.be/*'] },
  { label: 'УИХ · parliament.mn', sites: ['https://*.parliament.mn/*'] },
  {
    label: 'Мэдээ · news.mn, ikon.mn, gogo.mn, montsame.mn, mnb.mn',
    sites: [
      'https://*.news.mn/*',
      'https://*.ikon.mn/*',
      'https://*.gogo.mn/*',
      'https://*.montsame.mn/*',
      'https://*.mnb.mn/*',
    ],
  },
];

export function validateSitePattern(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 260) return;
  if (/^http:\/\/(localhost|127\.0\.0\.1)\/\*$/.test(value)) return value;
  const match = value.match(/^https:\/\/(\*\.)?([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\/\*$/);
  if (
    !match ||
    !match[2].includes('.') ||
    match[2].includes('..') ||
    match[2] === 'chromewebstore.google.com'
  )
    return;
  return value;
}
export function validateAutoActivation(value: unknown): AutoActivation {
  const input = value && typeof value === 'object' ? (value as Partial<AutoActivation>) : {};
  const sites = Array.isArray(input.sites)
    ? [
        ...new Set(input.sites.map(validateSitePattern).filter((site): site is string => !!site)),
      ].slice(0, 30)
    : [];
  return { enabled: input.enabled === true && sites.length > 0, sites };
}
export async function readAutoActivation(): Promise<AutoActivation> {
  const stored = await chrome.storage.local.get(AUTO_STORAGE_KEY);
  return validateAutoActivation(stored[AUTO_STORAGE_KEY]);
}
export function siteMatches(value: string, pattern: string): boolean {
  if (!validateSitePattern(pattern)) return false;
  try {
    const url = new URL(value);
    const [scheme, rest] = pattern.split('://');
    const host = rest.slice(0, -2);
    return (
      url.protocol === `${scheme}:` &&
      !url.username &&
      !url.password &&
      (host.startsWith('*.')
        ? url.hostname === host.slice(2) || url.hostname.endsWith(`.${host.slice(2)}`)
        : url.hostname === host)
    );
  } catch {
    return false;
  }
}
export function sitePatternForURL(value: string): string | undefined {
  try {
    const url = new URL(value);
    for (const group of SITE_GROUPS)
      for (const site of group.sites) if (siteMatches(value, site)) return site;
    return validateSitePattern(`${url.protocol}//${url.hostname}/*`);
  } catch {
    return;
  }
}
