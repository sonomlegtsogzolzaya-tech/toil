import { validSpeakerGroup } from '../../../../packages/design-system/speakers.js';
export type Mode = 'demo' | 'live';
export type SessionStatus =
  'idle' | 'connecting' | 'listening' | 'checking' | 'finishing' | 'stopped' | 'error';
export interface Settings {
  endpoint: string;
  language: 'mn' | 'en';
  mode: Mode;
  cutoffDate?: string;
  font: 'normal' | 'large';
}
export const DEFAULT_SETTINGS: Settings = {
  endpoint: 'http://localhost:8787',
  language: 'mn',
  mode: 'live',
  font: 'normal',
};
export interface SessionState {
  status: SessionStatus;
  mode: Mode;
  tabId?: number;
  documentId?: string;
  startedAt?: number;
  message?: string;
  transcriptionOnly?: boolean;
}
export type PanelEvent =
  | {
      type: 'transcript';
      id: string;
      text: string;
      final: boolean;
      timestampMs: number;
      speakerId?: string;
      speakerLabel?: string;
    }
  | { type: 'claim'; claim: unknown; result: unknown }
  | { type: 'status'; state: SessionStatus; message?: string; transcriptionOnly?: boolean }
  | { type: 'active-speaker'; label?: string; choices?: string[] }
  | { type: 'remove-transcript'; id: string }
  | { type: 'check-retry'; id: string; available: boolean }
  | { type: 'level'; level: number }
  | { type: 'remove-claims'; ids: string[] }
  | { type: 'clear' }
  | { type: 'session-ended'; message: string };

export function normalizeEndpoint(value: string): string {
  const url = new URL(value.trim());
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new Error(
      'Серверийн үндсэн HTTPS хаяг оруулна уу. HTTP зөвхөн localhost дээр зөвшөөрнө.',
    );
  }
  return url.origin;
}
export function websocketURL(endpoint: string): string {
  const url = new URL('/api/audio', normalizeEndpoint(endpoint));
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}
export function permissionOrigin(endpoint: string): string {
  const url = new URL(normalizeEndpoint(endpoint));
  return `${url.protocol}//${url.hostname}/*`;
}
export function validateSettings(input: unknown): Settings {
  const s = typeof input === 'object' && input ? (input as Partial<Settings>) : {};
  return {
    endpoint: normalizeEndpoint(
      typeof s.endpoint === 'string' ? s.endpoint : DEFAULT_SETTINGS.endpoint,
    ),
    language: s.language === 'en' ? 'en' : 'mn',
    mode: s.mode === 'demo' ? 'demo' : 'live',
    cutoffDate:
      typeof s.cutoffDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(s.cutoffDate) &&
      new Date(`${s.cutoffDate}T00:00:00Z`).toISOString().slice(0, 10) === s.cutoffDate
        ? s.cutoffDate
        : undefined,
    font: s.font === 'large' ? 'large' : 'normal',
  };
}
export async function readSettings(): Promise<Settings> {
  const data = await chrome.storage.session.get('settings');
  try {
    return validateSettings(data.settings);
  } catch {
    return DEFAULT_SETTINGS;
  }
}
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
export function isPanelEvent(value: unknown): value is PanelEvent {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  if (e.type === 'transcript')
    return (
      typeof e.id === 'string' &&
      typeof e.text === 'string' &&
      typeof e.final === 'boolean' &&
      typeof e.timestampMs === 'number' &&
      (e.speakerId === undefined || validSpeakerGroup(e.speakerId))
    );
  if (e.type === 'remove-transcript') return typeof e.id === 'string';
  if (e.type === 'claim') return !!e.claim && !!e.result;
  if (e.type === 'status')
    return [
      'idle',
      'connecting',
      'listening',
      'checking',
      'finishing',
      'stopped',
      'error',
    ].includes(String(e.state));
  return e.type === 'level' && typeof e.level === 'number';
}
