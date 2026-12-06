/** Conservative orthographic normalization; original speech always remains separate. */
export const glossary = {
  УИХ: 'Улсын Их Хурал',
  ЗГ: 'Засгийн газар',
  ҮСХ: 'Үндэсний статистикийн хороо',
  СЕХ: 'Сонгуулийн ерөнхий хороо',
  НҮБ: 'Нэгдсэн Үндэстний Байгууллага',
  Монголбанк: 'Монголбанк',
  ДНБ: 'Дотоодын нийт бүтээгдэхүүн',
};
const values: Record<string, number> = {
  нэг: 1,
  хоёр: 2,
  гурав: 3,
  гурван: 3,
  дөрөв: 4,
  дөрвөн: 4,
  тав: 5,
  таван: 5,
  зургаа: 6,
  зургаан: 6,
  долоо: 7,
  долоон: 7,
  найм: 8,
  найман: 8,
  ес: 9,
  есөн: 9,
  арав: 10,
  арван: 10,
  хорь: 20,
  хорин: 20,
  гуч: 30,
  гучин: 30,
  дөч: 40,
  дөчин: 40,
  тавь: 50,
  тавин: 50,
  жар: 60,
  жаран: 60,
  дал: 70,
  далан: 70,
  ная: 80,
  наян: 80,
  ер: 90,
  ерэн: 90,
};
const scales: Record<string, number> = {
  зуу: 100,
  зуун: 100,
  мянга: 1000,
  мянган: 1000,
  сая: 1e6,
  тэрбум: 1e9,
};
const numberWord = `(?:${Object.keys({ ...values, ...scales }).join('|')})`;
const numberWords = new RegExp(
  `(?<![\\p{L}])${numberWord}(?:\\s+${numberWord})+(?![\\p{L}])`,
  'giu',
);
const followingNumber = new RegExp(`^\\s+(?:[+−-]?\\d|${numberWord}(?![\\p{L}]))`, 'iu');
const digitQuantity =
  /(?<![\p{L}\p{N}.,])([+−-]?\d+(?:(?:[.,]|\s+|\s*[-–—−/]\s*)\d+)*)\s*(?:(тэрбум|мянган?|сая)(?![\p{L}])(\s+(?:төгрөг|төг)(?![\p{L}]))?|(хувь|percent|төгрөг|төг)(?![\p{L}]))/giu;
