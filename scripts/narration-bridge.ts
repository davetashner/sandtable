#!/usr/bin/env tsx
/**
 * The bridge between an era and Audio Studio (`sand-vys.16`).
 *
 *   npm run narration:export -- --era 1941-pearl-harbor
 *   npm run narration:import -- --era 1941-pearl-harbor \
 *     --from ~/Studio/projects/sandtable-1941-pearl-harbor --wire
 *
 *   npm run narration:timings -- --era 1941-pearl-harbor --chapter ch01
 *
 * Export writes an Audio Studio audiobook project: one chapter per beat, one
 * turn per paragraph. Audio Studio renders it, and somebody listens and asks
 * for retakes there. Import brings the finished masters back as `role:
 * "narration"` cues (ADR 0008) and runs `npm run audio` over them.
 *
 * Timings reads a render and prints when each paragraph and sentence is spoken,
 * for a beat's `mapCues` (sand-4ft.5). It writes nothing.
 *
 * Three things it will not do:
 *
 *   - **Undo work done by ear.** Exporting again rewrites a chapter only if its
 *     beat has changed since, and then keeps every paragraph that has not. The
 *     glossary only gains entries. `--force` starts the scripts and settings
 *     afresh; renders are never touched, and a beat keeps its chapter number.
 *   - **Import a reading that is not the page.** The page is the transcript, so
 *     a render whose spoken words differ from the beat's is refused, and so is
 *     one that left no record of what was spoken.
 *   - **Guess whose voice it is.** The render says who read it, not the current
 *     cast. It is Dave's only if the clips it was cloned from are Dave's own;
 *     anything else needs `--voice-note`.
 *
 * Masters are copied beside their manifests and git ignores them. Nothing here
 * talks to the network: publishing is `npm run audio -- --upload`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { format, resolveConfig } from 'prettier';
import {
  BeatFrontMatter,
  Cue,
  Pack,
  type BeatFrontMatter as FrontMatter,
} from '../src/packs/schema/index.js';
import { BEATS_DIR, CUE_MANIFEST, PACK_FILE } from '../src/packs/schema/files.js';
import { splitFrontMatter } from '../src/packs/validate/frontmatter.js';
import { probe } from './audio-pipeline.js';
import { glossaryFor } from './lib/narration-glossary.js';
import { heardWords, markdownToSpoken, type SpokenParagraph } from './lib/spoken-text.js';

/** A refusal the author can act on. */
export class BridgeError extends Error {}

function fail(message: string): never {
  throw new BridgeError(message);
}

// ------------------------------------------------------------------ the era

export interface Beat {
  meta: FrontMatter;
  file: string;
  body: string;
}

export interface Era {
  /** Directory name under content/eras, which is the era id used in paths. */
  id: string;
  pack: Pack;
  beats: Beat[];
}

/**
 * Reading order: the historical main strip, then each zoom-in as a block, then
 * the counterfactual branches. Each runs by the clock; zoom-ins follow each
 * other by when they open.
 */
export function orderBeats(beats: Beat[], pack: Pack): Beat[] {
  const historical = new Set(pack.branches.filter((b) => b.kind === 'historical').map((b) => b.id));
  const from = (b: Beat) => Date.parse(b.meta.from);
  const isBranch = (b: Beat) => Boolean(b.meta.branch && !historical.has(b.meta.branch));
  const groupOf = (b: Beat) => `${isBranch(b) ? b.meta.branch : ''}|${b.meta.focus ?? ''}`;
  const opens = new Map<string, number>();
  for (const b of beats)
    opens.set(groupOf(b), Math.min(opens.get(groupOf(b)) ?? Infinity, from(b)));
  const tier = (b: Beat) => (isBranch(b) ? 2 : b.meta.focus ? 1 : 0);
  return [...beats].sort(
    (a, b) =>
      tier(a) - tier(b) ||
      opens.get(groupOf(a))! - opens.get(groupOf(b))! ||
      groupOf(a).localeCompare(groupOf(b)) ||
      from(a) - from(b) ||
      a.file.localeCompare(b.file),
  );
}

/** Read an era by its directory name or its `idPrefix`. */
export function readEra(era: string, root = 'content'): Era {
  const eras = join(root, 'eras');
  const dirs = existsSync(eras)
    ? readdirSync(eras).filter((d) => existsSync(join(eras, d, PACK_FILE)))
    : [];
  const packOf = (d: string) =>
    JSON.parse(readFileSync(join(eras, d, PACK_FILE), 'utf8')) as { idPrefix?: string };
  const id = dirs.find((d) => d === era) ?? dirs.find((d) => packOf(d).idPrefix === era);
  if (!id) fail(`no era "${era}" in ${eras}; there is ${dirs.join(', ') || 'none'}`);

  const pack = Pack.parse(packOf(id));
  const beatsDir = join(eras, id, BEATS_DIR);
  const names = existsSync(beatsDir) ? readdirSync(beatsDir).filter((n) => n.endsWith('.md')) : [];
  const beats = names.sort().map((name): Beat => {
    const file = join(beatsDir, name);
    const split = splitFrontMatter(readFileSync(file, 'utf8'));
    if (!split) fail(`${file} has no front matter`);
    return { meta: BeatFrontMatter.parse(split.data), file, body: split.body };
  });
  if (!beats.length) fail(`${id} has no beats to narrate`);
  return { id, pack, beats: orderBeats(beats, pack) };
}

