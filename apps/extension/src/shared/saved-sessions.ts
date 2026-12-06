import { z } from 'zod';
import { CheckRecordSchema } from '../../../../packages/contracts/src/index.js';
import { canArchiveResult } from '../../../../packages/design-system/archive-results.js';
import type { Mode, PanelEvent } from './protocol.js';

const key = 'savedSessions';
const maxSessions = 10;
const maxSessionBytes = 600000;
const transcriptSchema = z.object({
  id: z.string().max(200),
  text: z.string().min(1).max(4000),
  timestampMs: z.number().min(0).max(1e10),
  speakerId: z.string().max(40).optional(),
  speakerLabel: z.string().max(80).optional(),
});
const sessionSchema = z.object({
  id: z.string().uuid(),
  savedAt: z.number().nonnegative(),
  title: z.string().max(120),
  mode: z.enum(['demo', 'live']),
  transcript: z.array(transcriptSchema).max(120),
  verdicts: z.array(CheckRecordSchema).max(120),
  omitted: z.number().int().min(0).max(120),
});
export type SavedSession = z.infer<typeof sessionSchema>;

export function sessionSnapshot(
  id: string,
  mode: Mode,
  events: readonly PanelEvent[],
): SavedSession | undefined {
  const transcript: SavedSession['transcript'] = [];
  const verdicts: SavedSession['verdicts'] = [];
  let omitted = 0;
  for (const event of events) {
    if (event.type === 'transcript' && event.final) {
      const parsed = transcriptSchema.safeParse(event);
      if (parsed.success) transcript.push(parsed.data);
    }
    if (event.type === 'claim') {
      const state = CheckRecordSchema.safeParse({ claim: event.claim, result: event.result });
      if (!state.success || state.data.result.status === 'provisional') continue;
      if (canArchiveResult(state.data.result)) verdicts.push(state.data);
      else omitted++;
    }
  }
  if (!transcript.length && !verdicts.length) return;
  return {
    id,
    mode,
    savedAt: Date.now(),
    title: (transcript[0]?.text || verdicts[0].claim.originalText).slice(0, 120),
    transcript,
    verdicts,
    omitted,
  };
}

async function readSessions(): Promise<SavedSession[]> {
  const { [key]: value } = await chrome.storage.local.get(key);
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxSessions).flatMap((item) => {
    const parsed = sessionSchema.safeParse(item);
    if (!parsed.success) return [];
    return [
      {
        ...parsed.data,
        verdicts: parsed.data.verdicts.filter(({ result }) => canArchiveResult(result)),
      },
    ];
  });
}

// Serialize changes so that saving twice, removing a session, and erasing data
// cannot restore an older copy of the library.
let mutation = Promise.resolve();
function update(action: () => Promise<void>): Promise<void> {
  const next = mutation.then(action);
  mutation = next.catch(() => undefined);
  return next;
}
export function storeSession(session: SavedSession): Promise<void> {
  if (new TextEncoder().encode(JSON.stringify(session)).byteLength > maxSessionBytes)
    throw new Error('Сонсголын хадгалах хэмжээ хэтэрлээ.');
  return update(async () => {
    const sessions = await readSessions();
    await chrome.storage.local.set({
      [key]: [session, ...sessions.filter(({ id }) => id !== session.id)].slice(0, maxSessions),
    });
  });
}
export async function listSavedSessions() {
  await mutation;
  return (await readSessions()).map(({ id, title, savedAt, mode }) => ({
    id,
    title,
    savedAt,
    mode,
  }));
}
export async function openSavedSession(id: unknown) {
  await mutation;
  return (await readSessions()).find((session) => session.id === id);
}
export function deleteSavedSession(id: unknown) {
  return update(async () => {
    const sessions = (await readSessions()).filter((session) => session.id !== id);
    await chrome.storage.local.set({ [key]: sessions });
  });
}
