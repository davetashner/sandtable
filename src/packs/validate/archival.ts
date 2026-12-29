/**
 * What clears a historical recording for use (`sand-4ft.9`, ADR 0008).
 *
 * The schema says the fields are there; these are the rules about what is in
 * them. The validator, the audio pipeline and the Audio Studio bridge all ask
 * here, so a recording cannot be cleared by one and refused by another.
 */
import type { ArchivalClip, Cue } from '../schema/index.js';

// Not `\b`, which takes the underscore of "TBD_speaker" for a letter.
const PLACEHOLDER = /(?<![\p{L}\p{N}])(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TBD|TODO)(?![\p{L}\p{N}])/iu;

/**
 * The same flags in text that may use those words in earnest: "The Unknown
 * Warrior" is a title, and "we hold these truths" is a transcript. There a flag
 * is one in capitals, "tbd", which is no word, or one that is all the text says
 * of itself, as in "Transcript unverified".
 */
const FLAG =
  /(?<![\p{L}\p{N}])(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|[Tt][Bb][Dd]|TODO)(?![\p{L}\p{N}])/u;
const ONLY_A_FLAG =
  /^[^\p{L}\p{N}]*((title|date|transcript|translation|language|credit)[^\p{L}\p{N}]+(is[^\p{L}\p{N}]+)?)?(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TBD|TODO)[^\p{L}\p{N}]*$/iu;
const isFlagged = (text: string) => FLAG.test(text) || ONLY_A_FLAG.test(text);

/** Fields that name somebody or something, where a flag in any case is one. */
const NAMES = ['speaker', 'source'] as const;
const PROSE = ['title', 'date', 'archiveUrl', 'transcript', 'language', 'translation'] as const;

/**
 * The statements that clear a recording, each matched whole. Only the public
 * domain does: an open licence such as CC BY still has an owner. A list of
 * whole statements, not of words to look for, because "public domain status
 * disputed" has the right words in it. "Public domain" alone gives no basis,
 * and is refused too.
 */
const PUBLIC_DOMAIN = [
  /^(Creative Commons )?CC0( 1\.0)?( Universal)?$/i,
  /^(Creative Commons )?Public Domain Mark( 1\.0)?$/i,
  // Wikimedia Commons' tags for works of the US government.
  /^PD-USGov(-POTUS|-Military(-Army|-Navy)?)?$/i,
  /^Public domain: (a )?work of the (US|U\.S\.|United States) (federal )?government( \(17 U\.S\.C\. § ?105\))?$/i,
  /^Public domain: copyright (has )?expired$/i,
  /^Public domain: dedicated to the public domain by the (rights ?holder|copyright holder)$/i,
  // US law protects a recording for a century or more after it is published.
  /^Public domain: published before (18\d\d|19[01]\d|192[0-6])$/i,
];

const PUBLISHED_BEFORE = /published before (\d{4})$/i;
const EXPIRED = /copyright (has )?expired$/i;
/** The first year whose recordings are all still protected in the US, where this site is served from. */
const STILL_PROTECTED = '1926';

/**
 * Why a licence does not clear recordings made on `dates`, or undefined when it
 * does. Nothing is published before it is made, so a recording of 1941 cannot
 * have been "published before 1923", nor one of 1923. Nor has the copyright of
 * a recording of 1941 expired: it is cleared, if at all, on another basis.
 */
export function licenceProblem(licence: string, dates: string[]): string | undefined {
  if (PLACEHOLDER.test(licence)) return 'is flagged BLOCKED/UNVERIFIED/UNKNOWN/HOLD/TBD/TODO';
  if (PUBLIC_DOMAIN.some((statement) => statement.test(licence))) {
    const before =
      PUBLISHED_BEFORE.exec(licence)?.[1] ?? (EXPIRED.test(licence) ? STILL_PROTECTED : undefined);
    // Every form of `When` starts with a four-digit year.
    const late = before && dates.find((date) => date.slice(0, 4) >= before);
    return late ? `"${licence}" cannot be true of a recording made ${late}` : undefined;
  }
  return `"${licence}" is not a public-domain statement with its basis, such as "CC0 1.0", "Public Domain Mark 1.0" or "Public domain: a work of the US government"`;
}

type Provenance = Omit<ArchivalClip, 'startSec' | 'endSec'>;

export function provenanceProblems(p: Provenance): string[] {
  const licence = licenceProblem(p.licence, [p.date]);
  const placeholders = [
    ...NAMES.filter((field) => PLACEHOLDER.test(p[field])),
    ...PROSE.filter((field) => isFlagged(p[field] ?? '')),
  ];
  return [
    ...(licence ? [`archival clip ${p.id}: licence ${licence}`] : []),
    ...placeholders.map((field) => `archival clip ${p.id}: ${field} is a placeholder`),
  ];
}

/** Everything wrong with the clips of one cue, which lasts `duration` seconds. */
export function clipProblems(clips: ArchivalClip[], duration: number): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  let last = 0;
  for (const c of clips) {
    problems.push(...provenanceProblems(c));
    if (seen.has(c.id)) problems.push(`archival clip ${c.id} is listed twice`);
    seen.add(c.id);
    if (!(c.startSec >= 0 && c.startSec < c.endSec && c.endSec <= duration))
      problems.push(
        `archival clip ${c.id}: ${c.startSec}-${c.endSec} s is not a stretch of a ${duration} s cue`,
      );
    else if (c.startSec < last)
      problems.push(`archival clip ${c.id} starts before the one listed above it ends`);
    last = Math.max(last, c.endSec);
  }
  return problems;
}

/**
 * Everything that stops a cue from being used on account of the historical
 * recordings in it, or of being one. `duration` is the measured length where
 * there is one, and the manifest's otherwise.
 */
export function cueProblems(
  cue: Pick<
    Cue,
    'role' | 'loop' | 'duration' | 'archivalClips' | 'provenance' | 'title' | 'credit'
  >,
  duration = cue.duration,
): string[] {
  const problems = clipProblems(cue.archivalClips ?? [], duration);
  // The score's player has no attribution strip, so nobody would be told what they hear.
  if (cue.archivalClips && cue.role !== 'narration' && cue.role !== 'archival')
    problems.push(`a ${cue.role} cannot have archivalClips; only narration or archival can`);
  if (cue.archivalClips || cue.role === 'archival') {
    // What the player prints over the recording, and what the cue says it came from.
    const said = {
      title: cue.title,
      credit: cue.credit,
      'provenance.tool': cue.provenance.tool,
      // An archival cue's own licence has a stricter rule, below.
      ...(cue.role === 'archival' ? {} : { 'provenance.licence': cue.provenance.licence }),
    };
    for (const [field, text] of Object.entries(said))
      if (!/\S/.test(text) || isFlagged(text)) problems.push(`${field} is blank or a placeholder`);
  }
  if (cue.role !== 'archival') return problems;
  if (cue.loop) problems.push('an archival recording must not loop');
  if (!cue.archivalClips?.length)
    problems.push('an archival cue needs archivalClips saying what is heard in it');
  const licence = licenceProblem(
    cue.provenance.licence,
    (cue.archivalClips ?? []).map((c) => c.date),
  );
  if (licence) problems.push(`provenance.licence ${licence}`);
  return problems;
}