// ------------------------------------------------------- Audio Studio's files

/** The fields of a turn this script reads. Audio Studio adds others, which are kept. */
export interface Turn {
  id: string;
  speaker: string;
  text: string;
  spoken_override?: string | null;
  direction?: string;
  chapter?: string;
  manual_recording?: unknown;
  [extra: string]: unknown;
}

export interface Chapter {
  number: number;
  title: string;
  dateline: string;
  narrator_role: string;
  word_count: number;
  turn_count: number;
  sandtable_beat_id: string;
  /** Digest of the title and prose exported, to tell a new beat from an edited script. */
  sandtable_text_sha256: string;
  turns: Turn[];
  [extra: string]: unknown;
}

interface ProjectMeta {
  sandtable?: { era?: string };
}

interface Cast {
  roles?: Record<string, { custom_voice?: string }>;
}

const OWNER_VOICE = 'dave';
const SHARED_VOICES = '~/Studio/voices';
const DIRECTION = 'measured documentary narration, unhurried and clear';
const VOICE_PROMPT =
  'Warm, grounded adult man in his thirties with natural conversational cadence.';
/** Audio Studio's own limit on one synthesis call; it splits a longer turn. */
const MAX_TURN_CHARS = 900;
const PAUSES = {
  chapter_intro_s: 0.85,
  scene_break_s: 1.35,
  speaker_change_s: 0.35,
  same_speaker_s: 0.52,
  sentence_pause_s: 0.42,
  ellipsis_pause_s: 0.5,
  sentence_pause_add_s: 0,
};

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

function readJson<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (e) {
    fail(`${path} is not valid JSON: ${(e as Error).message}`);
  }
}

/** A quoted `~` reaches us unexpanded. */
export const expandHome = (path: string) => resolve(path.replace(/^~(?=\/|$)/, () => homedir()));

/** The other way, as Audio Studio's own configs are written. */
const tildify = (path: string) =>
  path.startsWith(homedir() + '/') ? `~${path.slice(homedir().length)}` : path;

const chapterId = (n: number) => `ch${String(n).padStart(2, '0')}`;

function readChapters(project: string): Map<string, Chapter> {
  const dir = join(project, 'scripts');
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => /^ch\d{2,3}\.json$/.test(n)) : [];
  return new Map(
    names.sort().map((n) => [basename(n, '.json'), readJson<Chapter>(join(dir, n))!] as const),
  );
}

// ------------------------------------------------------------------- export

const digest = (title: string, paragraphs: SpokenParagraph[]) =>
  createHash('sha256')
    .update(JSON.stringify([title, ...paragraphs.map((p) => p.text)]))
    .digest('hex');

/** One beat as one chapter, keeping whatever `previous` has for the same prose. */
export function buildChapter(
  beat: Beat,
  number: number,
  voice: string,
  previous?: Chapter,
): Chapter {
  const paragraphs = markdownToSpoken(beat.body);
  if (!paragraphs.length) fail(`${beat.file} has no prose to read`);
  const { title, dateLabel, id } = beat.meta;

  const spare = [...(previous?.turns ?? [])];
  const kept = paragraphs.map((p) => {
    const i = spare.findIndex((t) => t.text === p.text);
    return i < 0 ? undefined : spare.splice(i, 1)[0];
  });
  const taken = new Set(kept.map((t) => t?.id));
  let next = 1;
  const freshId = () => {
    let tid: string;
    do tid = `t${String(next++).padStart(3, '0')}`;
    while (taken.has(tid));
    return tid;
  };
  const turns = paragraphs.map((p, i): Turn => {
    const turn: Turn = kept[i] ?? {
      id: freshId(),
      speaker: voice,
      direction: DIRECTION,
      text: p.text,
      ...(p.spoken === p.text ? {} : { spoken_override: p.spoken }),
    };
    // Audio Studio opens a chapter at the turn that names one.
    const { chapter: _chapter, ...rest } = turn;
    const own = { ...rest, id: turn.id, speaker: voice, text: p.text };
    return i === 0 ? { ...own, chapter: title } : own;
  });

  return {
    ...previous,
    number,
    title: `Chapter ${number} — ${title}`,
    dateline: dateLabel,
    narrator_role: voice,
    word_count: paragraphs.reduce((n, p) => n + p.text.split(/\s+/).length, 0),
    turn_count: turns.length,
    sandtable_beat_id: id,
    sandtable_text_sha256: digest(title, paragraphs),
    turns,
  };
}

export interface ExportOptions {
  era: string;
  out?: string;
  voice?: string;
  force?: boolean;
  root?: string;
}

export interface ExportReport {
  out: string;
  chapters: number;
  /** Chapter ids written and left alone, and those whose beat no longer exists. */
  written: string[];
  kept: string[];
  orphaned: string[];
}

