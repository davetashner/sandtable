/**
 * Beat Markdown → what a narrator reads (`sand-vys.16`).
 *
 * Two forms of each paragraph, because the page is the transcript (ADR 0008):
 *
 *   `text`    the prose as the page prints it, with the Markdown taken off;
 *   `spoken`  the same words written so a speech model says them properly —
 *             "XVII Corps" as "Seventeenth Corps", "42°" as "42 degrees".
 *
 * Nothing is added or reworded in either. Names are not respelled here: that is
 * the pronunciation glossary's job, and Audio Studio lets a listener edit it.
 *
 * `speakable` is idempotent, which the import relies on: it puts a render's
 * transcript and the beat through it and compares the words that come out.
 */

export interface SpokenParagraph {
  text: string;
  spoken: string;
}

/** Inline Markdown off, footnotes out, whitespace collapsed. */
function stripInline(markdown: string): string {
  return (
    markdown
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\s*\[\^[^\]\s]+\]/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/(?<!\\)\*{1,3}/g, '')
      // Underscores are emphasis only at a word's edge; `a_b` is a name.
      .replace(/(?<![\p{L}\p{N}\\])_{1,3}(?=\S)|(?<=[^\s\\])_{1,3}(?![\p{L}\p{N}])/gu, '')
      .replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * HTML comments out. Taking one out can close up the text around it into
 * another, so this repeats until there is none, or an author's note is read out.
 */
function stripComments(markdown: string): string {
  let text = markdown;
  let before: string;
  do {
    before = text;
    text = text.replace(/<!--[\s\S]*?-->/g, '');
  } while (text !== before);
  return text;
}

/** The paragraphs of a beat body, in order, as the page prints them. */
export function printedParagraphs(markdown: string): string[] {
  const blocks: string[] = [];
  const source = stripComments(markdown.replace(/\r\n?/g, '\n'));
  for (const block of source.split(/\n[ \t]*\n/)) {
    // A footnote definition is apparatus, not prose.
    if (/^\s*\[\^[^\]\s]+\]:/.test(block)) continue;
    let current: string[] = [];
    const flush = () => {
      if (current.length) blocks.push(current.join(' '));
      current = [];
    };
    for (const raw of block.split('\n')) {
      const line = raw.replace(/^\s*(?:>\s?)+/, '');
      if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
        flush();
        continue;
      }
      const heading = /^\s*#{1,6}\s+(.*?)\s*#*$/.exec(line);
      if (heading) {
        flush();
        blocks.push(heading[1]!);
        continue;
      }
      const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
      // "1914. The war" wrapped to a new line is not a list, so a number only
      // opens an item at the start of a block or after another item.
      if (item && (current.length === 0 || /^\s*[-*+]\s/.test(line))) {
        flush();
        current.push(item[1]!);
        continue;
      }
      current.push(line);
    }
    flush();
  }
  return blocks.map(stripInline).filter((t) => /[\p{L}\p{N}]/u.test(t));
}

// ----------------------------------------------------------------- numbers

const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const ORDINAL_ENDINGS: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};

