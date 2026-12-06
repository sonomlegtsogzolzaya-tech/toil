export interface PageContext {
  title: string;
  hostname: string;
  supported: boolean;
  kind: 'youtube' | 'parliament' | 'news' | 'media' | 'page' | 'unsupported';
  hasMedia: boolean;
  mediaCount: number;
  playing: boolean;
}

/** Self-contained: Chrome serializes this function into the selected page. */
export function inspectCurrentPage(): PageContext {
  const hostname = location.hostname.toLowerCase();
  const family = (base: string) => hostname === base || hostname.endsWith(`.${base}`);
  const supported =
    /^https?:$/.test(location.protocol) &&
    hostname !== 'chromewebstore.google.com' &&
    !(hostname === 'chrome.google.com' && location.pathname.startsWith('/webstore'));
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.width >= 120 && rect.height >= 60;
  };
  const media = [...document.querySelectorAll<HTMLMediaElement>('video,audio')].filter(
    (element) => element instanceof HTMLAudioElement || visible(element),
  );
  const embeds = [...document.querySelectorAll<HTMLIFrameElement>('iframe')].filter((frame) => {
    if (!visible(frame)) return false;
    try {
      const url = new URL(frame.src, location.href);
      const host = url.hostname.toLowerCase();
      return (
        /(^|\.)(youtube\.com|youtube-nocookie\.com|player\.vimeo\.com)$/.test(host) ||
        (/video|live|stream|шууд/i.test(frame.title) &&
          (frame.hasAttribute('allowfullscreen') || frame.allow.includes('autoplay')))
      );
    } catch {
      return false;
    }
  });
  const hasMedia = media.length + embeds.length > 0;
  const kind = !supported
    ? 'unsupported'
    : family('youtube.com') || family('youtu.be')
      ? 'youtube'
      : family('parliament.mn')
        ? 'parliament'
        : ['news.mn', 'ikon.mn', 'gogo.mn', 'montsame.mn', 'mnb.mn'].some(family)
          ? 'news'
          : hasMedia
            ? 'media'
            : 'page';
  return {
    title: document.title.trim().slice(0, 180),
    hostname,
    supported,
    kind,
    hasMedia,
    mediaCount: media.length + embeds.length,
    playing: media.some((element) => !element.paused && !element.ended),
  };
}

export function pageIsSupported(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      url.hostname !== 'chromewebstore.google.com' &&
      !(url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))
    );
  } catch {
    return false;
  }
}

/** Compare the media page without treating timestamp or in-page anchors as navigation. */
export function mediaPageKey(value: string): string | undefined {
  if (!pageIsSupported(value)) return;
  const url = new URL(value);
  const { hostname, pathname } = url;
  if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) {
    const video = url.searchParams.get('v');
    if (pathname === '/watch' && video) return `${url.origin}/watch?v=${encodeURIComponent(video)}`;
    if (/^\/(?:shorts|live|embed)\/[^/]+\/?$/u.test(pathname)) return url.origin + pathname;
  }
  if (hostname === 'youtu.be' && /^\/[^/]+\/?$/u.test(pathname)) return url.origin + pathname;
  const route = /^#!?\//u.test(url.hash) ? url.hash : '';
  return url.origin + pathname + url.search + route;
}