export function exportProject(opts: ExportOptions): ExportReport {
  const era = readEra(opts.era, opts.root);
  const voice = opts.voice ?? OWNER_VOICE;
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(voice)) fail(`"${voice}" is not a voice directory name`);
  const out = expandHome(opts.out ?? `~/Studio/projects/sandtable-${era.id}`);

  const occupied = existsSync(out) && readdirSync(out).some((n) => n !== '.DS_Store');
  if (occupied) {
    const owner = readJson<ProjectMeta>(join(out, 'project.json'))?.sandtable?.era;
    if (owner !== era.id)
      fail(
        `${out} is ${owner ? `the project for ${owner}` : 'not a Sandtable project'}; name another --out`,
      );
    const cast = readJson<Cast>(join(out, 'voices/cast.json'));
    if (cast && !opts.force && cast.roles?.[voice]?.custom_voice !== voice)
      fail(
        `${out} is cast in another voice; --force recasts it as "${voice}" and rewrites its scripts`,
      );
  }

  const existing = readChapters(out);
  const numberOf = new Map([...existing.values()].map((c) => [c.sandtable_beat_id, c.number]));
  let last = Math.max(0, ...numberOf.values());
  const report: ExportReport = {
    out,
    chapters: era.beats.length,
    written: [],
    kept: [],
    orphaned: [],
  };

  // Everything is worked out before anything is written.
  const files = new Map<string, string>();
  const prose: string[] = [];
  for (const beat of era.beats) {
    const number = numberOf.get(beat.meta.id) ?? ++last;
    const id = chapterId(number);
    const previous = opts.force ? undefined : existing.get(id);
    const chapter = buildChapter(beat, number, voice, previous);
    prose.push(...chapter.turns.map((t) => t.text));
    if (previous?.sandtable_text_sha256 === chapter.sandtable_text_sha256) report.kept.push(id);
    else {
      report.written.push(id);
      files.set(`scripts/${id}.json`, json(chapter));
    }
  }
  const beatIds = new Set(era.beats.map((b) => b.meta.id));
  for (const [id, c] of existing) if (!beatIds.has(c.sandtable_beat_id)) report.orphaned.push(id);

  const title = era.pack.title;
  const description = `Sandtable's ${title}, beat by beat. ${era.pack.subtitle ?? ''}`.trim();
  const isOwner = voice === OWNER_VOICE;
  const name = isOwner ? 'Dave' : capitalise(voice);
  const settings: Record<string, unknown> = {
    'project.json': {
      kind: 'audiobook',
      title,
      author: 'Sandtable',
      narrator: name,
      description,
      pauses: PAUSES,
      sandtable: { era: era.id },
    },
    'config/book.json': {
      title,
      author: 'Sandtable',
      data_dir: tildify(out),
      shared_voices_dir: SHARED_VOICES,
      media_url: 'http://127.0.0.1:8090',
      speech_engine: 'voxcpm2',
      language: 'English',
      max_turn_chars: MAX_TURN_CHARS,
      pauses: PAUSES,
    },
    'voices/cast.json': {
      title,
      kind: 'audiobook',
      description,
      roles: {
        [voice]: {
          name: `${name} (Narrator)`,
          ...(isOwner ? { gender: 'M' } : {}),
          tier: 'main',
          custom_voice: voice,
          description: `Narrator of ${title}.`,
          voice_prompt: isOwner ? VOICE_PROMPT : 'Clear, natural documentary narrator.',
        },
      },
    },
  };
  for (const [path, value] of Object.entries(settings))
    if (opts.force || !existsSync(join(out, path))) files.set(path, json(value));

  const glossary = opts.force
    ? {}
    : (readJson<Record<string, string>>(join(out, 'glossary.json')) ?? {});
  const merged = { ...glossaryFor(prose.join('\n')), ...glossary };
  if (!existsSync(join(out, 'glossary.json')) || !isDeepStrictEqual(merged, glossary))
    files.set('glossary.json', json(merged));

  for (const [path, text] of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), text);
  }
  return report;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------- import

interface RenderTurn {
  speaker: string;
  /** The turn as scripted, and as sent to the speech model after the glossary. */
  display_text: string;
  spoken_text: string;
  manual?: boolean;
  /** `mode` is "clone", or "design" for a voice made up from a description. */
  qa?: { engine?: string; mode?: string; manual?: boolean };
}

const isManual = (t: RenderTurn) => Boolean(t.manual || t.qa?.manual);

/** What a render says about itself. */
interface RenderMeta {
  audio_file?: string;
  accuracy_qa?: { passed?: boolean };
  sound_design?: unknown;
  /** The glossary the render used, which may have been edited since. */
  pronounce?: Record<string, string>;
  turns?: RenderTurn[];
}

/** Whether a record says, for every turn, who spoke and what was spoken. */
function isComplete(record?: RenderMeta): boolean {
  const turns: unknown = record?.turns;
  return (
    Array.isArray(turns) &&
    turns.length > 0 &&
    turns.every((t: Partial<RenderTurn> | null) =>
      [t?.speaker, t?.display_text, t?.spoken_text].every((v) => typeof v === 'string'),
    )
  );
}

/**
 * The record of a render. Audio Studio writes `transcript.json`; a `meta.json`
 * may stand in for it, but only if it is complete, and never against it.
 * `turns` is absent when neither file is evidence of what was read.
 */
function readRender(dir: string): RenderMeta {
  const transcript = readJson<RenderMeta>(join(dir, 'transcript.json'));
  const meta = readJson<RenderMeta>(join(dir, 'meta.json'));
  const complete = [transcript, meta].filter(isComplete);
  const said = complete.map((r) => r!.turns!.map((t) => [t.speaker, t.spoken_text]));
  if (said.length === 2 && !isDeepStrictEqual(said[0], said[1]))
    fail(`transcript.json and meta.json in ${dir} describe different readings`);
  const { turns: _turns, ...rest } = { ...meta, ...transcript };
  return complete[0] ? { ...rest, ...complete[0] } : rest;
}