/** 0–99 in words. */
function cardinal(n: number): string {
  if (n < 20) return ONES[n]!;
  const tens = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${tens}-${ONES[n % 10]}` : tens;
}

function ordinal(n: number): string {
  const words = cardinal(n);
  const last = words.slice(words.lastIndexOf('-') + 1);
  const ending =
    ORDINAL_ENDINGS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return words.slice(0, words.length - last.length) + ending;
}

const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A well-formed Roman numeral below 90, or undefined ("IIII", "VX"). */
function roman(numeral: string): number | undefined {
  const m = /^(L?X{0,3}|XL)(IX|IV|V?I{0,3})$/.exec(numeral);
  if (!m || !numeral) return undefined;
  const value: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
  const digits = [...numeral].map((c) => value[c]!);
  return digits.reduce((sum, d, i) => sum + (d < (digits[i + 1] ?? 0) ? -d : d), 0);
}

const numerals = (text: string, say: (n: number) => string) =>
  text.replace(/\b[IVXL]+\b/g, (r) => {
    const n = roman(r);
    return n ? capitalised(say(n)) : r;
  });

// ------------------------------------------------------------ abbreviations

const MONTHS =
  'January|February|March|April|May|June|July|August|September|October|November|December';
const MONARCHS =
  'Nicholas|Wilhelm|William|Alexander|Frederick|Franz Joseph|George|Edward|Louis|Napoleon|Leopold';
const TITLES: Record<string, string> = {
  Mr: 'Mister',
  Mrs: 'Missus',
  Dr: 'Doctor',
  Prof: 'Professor',
  Gen: 'General',
  Col: 'Colonel',
  Maj: 'Major',
  Capt: 'Captain',
  Lt: 'Lieutenant',
  Sgt: 'Sergeant',
  Adm: 'Admiral',
  St: 'Saint',
};
const UNITS: Record<string, string> = {
  km: 'kilometre',
  cm: 'centimetre',
  mm: 'millimetre',
  kg: 'kilogram',
};
const COMPASS: Record<string, string> = { N: 'north', S: 'south', E: 'east', W: 'west' };

const PER_UNITS = new Set(
  'hr hrs hour hours min mins minute minutes sec secs second seconds day week month year yr gal gallon lb lbs mile miles mi ft'.split(
    ' ',
  ),
);
const AND_PAIRS = new Set([
  'country/western',
  'fall/winter',
  'spring/summer',
  'secretary/treasurer',
  'christmas/new',
  'belt/shoulder',
  'leader/music',
  'bar/night',
  'us/soviet',
]);

/**
 * A slash between words, said as Audio Studio says it (`normalize_spoken_slashes`
 * in its `text_pronunciation.py`). It rewrites whatever slash reaches it, so the
 * page has to be read by the same rule or a faithful render looks altered. URLs,
 * fractions, dates and single letters keep theirs, there and here.
 */
function saySlashes(text: string): string {
  const inUrl = (whole: string, at: number) =>
    /:\/\/|\.com|\.org/i.test(whole.slice(Math.max(0, at - 16), at));
  const model = '[A-Za-z][A-Za-z0-9-]*\\d[A-Za-z0-9-]*';
  const pair = (word: string) =>
    new RegExp(`(?<![/\\p{L}\\p{N}_])(${word})\\s*/\\s*(${word})(?![/\\p{L}\\p{N}_])`, 'gu');
  return text
    .replace(/\band\s*\/\s*or\b/gi, 'and or')
    .replace(pair('\\p{L}{2,}'), (m, a: string, b: string, at: number, whole: string) => {
      if (inUrl(whole, at)) return m;
      const right = b.toLowerCase();
      if (PER_UNITS.has(right)) return `${a} per ${b}`;
      return AND_PAIRS.has(`${a.toLowerCase()}/${right}`) ? `${a} and ${b}` : `${a} or ${b}`;
    })
    .replace(pair(model), (m, a: string, b: string, at: number, whole: string) =>
      inUrl(whole, at) ? m : `${a} or ${b}`,
    );
}

/** Write out what a speech model would misread. Safe to apply twice. */
export function speakable(text: string): string {
  let out = text
    // Editorial brackets are silent, and Audio Studio reads [pause 1s] as an order.
    .replace(/\[(?:\.{3}|…)\]/g, '…')
    .replace(/\[([^\]]*)\]/g, '$1');

  // XVII Corps, III and IX Reserve Corps → ordinals.
  out = out.replace(
    /\b[IVXL]+\b(?:(?:, and |, | and | or )[IVXL]+\b)*(?= (?:Reserve|(?:(?:Cavalry|Colonial|Bavarian|Army) )*Corps)\b)/g,
    (list) => numerals(list, ordinal),
  );
  // A lone "I" after a name is more likely the pronoun than a first of the line.
  out = out.replace(
    new RegExp(`\\b(${MONARCHS}) (?!I\\b)([IVXL]+)\\b`, 'g'),
    (_m, name: string, r: string) => `${name} the ${numerals(r, ordinal)}`,
  );
  out = out.replace(
    /\b(Plan|Part|Article|Chapter|Volume|Book) ([IVXL]+)\b/g,
    (_m, noun: string, r: string) => `${noun} ${numerals(r, cardinal)}`,
  );

  out = out
    // 1892–94 is said in full; 25–26 August is not a subtraction.
    .replace(/\b(\d{2})(\d{2})[–-](\d{2})\b(?![–-])/g, '$1$2 to $1$3')
    .replace(/(\d)–(?=\d)/g, '$1 to ')
    .replace(new RegExp(`\\b(\\d{1,2})/(\\d{1,2})(?= (?:${MONTHS})\\b)`, 'g'), '$1 to $2')
    // Naval time: 0755, 0600. Without the zero it could be a year or a count.
    .replace(/(?<![\d.,])0([1-9])([0-5]\d)(?![\d]|[.,]\d)/g, (_m, h: string, mm: string) => {
      const minutes = Number(mm);
      const said =
        minutes === 0 ? 'hundred' : minutes < 10 ? `oh ${cardinal(minutes)}` : cardinal(minutes);
      return `oh ${cardinal(Number(h))} ${said}`;
    })
    .replace(/(\d)\s?°(?:\s?([NSEW])\b)?/g, (_m, d: string, c?: string) =>
      c ? `${d} degrees ${COMPASS[c]}` : `${d} degrees`,
    )
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(
      /(\d)\s?(km|cm|mm|kg)\b(?!\/)(?=(\s+(?:howitzer|mortar|gun|shell|cannon|piece)s?\b)?)/g,
      (_m, d: string, unit: string, weapon?: string) => `${d} ${UNITS[unit]}${weapon ? '' : 's'}`,
    )
    .replace(/\s&\s/g, ' and ')
    .replace(/\bNos?\.\s?(?=\d)/g, (m) => (m.startsWith('Nos') ? 'Numbers ' : 'Number '))
    .replace(/\bc\.\s?(?=\d)/g, 'circa ')
    .replace(/\be\.g\./g, 'for example')
    .replace(/\bi\.e\./g, 'that is')
    .replace(/\bvs?\.(?=\s)/g, 'versus')
    .replace(/\betc\.(?=\s+\p{Lu}|$)/gu, 'et cetera.')
    .replace(/\betc\./g, 'et cetera')
    .replace(
      new RegExp(`\\b(${Object.keys(TITLES).join('|')})\\b\\.?(?=[ -]\\p{Lu})`, 'gu'),
      (_m, t: string) => TITLES[t]!,
    );
  return saySlashes(out).replace(/\s+/g, ' ').trim();
}

/** A beat body as the paragraphs a narrator reads, one Audio Studio turn each. */
export function markdownToSpoken(markdown: string): SpokenParagraph[] {
  return printedParagraphs(markdown).map((text) => ({ text, spoken: speakable(text) }));
}

/**
 * The words a listener would hear, for comparing a render with the page.
 * Punctuation is dropped: moving a comma to fix a pause does not change what
 * was read. Audio Studio's own [pause 1.0s] tags are silence.
 */
export function heardWords(text: string): string[] {
  const said = speakable(text.replace(/\[pause\s+[\d.]+\s*s?\]/gi, ' '));
  return (
    said
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}