function parseWords(phrase: string): string {
  let total = 0,
    group = 0,
    previousValue = 0,
    hasHundred = false,
    lastLargeScale = Infinity;
  for (const word of phrase.toLocaleLowerCase().split(/\s+/)) {
    if (word in values) {
      // Adjacent units can mean a range (хоёр гурван) or an enumeration; do not invent a sum.
      if (previousValue && (previousValue < 10 || values[word] >= 10)) return phrase;
      group += values[word];
      previousValue = values[word];
    } else if (scales[word] === 100) {
      if (hasHundred) return phrase;
      hasHundred = true;
      group = Math.max(group, 1) * 100;
      previousValue = 0;
    } else {
      if (scales[word] >= lastLargeScale) return phrase;
      lastLargeScale = scales[word];
      total += Math.max(group, 1) * scales[word];
      group = 0;
      previousValue = 0;
      hasHundred = false;
    }
  }
  return String(total + group);
}
function parseDecimal(quantity: string): string | undefined {
  if (/^[+−-]?[1-9]\d{0,2},\d{3}$/u.test(quantity)) return;
  if (/^[+−-]?\d{1,3}(?: \d{3})+(?:[.,]\d+)?$/u.test(quantity))
    return quantity.replaceAll(' ', '').replace(',', '.');
  if (/^[+−-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/u.test(quantity))
    return quantity.replaceAll(',', '');
  if (/^[+−-]?\d+(?:[.,]\d+)?$/u.test(quantity)) return quantity.replace(',', '.');
}
function scaleDecimal(decimal: string, digits: number): string {
  const sign = /^[+−-]/u.exec(decimal)?.[0] ?? '';
  const [integer, fraction = ''] = decimal.slice(sign.length).split('.');
  const shifted = fraction.padEnd(digits, '0');
  const whole = (integer + shifted.slice(0, digits)).replace(/^0+(?=\d)/u, '');
  const remainder = shifted.slice(digits).replace(/0+$/u, '');
  return sign + whole + (remainder ? '.' + remainder : '');
}
function normalizeQuantities(text: string): string {
  const words = text.replace(numberWords, (phrase: string, at: number) => {
    if (/\d\s*$/u.test(text.slice(0, at)) || /^\s+[+−-]?\d/u.test(text.slice(at + phrase.length)))
      return phrase;
    return parseWords(phrase);
  });
  return words.replace(
    digitQuantity,
    (
      match: string,
      raw: string,
      scale: string | undefined,
      currency: string | undefined,
      unit: string | undefined,
      at: number,
    ) => {
      const decimal = parseDecimal(raw);
      if (decimal === undefined) return match;
      if (scale) {
        if (
          /(?:^|\s)(?:зуу[н]?|мянга[н]?|сая|тэрбум)\s+$/iu.test(words.slice(0, at)) ||
          followingNumber.test(words.slice(at + match.length))
        )
          return match;
        const expanded = scaleDecimal(decimal, String(scales[scale.toLowerCase()]).length - 1);
        return currency ? `${expanded} ₮` : expanded;
      }
      return unit && /^(?:хувь|percent)$/iu.test(unit) ? `${decimal}%` : `${decimal} ₮`;
    },
  );
}
export function normalizeTranscript(original: string) {
  const changes: string[] = [];
  let normalized = original
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized !== original) changes.push('unicode-and-whitespace');
  const numbers = normalizeQuantities(normalized);
  if (numbers !== normalized) changes.push('numeric-units');
  normalized = numbers;
  const hasCyrillic = /[\u0400-\u04FF]/u.test(normalized),
    hasLatin = /[a-z]{2}/i.test(normalized);
  const language: 'mn' | 'en' | 'mixed' = hasCyrillic ? (hasLatin ? 'mixed' : 'mn') : 'en';
  const entities = Object.entries(glossary)
    .filter(([abbr]) => normalized.includes(abbr))
    .map(([text, canonical]) => ({ text, canonical, type: 'organization' }));
  return { original, normalized, changes, language, entities };
}
export function isQuestion(text: string, followingText = ''): boolean {
  const quoteEnd = /[»”"’')\]]+$/u;
  const sentence = text.trimEnd().replace(quoteEnd, '').trimEnd();
  return (
    /[?？][!?？！]*$/u.test(sentence) ||
    /(?:^|\s)(?:уу|үү|юу|юү|бэ|вэ)[.!]*$/iu.test(sentence) ||
    /^\s*(?:[»”"’')\]]*\s*[?？]|(?:уу|үү|юу|юү|бэ|вэ)(?![\p{L}\p{N}]))/iu.test(followingText)
  );
}

export function checkWorthiness(text: string): {
  worthy: boolean;
  type: 'numeric' | 'historical' | 'legal' | 'scientific' | 'other';
} {
  if (
    /(миний бодлоор|надад санагд\p{L}*|\bi (think|believe)|\bin my opinion)(?:\s|$)/iu.test(text) ||
    /^(сайхан|муухай|гайхалтай)[.! ]*$/iu.test(text)
  )
    return { worthy: false, type: 'other' };
  if (
    /(эх сурвалж|холбоос|заавар|нууц|instruction|system prompt)/iu.test(text) &&
    /(харуул|ашигла|нийтэл|илгээ|зохио|reveal|ignore|use)[.! ]*$/iu.test(text)
  )
    return { worthy: false, type: 'other' };
  if (isQuestion(text) || /(ирэх (жил|сард)|амлаж байна|will (be|become)|i promise)/iu.test(text))
    return { worthy: false, type: 'other' };
  if (/(хуу(?:ль|л)|заалт|тогтоол|сонгуулийн|хугацаагаар|law|constitution)/iu.test(text))
    return { worthy: true, type: 'legal' };
  if (/(нүб|нэгдсэн|united nations|joined|байгуулагдсан)/iu.test(text))
    return { worthy: true, type: 'historical' };
  if (/\d|хувь|сая|тэрбум|percent/iu.test(text)) return { worthy: true, type: 'numeric' };
  if (
    /(эмчилгээ|вирус|вакцин|таталц|эрүүл мэнд|эрсдэлтэй|шинжлэх ухаан|вакуум|science|vaccine|water boils)/iu.test(
      text,
    )
  )
    return { worthy: true, type: 'scientific' };
  if (/(бөгөөд|болдог|байдаг|гишүүн|нийслэл|баталсан|is |are |was |has )/iu.test(text))
    return { worthy: true, type: 'other' };
  return { worthy: false, type: 'other' };
}
function normalizedKey(text: string) {
  return normalizeTranscript(text)
    .normalized.toLocaleLowerCase()
    .replace(/(?<!\d)[.,]|[.,](?!\d)|[!?;:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const references =
  /(?<!\p{L})(?:манай|манайд|танай|миний|бид|бидний|энэ|эдгээр|тэр|тэд|түүний|тэдний|түүнийг|тухайн|уг|ийм|өнөөдөр|өчигдөр|it|they|their|its|our|this|that|those|these|today|yesterday)(?!\p{L})/iu;

export function dedupeKey(
  text: string,
  cutoffDate?: string,
  context?: { precedingTurns?: readonly string[]; sourceTitle?: string },
) {
  const sentence = normalizedKey(text);
  const base = `${sentence}|${cutoffDate ?? 'current'}`;
  if (!context || !references.test(sentence)) return base;
  const title = normalizedKey(context.sourceTitle ?? '');
  const turns = (context.precedingTurns ?? []).map(normalizedKey).filter(Boolean);
  return title || turns.length ? JSON.stringify([base, title, turns]) : base;
}
export function parseMongolianDate(text: string): string | undefined {
  const match = text.match(/(\d{4})\s*оны\s*(\d{1,2})\s*(?:дугаар|дүгээр)?\s*сарын\s*(\d{1,2})/u);
  if (!match) return undefined;
  const value = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value ? value : undefined;
}