interface Reviews {
  chapters?: Record<string, { approved?: boolean; audioMtimeNs?: number }>;
}

/**
 * The file to import: the master somebody listened to. If music was mixed into
 * that, the voice-only WAV instead, because Sandtable plays its own score.
 */
export function chooseMaster(dir: string, meta?: Pick<RenderMeta, 'audio_file' | 'sound_design'>) {
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => /^[^.].*\.(wav|m4a)$/i.test(n))
        .sort()
    : [];
  if (!files.length) return undefined;
  const raw = 'episode_raw.wav';
  if (meta?.sound_design) {
    if (!files.includes(raw)) fail(`${dir} has music mixed in and no ${raw} without it`);
    return join(dir, raw);
  }
  const preferred = [meta?.audio_file, 'episode.m4a', 'episode.wav', raw];
  const found = preferred.find((n) => n && files.includes(n)) ?? (files.length === 1 && files[0]);
  if (!found) fail(`${dir} has several masters and no episode.m4a: ${files.join(', ')}`);
  return join(dir, found);
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/**
 * What a master is, its time and its bytes taken from one open file. Audio
 * Studio may render over it at any moment, and going back to the path for each
 * would let one take be approved and another be named.
 */
function identify(master: string): { sha: string; modified: Date; mtimeNs: number } {
  const fd = openSync(master, 'r');
  try {
    const { mtime, mtimeNs } = fstatSync(fd, { bigint: true });
    return { sha: sha256(readFileSync(fd)), modified: mtime, mtimeNs: Number(mtimeNs) };
  } finally {
    closeSync(fd);
  }
}

/** Copy a master, refusing one that is no longer the take that was checked. */
function copyMaster(copy: { from: string; to: string; sha: string }): void {
  const part = `${copy.to}.part`;
  mkdirSync(dirname(copy.to), { recursive: true });
  try {
    copyFileSync(copy.from, part);
    if (sha256(readFileSync(part)) !== copy.sha)
      fail(
        `${copy.from} was rendered again during the import, so no cue was written. Import again`,
      );
    renameSync(part, copy.to);
  } finally {
    rmSync(part, { force: true });
  }
}

/**
 * Where a reading leaves the page, or undefined when it says the same words.
 * `pronounce` is the glossary the render used: a term on the page may be read
 * as its respelling, at that place and nowhere else.
 */
export function readingDrift(
  page: string,
  reading: string,
  pronounce: Record<string, string> = {},
): string | undefined {
  const a = heardWords(page);
  const b = heardWords(reading);
  const respellings = Object.entries(pronounce)
    .flatMap(([term, said]) => [
      [term, said],
      // Audio Studio spells out an initialism between its full expansions.
      ...(/^[A-Z]{2,12}$/.test(term) ? [[term, [...term].join(' ')]] : []),
    ])
    .map(([term, said]) => ({ from: heardWords(term!), to: heardWords(said!) }))
    .filter(({ from, to }) => from.length && to.length);
  const startsAt = (words: string[], part: string[], at: number) =>
    part.every((w, n) => words[at + n] === w);

  // reached[i] holds every place the reading can be after i words of the page.
  // Usually there is one; a term whose respelling begins alike makes two.
  const reached = Array.from({ length: a.length + 1 }, () => new Set<number>());
  reached[0]!.add(0);
  let at: [number, number] = [0, 0];
  reached.forEach((places, i) => {
    for (const j of places) {
      if (i > at[0] || j > at[1]) at = [i, j];
      if (i < a.length && a[i] === b[j]) reached[i + 1]!.add(j + 1);
      for (const { from, to } of respellings)
        if (startsAt(a, from, i) && startsAt(b, to, j))
          reached[i + from.length]!.add(j + to.length);
    }
  });
  if (reached[a.length]!.has(b.length)) return undefined;
  const near = (words: string[], n: number) =>
    words.slice(Math.max(0, n - 3), n + 4).join(' ') || '(nothing)';
  return `the page has “${near(a, at[0])}”, the reading “${near(b, at[1])}”`;
}

/**
 * `narration-<era>-<slug>`: the directory, and the cue id after `cue:`. The slug
 * is the beat id without its `beat-`. An id that has none, or has characters a
 * directory name should not, also gets a digest of the whole id, so that
 * `beat-example` and `example` stay apart.
 */
export function cueSlug(eraId: string, beatId: string): string {
  const name = beatId.slice(beatId.indexOf(':') + 1);
  const plain = /^beat-([a-z0-9-]+)$/.exec(name)?.[1];
  if (plain) return `narration-${eraId}-${plain}`;
  const id = createHash('sha256').update(beatId).digest('hex').slice(0, 8);
  return `narration-${eraId}-${name.replace(/[^a-z0-9]+/g, '-')}-${id}`;
}

/** Name a recording in a beat's front matter, leaving every other line as it was. */
export function wireNarration(text: string, cueId: string): string {
  const before = splitFrontMatter(text);
  if (!before) fail('the beat has no front matter');
  const line = `narration: ${cueId}`;
  const end = text.indexOf('\n---', 3);
  const head = text.slice(0, end);
  const wired = /^narration:.*$/m.test(head)
    ? head.replace(/^narration:.*$/m, line)
    : head.replace(/^(?=(?:diagram|links|sources):)/m, `${line}\n`);
  const result = wired + text.slice(end);
  const after = splitFrontMatter(result);
  const expected = { ...(before.data as object), narration: cueId };
  if (!after || after.body !== before.body || !isDeepStrictEqual(after.data, expected))
    fail('could not add narration to the front matter; add it by hand');
  return result;
}

