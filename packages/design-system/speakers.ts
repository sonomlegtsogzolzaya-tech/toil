export function validSpeakerGroup(value: unknown): value is string {
  return typeof value === 'string' && /^speaker-(?:[1-9]|1[0-2])$/u.test(value);
}

export function validManualSpeaker(value: unknown): value is string {
  return typeof value === 'string' && /^manual-[a-f0-9]{32}$/u.test(value);
}

export function newManualSpeaker(): string {
  return `manual-${crypto.randomUUID().replaceAll('-', '')}`;
}

export function speakerChoices(labels: Iterable<string | undefined>, current?: string): string[] {
  return [...new Set(labels)]
    .filter((label): label is string => !!label && label !== current)
    .slice(-6);
}

export function speakerName(id?: string, label?: string, language = 'mn') {
  if (label) return label;
  const group = id?.split('/').at(-1);
  return validSpeakerGroup(group)
    ? `${language === 'en' ? 'Speaker' : 'Яригч'} ${group.slice(8)}`
    : undefined;
}