interface Voice {
  voice: string;
  credit: string;
  licence: string;
  model?: string;
}

/**
 * Why a render cannot be said to be cloned from the clips in `voiceDir`, or
 * undefined when it can.
 *
 * Audio Studio designs a synthetic voice when it finds no reference clips, and
 * says so nowhere in the transcript. What it does leave is a copy of every clip
 * a render used, in `renders/chNN/voices`: `<role>-<clip>-<digest>.wav` for a
 * recording, `<role>-<digest>.wav` for a designed one, where the digest covers
 * the clip and its text (`ensure_voice_references` in its `podcast_produce.py`).
 * The copies pile up, so one that is not from `voiceDir` leaves it in doubt.
 */
function referenceDoubt(render: string, role: string, voiceDir: string): string | undefined {
  const wavs = (dir: string) =>
    existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.wav')) : [];
  const intended = new Set<string>();
  for (const name of wavs(voiceDir)) {
    const stem = basename(name, '.wav');
    const transcript = join(voiceDir, `${stem}.txt`);
    const text = existsSync(transcript)
      ? readFileSync(transcript, 'utf8').replace(/\r\n?/g, '\n').trim()
      : '';
    if (!text) continue;
    const digest = createHash('sha256')
      .update(readFileSync(join(voiceDir, name)))
      .update(text)
      .digest('hex');
    intended.add(`${role}-${stem}-${digest.slice(0, 12)}.wav`);
  }
  if (!intended.size) return `there are no reference clips in ${voiceDir} to check it against`;
  const kept = join(render, 'voices');
  const used = wavs(kept).filter((n) => n.startsWith(`${role}-`));
  if (!used.length) return `${kept} has no record of the clips it was cloned from`;
  const strange = used.filter((n) => !intended.has(n));
  return strange.length
    ? `${kept} has ${strange.join(', ')}, which is not from ${voiceDir}; if that is left from an earlier render, delete ${kept} and render again`
    : undefined;
}

/**
 * Whose voice is heard. `note` is the author's word for it, and is needed for
 * anything but this: every turn cloned, by a role called `dave` still cast to
 * Dave's shared voice, from Dave's own reference clips. A passage recorded in
 * person needs one too, since Audio Studio records the role and not the reader.
 */
function describeVoice(
  turns: RenderTurn[],
  cast: Cast | undefined,
  render: string,
  voicesDir: string,
  note?: string,
): Voice {
  const cloned = turns.filter((t) => !isManual(t));
  const model = cloned.length ? { model: 'VoxCPM2' } : {};
  const engine = cloned.length ? ' VoxCPM2 is Apache-2.0 software.' : '';
  if (note)
    return {
      voice: note,
      credit: `Narration: ${note}. Produced in Audio Studio for Sandtable.`,
      licence: `Recorded for Sandtable and used with the consent described under voice.${engine}`,
      ...model,
    };
  const doubt = (why: string): never =>
    fail(
      `${why}. Or pass --voice-note saying whose voice it is, read or cloned, and on whose consent`,
    );
  const voices = [...new Set(turns.map((t) => t.speaker))].sort().map((s) => {
    const custom = cast?.roles?.[s]?.custom_voice;
    return custom === s ? s : `${s} (cast to ${custom ?? 'no shared voice'})`;
  });
  if (voices.length !== 1 || voices[0] !== OWNER_VOICE)
    doubt(`it was read by ${voices.join(', ')}, and only ${OWNER_VOICE} is known here`);
  if (cloned.length < turns.length)
    doubt(
      `${turns.length - cloned.length} of ${turns.length} passages were recorded in person, and the render does not say by whom`,
    );
  if (cloned.some((t) => t.qa?.mode !== 'clone'))
    doubt('the render does not say that every passage was cloned from reference clips');
  const unproven = referenceDoubt(render, OWNER_VOICE, join(voicesDir, OWNER_VOICE));
  if (unproven) doubt(`it may not be Dave's voice: ${unproven}`);
  return {
    voice:
      'Dave Tashner, cloned by VoxCPM2 from reference recordings Dave made, with the consent of Dave as owner of the voice',
    credit:
      'Narration: the voice of Dave Tashner, cloned with VoxCPM2 in Audio Studio for Sandtable.',
    licence: `Made by Dave Tashner for Sandtable from Dave's own voice, and used with consent.${engine}`,
    ...model,
  };
}

export interface ImportOptions {
  era: string;
  from: string;
  /** Only these chapters, e.g. ["ch01"]. */
  chapters?: string[];
  /** Whose voice it is, when the render does not prove it is Dave's. */
  voiceNote?: string;
  /** Audio Studio's shared voices, to check Dave's clips against. */
  voicesDir?: string;
  /** Also name each cue in its beat's front matter. */
  wire?: boolean;
  /** Skip `npm run audio`. */
  skipAudio?: boolean;
  root?: string;
}

/** The parts that need ffmpeg, replaceable so a test needs neither it nor TTS. */
export interface ImportTools {
  duration: (file: string) => number;
  encode: () => void;
}

const TOOLS: ImportTools = {
  duration: (file) => probe(file).duration,
  encode: () => void execFileSync('npm', ['run', 'audio'], { stdio: 'inherit' }),
};

export interface ImportReport {
  imported: { chapter: string; beat: string; cue: string }[];
  /** Chapters with no render yet. */
  unrendered: string[];
  warnings: string[];
}

export async function importProject(
  opts: ImportOptions,
  tools: ImportTools = TOOLS,
): Promise<ImportReport> {
  const root = opts.root ?? 'content';
  const era = readEra(opts.era, root);
  const project = expandHome(opts.from);
  const owner = readJson<ProjectMeta>(join(project, 'project.json'))?.sandtable?.era;
  if (owner !== era.id) fail(`${project} is not a project exported from ${era.id}`);

  const all = readChapters(project);
  const unknown = opts.chapters?.filter((c) => !all.has(c)) ?? [];
  if (unknown.length) fail(`${project} has no ${unknown.join(', ')}`);
  const cast = readJson<Cast>(join(project, 'voices/cast.json'));
  const reviews = readJson<Reviews>(join(project, 'reviews.json'));
  const beats = new Map(era.beats.map((b) => [b.meta.id, b]));

  const report: ImportReport = { imported: [], unrendered: [], warnings: [] };
  const copies: { from: string; to: string; sha: string }[] = [];
  const texts = new Map<string, string>();
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const destinations = new Map<string, string>();

  // Everything is checked before anything is written, so a refusal leaves the
  // tree as it was.
  for (const [id, chapter] of all) {
    if (opts.chapters && !opts.chapters.includes(id)) continue;
    try {
      const dir = join(project, 'renders', id);
      const meta = readRender(dir);
      const master = chooseMaster(dir, meta);
      if (!master) {
        report.unrendered.push(id);
        continue;
      }
      const beat = beats.get(chapter.sandtable_beat_id);
      if (!beat) fail(`beat ${chapter.sandtable_beat_id} no longer exists`);
      const twin = seen.get(beat.meta.id);
      if (twin) fail(`${twin} is a reading of the same beat, ${beat.meta.id}`);
      seen.set(beat.meta.id, id);

      const records = meta.turns;
      if (!records)
        fail(
          `no transcript.json saying who read each turn and what was spoken, so there is no telling what ${basename(master)} is. Render it again`,
        );

      // The script and cast are what the next render will be; the record is
      // what this one was. A forced export can change the first two under it.
      const speakers = [...new Set(records.map((t) => t.speaker))].sort();
      const scripted = [...new Set(chapter.turns.map((t) => t.speaker))].sort();
      const uncast = speakers.filter((s) => !cast?.roles?.[s]);
      if (uncast.length || !isDeepStrictEqual(speakers, scripted))
        fail(
          `it was read by ${speakers.join(', ')}, but the project is now cast as ${scripted.join(', ')}. Render it again`,
        );

      const page = markdownToSpoken(beat.body)
        .map((p) => p.text)
        .join('\n');
      for (const field of ['display_text', 'spoken_text'] as const) {
        const drift = readingDrift(page, records.map((t) => t[field]).join('\n'), meta.pronounce);
        if (drift)
          fail(
            `the reading is not the page: ${drift}. Export again and re-render, or put a respelling in the glossary`,
          );
      }

      if (meta.accuracy_qa?.passed === false)
        report.warnings.push(`${id}: Audio Studio's accuracy check did not pass`);
      const review = reviews?.chapters?.[id];
      const take = identify(master);
      // The approval is of the file the review page plays, which may be another.
      const played = join(dir, 'episode.m4a');
      const other =
        played === master ? undefined : statSync(played, { bigint: true, throwIfNoEntry: false });
      const reviewedAt = other ? Number(other.mtimeNs) : take.mtimeNs;
      if (!review?.approved) report.warnings.push(`${id}: not marked approved in Audio Studio`);
      // Nanoseconds do not survive a JSON number, so compare to the millisecond.
      else if (review.audioMtimeNs && Math.abs(review.audioMtimeNs - reviewedAt) > 1e6)
        report.warnings.push(`${id}: rendered again since it was approved`);

      const engines = records
        .filter((t) => !isManual(t))
        .map((t) => t.qa?.engine ?? 'an engine it does not name')
        .filter((e) => e !== 'voxcpm2');
      if (engines.length)
        fail(
          `rendered with ${[...new Set(engines)].join(', ')}; the provenance written here is for VoxCPM2`,
        );
      const { model, voice, credit, licence } = describeVoice(
        records,
        cast,
        dir,
        expandHome(opts.voicesDir ?? SHARED_VOICES),
        opts.voiceNote,
      );

      const slug = cueSlug(era.id, beat.meta.id);
      const cueDir = join(root, 'shared/audio', slug);
      const manifest = join(cueDir, CUE_MANIFEST);
      // The derivatives are served as immutable, so a retake needs a new name.
      const file = `${slug}-${take.sha.slice(0, 8)}${extname(master).toLowerCase()}`;
      const previous = readJson<Partial<Cue>>(manifest);
      const rival = destinations.get(slug);
      if (rival) fail(`${cueDir} is also where ${rival} would go; rename one of the beats`);
      destinations.set(slug, beat.meta.id);
      // Era and beat names can run together: 1941-a + b-c is 1941-a-b + c.
      if (previous && !(previous.role === 'narration' && previous.used_by?.includes(beat.meta.id)))
        fail(
          `${manifest} is not a reading of ${beat.meta.id} but of ${previous.used_by?.join(', ') || 'no beat it names'}; rename the beat, or move that cue`,
        );
      if (beat.meta.mapCues && previous && previous.file !== file)
        report.warnings.push(
          `${id}: a new recording, and ${beat.meta.id} has mapCues timed to the old one; check them with narration:timings`,
        );
      const directions = [...new Set(chapter.turns.map((t) => t.direction).filter(Boolean))];
      const cue = Cue.parse({
        id: `cue:${slug}`,
        title: beat.meta.title,
        file,
        role: 'narration',
        duration: Number(tools.duration(master).toFixed(2)),
        loop: false,
        ...(previous?.mixDb === undefined ? {} : { mixDb: previous.mixDb }),
        provenance: {
          tool: 'Audio Studio',
          ...(model ? { model } : {}),
          prompt: `The prose of ${beat.meta.id}, read as printed.${directions.length ? ` Direction: ${directions.join('; ')}.` : ''}`,
          voice,
          generatedAt: take.modified.toISOString().slice(0, 10),
          licence,
        },
        credit,
        used_by: [beat.meta.id],
        ...(previous?.notes === undefined ? {} : { notes: previous.notes }),
      });

      copies.push({ from: master, to: join(cueDir, file), sha: take.sha });
      const style = await resolveConfig(resolve(CUE_MANIFEST));
      texts.set(manifest, await format(JSON.stringify(cue), { ...style, parser: 'json' }));
      if (opts.wire) texts.set(beat.file, wireNarration(readFileSync(beat.file, 'utf8'), cue.id));
      report.imported.push({ chapter: id, beat: beat.meta.id, cue: cue.id });
    } catch (e) {
      if (!(e instanceof BridgeError)) throw e;
      problems.push(`${id}: ${e.message}`);
    }
  }
  if (problems.length)
    fail(`nothing was imported:\n  ${problems.join('\n  ')}\n--chapter imports the others`);
  if (!report.imported.length) fail(`${project} has no rendered chapters yet`);

  // Every master before any manifest, so a cue never names a file that is not there.
  for (const c of copies) copyMaster(c);
  for (const [path, text] of texts) writeFileSync(path, text);
  if (!opts.skipAudio) tools.encode();
  return report;
}

// ------------------------------------------------------------------ timings

/** One paragraph, in seconds from the start of the recording Sandtable plays. */
export interface TurnTiming {
  id: string;
  start: number;
  end: number;
  text: string;
  /**
   * Its sentences. Audio Studio times whole turns, so where a sentence starts
   * inside one is estimated from its share of the letters.
   */
  sentences: { start: number; text: string }[];
}

interface TimedTurn {
  id?: string;
  display_text?: string;
  spoken_text?: string;
  duration_s: number;
  pause_before_s?: number;
}

interface TimedMeta {
  sound_design?: unknown;
  turns?: (Partial<TimedTurn> & { start_s?: number })[];
}

const hundredths = (s: number) => Math.round(s * 100) / 100;

/** `[pause 0.42s]`, Audio Studio's own mark for a silence. */
const INLINE_PAUSE = /\s*\[pause\s+[\d.]+\s*s?\]\s*/gi;

/**
 * When each turn of a render is spoken: the pauses and durations before it,
 * added up.
 *
 * The render's own `start_s` counts whatever leads in to the master. When music
 * was mixed in, import takes the voice-only WAV, which has no lead-in, so there
 * the count starts at nothing (see `chooseMaster`).
 */
export function turnTimings(meta: TimedMeta): TurnTiming[] {
  const turns = meta.turns ?? [];
  if (!turns.length) fail('the render lists no turns');
  const first = turns[0]!;
  let at =
    meta.sound_design || first.start_s === undefined
      ? 0
      : Math.max(0, first.start_s - (first.pause_before_s ?? 0));
  return turns.map((t, i) => {
    const id = t.id ?? `turn ${i + 1}`;
    const { duration_s: duration, pause_before_s: pause = 0 } = t;
    if (!Number.isFinite(duration) || !Number.isFinite(pause)) fail(`${id} has no duration_s`);
    const start = at + pause;
    at = start + duration!;
    const text = (t.display_text ?? t.spoken_text ?? '').replace(INLINE_PAUSE, ' ').trim();
    const parts = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)];
    return {
      id,
      start: hundredths(start),
      end: hundredths(at),
      text,
      sentences: parts.map((p) => ({
        start: hundredths(start + (duration! * p.index) / text.length),
        text: p.segment.trim(),
      })),
    };
  });
}

export interface ChapterTimings {
  chapter: string;
  beat: string;
  turns: TurnTiming[];
  /** Set when the published recording is not this render. */
  warning?: string;
}

/** Every rendered chapter's timings. Reads only. */
export function projectTimings(opts: {
  era: string;
  from?: string;
  chapters?: string[];
  root?: string;
}): ChapterTimings[] {
  const root = opts.root ?? 'content';
  const era = readEra(opts.era, root);
  const project = expandHome(opts.from ?? `~/Studio/projects/sandtable-${era.id}`);
  const owner = readJson<ProjectMeta>(join(project, 'project.json'))?.sandtable?.era;
  if (owner !== era.id) fail(`${project} is not a project exported from ${era.id}`);
  const all = readChapters(project);
  const unknown = opts.chapters?.filter((c) => !all.has(c)) ?? [];
  if (unknown.length) fail(`${project} has no ${unknown.join(', ')}`);

  const out: ChapterTimings[] = [];
  for (const [chapter, { sandtable_beat_id: beat }] of all) {
    if (opts.chapters && !opts.chapters.includes(chapter)) continue;
    const dir = join(project, 'renders', chapter);
    const meta = ['transcript.json', 'meta.json']
      .map((n) => readJson<TimedMeta>(join(dir, n)))
      .find((m) => m?.turns?.length);
    if (!meta) continue;
    let turns: TurnTiming[];
    try {
      turns = turnTimings(meta);
    } catch (e) {
      if (e instanceof BridgeError) fail(`${chapter}: ${e.message}`);
      throw e;
    }
    const cue = readJson<Partial<Cue>>(
      join(root, 'shared/audio', cueSlug(era.id, beat), CUE_MANIFEST),
    );
    const length = turns.at(-1)!.end;
    const warning =
      cue?.duration === undefined
        ? 'not imported yet'
        : Math.abs(cue.duration - length) > 0.25
          ? `the recording in use runs ${cue.duration} s and this render ${length} s, so these are not its times`
          : undefined;
    out.push({ chapter, beat, turns, ...(warning ? { warning } : {}) });
  }
  if (!out.length) fail(`${project} has no rendered chapters yet`);
  return out;
}

// ---------------------------------------------------------------------- CLI

const USAGE = `usage:
  npm run narration:export -- --era <era> [--voice dave] [--out <dir>] [--force]
      --out defaults to ~/Studio/projects/sandtable-<era>
      --force discards script, glossary and settings edits made in Audio Studio
  npm run narration:import -- --era <era> --from <dir> [--wire] [--chapter ch01 ...]
                              [--voice-note <whose, read or cloned, on whose consent>] [--no-audio]
      --wire names each cue in its beat's front matter
      --no-audio skips the encode; run \`npm run audio\` afterwards
  npm run narration:timings -- --era <era> [--from <dir>] [--chapter ch01 ...]
      when each paragraph is spoken, for a beat's mapCues; ~ marks an estimate`;

function required(value: string | undefined, flag: string): string {
  return value || fail(`${flag} is required\n${USAGE}`);
}

function parse<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    fail(`${(e as Error).message}\n${USAGE}`);
  }
}

export async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  if (command === 'export') {
    const { values: v } = parse(() =>
      parseArgs({
        args,
        options: {
          era: { type: 'string' },
          voice: { type: 'string' },
          out: { type: 'string' },
          force: { type: 'boolean' },
        },
      }),
    );
    const r = exportProject({ ...v, era: required(v.era, '--era') });
    console.log(`${r.out}: ${r.chapters} chapters, ${r.written.length} written`);
    if (r.kept.length) console.log(`  unchanged, left alone: ${r.kept.join(', ')}`);
    if (r.orphaned.length)
      console.log(`  ! no beat any more, not removed: ${r.orphaned.join(', ')}`);
    const voice = v.voice ?? OWNER_VOICE;
    if (!existsSync(expandHome(`${SHARED_VOICES}/${voice}`)))
      console.log(`  ! ${SHARED_VOICES}/${voice} is not on this machine`);
    console.log(`next: render and review at /audiobooks/?project=${basename(r.out)}`);
  } else if (command === 'import') {
    const { values: v } = parse(() =>
      parseArgs({
        args,
        options: {
          era: { type: 'string' },
          from: { type: 'string' },
          chapter: { type: 'string', multiple: true },
          'voice-note': { type: 'string' },
          wire: { type: 'boolean' },
          'no-audio': { type: 'boolean' },
        },
      }),
    );
    const r = await importProject({
      era: required(v.era, '--era'),
      from: required(v.from, '--from'),
      ...(v.chapter ? { chapters: v.chapter } : {}),
      ...(v['voice-note'] ? { voiceNote: v['voice-note'] } : {}),
      wire: v.wire ?? false,
      skipAudio: v['no-audio'] ?? false,
    });
    for (const i of r.imported) console.log(`✓ ${i.chapter} ${i.beat} → ${i.cue}`);
    if (r.unrendered.length) console.log(`  not rendered yet: ${r.unrendered.join(', ')}`);
    for (const w of r.warnings) console.log(`  ! ${w}`);
    console.log('next: npm run audio -- --upload publishes the derivatives');
  } else if (command === 'timings') {
    const { values: v } = parse(() =>
      parseArgs({
        args,
        options: {
          era: { type: 'string' },
          from: { type: 'string' },
          chapter: { type: 'string', multiple: true },
        },
      }),
    );
    const chapters = projectTimings({
      era: required(v.era, '--era'),
      ...(v.from ? { from: v.from } : {}),
      ...(v.chapter ? { chapters: v.chapter } : {}),
    });
    for (const c of chapters) {
      console.log(`${c.chapter} ${c.beat}`);
      if (c.warning) console.log(`  ! ${c.warning}`);
      for (const t of c.turns) {
        console.log(`  ${t.start.toFixed(2)}–${t.end.toFixed(2)} ${t.id}`);
        t.sentences.forEach((s, i) =>
          console.log(`    ${i ? '~' : ' '}${s.start.toFixed(2)}  ${s.text}`),
        );
      }
    }
  } else fail(USAGE);
}

if (process.argv[1] && /narration-bridge\.ts$/.test(process.argv[1])) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof BridgeError ? e.message : e);
    process.exit(1);
  });
}
