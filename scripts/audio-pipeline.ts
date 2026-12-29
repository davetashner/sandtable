#!/usr/bin/env tsx
/**
 * Audio pipeline (sand-1l0.34.1) — the score's counterpart to the media
 * pipeline, and it works the same way for the same reasons (ADR 0004, 0008).
 *
 * For every content/shared/audio/** /cue.json whose master sits beside it (a
 * git-ignored local staging copy), this script:
 *   1. validates the manifest against the Cue schema,
 *   2. reads the master's real duration and channels with ffprobe, and warns
 *      when the manifest disagrees,
 *   3. normalises loudness to its role's target (-20 LUFS for the score, -16
 *      for narration and archival speech) with two-pass EBU R128
 *      loudnorm and `linear=true`, so cues are matched by *gain* and keep
 *      their dynamics — background music that has been compressed to hit a
 *      number is worse than background music that is slightly quiet,
 *   4. encodes Opus (small, and what everything but older Safari wants) and
 *      AAC (the fallback that plays everywhere), into a git-ignored
 *      `.derived/` beside the master,
 *   5. writes content/shared/audio/index.json — per cue the sources, the
 *      duration, the credit and licence, the measured loudness before and
 *      after, and whether it loops (tracked in git),
 *   6. with --upload, syncs the derivatives of the cues it checked to the
 *      assets bucket under audio/, so the app can fetch /assets/audio/<path>,
 *      and refuses if there are any that no manifest accounts for.
 *
 *   npm run audio                 # transcode + index.json
 *   npm run audio -- --upload     # …and push to the assets bucket
 *   npm run audio -- --check      # index.json answers for every manifest
 *
 * The masters are never uploaded: they are large, and nothing in the browser
 * wants a WAV.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Cue, type Cue as CueT } from '../src/packs/schema/audio.js';
import { CUE_MANIFEST } from '../src/packs/schema/files.js';
import { cueProblems } from '../src/packs/validate/archival.js';

export const AUDIO_ROOT = 'content/shared/audio';
export const INDEX_FILE = join(AUDIO_ROOT, 'index.json');
export const DERIVED_DIR = '.derived';

/**
 * Integrated loudness the score is normalised to. Well below streaming's
 * -14 LUFS: this is music to read over, not music to listen to.
 */
export const TARGET_LUFS = -20;
/** A voice is the thing being listened to, so it sits 4 dB above the score. */
export const NARRATION_LUFS = -16;

/** The loudness a cue is normalised to, before its own `mixDb` trim. */
export function targetLufsFor(role: CueT['role']): number {
  return role === 'narration' || role === 'archival' ? NARRATION_LUFS : TARGET_LUFS;
}

/** How far from its loudness an encoded cue may land. */
export const LOUDNESS_TOLERANCE_LU = 1.5;
/** How far a manifest's `duration` may be from the master's, which is the one indexed, without a word. */
export const DURATION_TOLERANCE_S = 0.5;

/**
 * What is wrong with the loudness an encode landed at. The score is held to its
 * target with its `mixDb` trim, which is how a bed sits under a cue. A voice is
 * held to -16 LUFS whatever its trim, or `mixDb` would be a way round the limit.
 */
export function loudnessProblem(
  role: CueT['role'],
  mixDb: number,
  outputLufs: number,
): string | undefined {
  const target = targetLufsFor(role);
  const wanted = target === NARRATION_LUFS ? target : target + mixDb;
  const drift = Number(Math.abs(outputLufs - wanted).toFixed(2));
  if (drift <= LOUDNESS_TOLERANCE_LU) return undefined;
  return `landed at ${outputLufs} LUFS, more than ${LOUDNESS_TOLERANCE_LU} LU from ${wanted}${mixDb ? `, with mixDb ${mixDb}` : ''}`;
}

/** True-peak ceiling, leaving room for the encoder. */
export const TARGET_TP = -1.5;
/** Loudness range passed to loudnorm; generous, so it stays a gain change. */
export const TARGET_LRA = 14;

const BUCKET = process.env['ASSETS_BUCKET'] ?? 'sandtable-assets-205074708100';
const STACK_NAME = process.env['STACK_NAME'] ?? 'SandtableHosting';
export function selectAwsProfile(
  envProfile: string | undefined,
  configuredProfiles: Iterable<string>,
): string | undefined {
  const explicit = envProfile?.trim();
  if (explicit) return explicit;
  const profiles = new Set(configuredProfiles);
  if (profiles.has('sandtable-deployer')) return 'sandtable-deployer';
  if (profiles.has('default')) return 'default';
  return undefined;
}

function resolveAwsProfile(): string | undefined {
  const explicit = process.env['AWS_PROFILE']?.trim();
  if (explicit) return explicit;
  const res = spawnSync('aws', ['configure', 'list-profiles'], { encoding: 'utf8' });
  const configured =
    res.status === 0 && res.stdout
      ? res.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  return selectAwsProfile(undefined, configured);
}

function resolveDistributionId(env: NodeJS.ProcessEnv): string | undefined {
  const fromEnv = (env['CLOUDFRONT_DISTRIBUTION_ID'] ?? '').trim();
  if (fromEnv) return fromEnv;
  const region = (env['AWS_REGION'] ?? 'us-east-1').trim();
  const r = spawnSync(
    'aws',
    [
      'cloudformation',
      'describe-stacks',
      '--region',
      region,
      '--stack-name',
      STACK_NAME,
      '--query',
      "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue",
      '--output',
      'text',
    ],
    { encoding: 'utf8', env },
  );
  const out = (r.stdout ?? '').trim();
  return r.status === 0 && out && out !== 'None' ? out : undefined;
}

export interface AudioSource {
  /** Path under /assets/audio/, e.g. forty-days/.derived/forty-days.opus */
  src: string;
  type: 'audio/ogg; codecs=opus' | 'audio/mp4; codecs=mp4a.40.2';
  bitrateKbps: number;
  bytes: number;
}

export interface Loudness {
  /** Integrated loudness of the master, before normalisation. */
  inputLufs: number;
  /** Integrated loudness measured on the encoded result. */
  outputLufs: number;
  targetLufs: number;
}

export interface AudioIndexEntry {
  id: string;
  /** Directory under content/shared/audio, e.g. forty-days */
  dir: string;
  title: string;
  letter?: string;
  role: CueT['role'];
  /** Seconds. */
  duration: number;
  loop: boolean;
  /** Gain trim relative to the role's target, in dB. */
  mixDb: number;
  sources: AudioSource[];
  credit: string;
  licence: string;
  archivalClips?: CueT['archivalClips'];
  key?: string;
  bpm?: number;
  loudness?: Loudness;
  /** True when the master was on the machine that made these sources. */
  present: boolean;
}

export interface AudioIndex {
  generatedAt: string;
  base: string;
  entries: AudioIndexEntry[];
}

function walkManifests(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== DERIVED_DIR) walkManifests(p, out);
    } else if (name === CUE_MANIFEST) out.push(p);
  }
  return out;
}

function run(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/**
 * ffmpeg writes its progress and its filter reports to stderr, not stdout, so
 * this needs spawnSync — execFileSync returns stdout alone.
 */
function runCapturingStderr(args: string[]): string {
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  const stderr = r.stderr ?? '';
  if (r.status !== 0) throw new Error(`ffmpeg failed (${r.status}):\n${stderr.slice(-4000)}`);
  return stderr;
}

export interface Probe {
  duration: number;
  channels: number;
  sampleRate: number;
}

export function probe(file: string): Probe {
  const out = run('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    'format=duration:stream=channels,sample_rate',
    '-of',
    'json',
    file,
  ]);
  const j = JSON.parse(out) as {
    format?: { duration?: string };
    streams?: { channels?: number; sample_rate?: string }[];
  };
  const st = j.streams?.[0];
  return {
    duration: Number(j.format?.duration ?? 0),
    channels: st?.channels ?? 0,
    sampleRate: Number(st?.sample_rate ?? 0),
  };
}

export interface LoudnormMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/** Pass one: measure. loudnorm prints its JSON report at the end of stderr. */
export function measureLoudness(file: string, targetLufs: number): LoudnormMeasurement {
  const stderr = runCapturingStderr([
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-af',
    `loudnorm=I=${targetLufs}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:print_format=json`,
    '-f',
    'null',
    '-',
  ]);
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(`could not read loudnorm report for ${file}`);
  return JSON.parse(stderr.slice(start, end + 1)) as LoudnormMeasurement;
}

/** Integrated loudness of a finished file, to confirm the second pass landed; NaN if ffmpeg gives none. */
export function integratedLoudness(file: string): number {
  const stderr = runCapturingStderr([
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-af',
    'ebur128=peak=true',
    '-f',
    'null',
    '-',
  ]);
  // Only the closing summary: the progress lines before it give a running value
  // in the same form, which is not the loudness of the whole.
  const summary = stderr
    .split(/\bSummary:/)
    .slice(1)
    .at(-1);
  const value = summary && /\bI:\s*(\S+)\s+LUFS/.exec(summary)?.[1];
  return value ? Number(value) : NaN;
}

/**
 * The second-pass filter chain: measured values fed back in, `linear=true` so
 * loudnorm applies one gain rather than riding the level, and the per-cue trim
 * after it so a bed can sit under a cue.
 */
export function loudnormFilter(m: LoudnormMeasurement, mixDb: number, targetLufs: number): string {
  const base =
    `loudnorm=I=${targetLufs}:TP=${TARGET_TP}:LRA=${TARGET_LRA}` +
    `:measured_I=${m.input_i}:measured_TP=${m.input_tp}` +
    `:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}` +
    `:offset=${m.target_offset}:linear=true:print_format=summary`;
  return mixDb === 0 ? base : `${base},volume=${mixDb}dB`;
}

export const OPUS_KBPS = 96;
export const AAC_KBPS = 128;

export function sourcesFor(
  dir: string,
  stem: string,
): { src: string; type: AudioSource['type']; bitrateKbps: number }[] {
  return [
    {
      src: `${dir}/${DERIVED_DIR}/${stem}.opus`,
      type: 'audio/ogg; codecs=opus',
      bitrateKbps: OPUS_KBPS,
    },
    {
      src: `${dir}/${DERIVED_DIR}/${stem}.m4a`,
      type: 'audio/mp4; codecs=mp4a.40.2',
      bitrateKbps: AAC_KBPS,
    },
  ];
}

/** The derivatives of a cue as they are on disk. */
const encodedSources = (dir: string, stem: string): AudioSource[] =>
  sourcesFor(dir, stem).map((s) => ({ ...s, bytes: statSync(join(AUDIO_ROOT, s.src)).size }));

/**
 * What to index for a cue whose master is not on this machine. Its derivatives
 * are already in the bucket, so the encode another checkout recorded still
 * stands; without this, adding one cue here would silence all the others.
 */
export function carryEncode(
  entry: AudioIndexEntry,
  stem: string,
  previous?: AudioIndexEntry,
): AudioIndexEntry {
  // A renamed master is a different recording, and nothing is known about it.
  const src = sourcesFor(entry.dir, stem)[0]!.src;
  if (!previous?.sources.some((s) => s.src === src)) return entry;
  return {
    ...entry,
    duration: previous.duration,
    sources: previous.sources,
    ...(previous.loudness ? { loudness: previous.loudness } : {}),
    present: previous.present,
  };
}

/** Every encoded file on this machine, as a path under `root`; an encode in progress is not one. */
export function derivativesIn(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((p) => p.split('\\').join('/'))
    .filter((p) => new RegExp(`(^|/)\\${DERIVED_DIR}/[^/.][^/]*\\.(opus|m4a)$`).test(p))
    .sort();
}

/**
 * Which of the encoded files may be published: those of the take a manifest
 * names, since the manifest is what was checked. An earlier take of a reading,
 * `<cue>-<digest>`, stays behind when it is imported again and is passed over.
 * Any other file is a recording nothing here answers for, such as one whose
 * manifest was deleted, and stops the upload.
 */
export function uploadPlan(
  onDisk: string[],
  cues: { dir: string; file: string }[],
): { upload: string[]; superseded: string[] } {
  const current = new Set(
    cues.flatMap((c) => sourcesFor(c.dir, basename(c.file, extname(c.file))).map((s) => s.src)),
  );
  const dirs = new Set(cues.map((c) => c.dir));
  const isEarlierTake = (path: string) => {
    const dir = dirname(dirname(path));
    const stem = basename(path, extname(path));
    const slug = `${basename(dir)}-`;
    return dirs.has(dir) && stem.startsWith(slug) && /^[0-9a-f]{8}$/.test(stem.slice(slug.length));
  };
  const others = onDisk.filter((p) => !current.has(p));
  const strange = others.filter((p) => !isEarlierTake(p));
  if (strange.length)
    throw new Error(
      `nothing was uploaded, because no ${CUE_MANIFEST} accounts for ${strange.join(', ')}. Restore the manifest, or delete the file from ${AUDIO_ROOT}`,
    );
  return { upload: onDisk.filter((p) => current.has(p)), superseded: others };
}

/** `aws s3 sync` filters for exactly these files. A name is not a pattern, so `*`, `?` and `[` are quoted. */
export function uploadFilters(files: string[]): string[] {
  return [
    '--exclude',
    '*',
    ...files.flatMap((f) => ['--include', f.replace(/[*?[]/g, (c) => `[${c}]`)]),
  ];
}

/**
 * Refuse a cue whose archival recordings are not cleared, not described, or
 * not inside it: the validator's own rules, since this can run without it.
 */
export function assertArchival(cue: CueT, duration?: number): void {
  const problems = cueProblems(cue, duration);
  if (problems.length) throw new Error(`${cue.id}: ${problems.join('; ')}`);
}

/** The part of an index entry that is copied from the manifest. */
function manifestFields(c: CueT, dir: string) {
  return {
    id: c.id,
    dir,
    title: c.title,
    ...(c.letter ? { letter: c.letter } : {}),
    role: c.role,
    loop: c.loop,
    mixDb: c.mixDb ?? 0,
    credit: c.credit,
    licence: c.provenance.licence,
    ...(c.archivalClips ? { archivalClips: c.archivalClips } : {}),
    ...(c.musical?.key ? { key: c.musical.key } : {}),
    ...(c.musical?.bpm ? { bpm: c.musical.bpm } : {}),
  };
}

/** A manifest, and its directory under content/shared/audio. */
export interface PlacedCue {
  cue: CueT;
  dir: string;
}

/**
 * Everything the index says that its manifests do not. The app reads the index
 * and the validator reads the manifests, so a difference is a recording played
 * on terms nobody checked. An entry with no sources is a cue not encoded yet.
 */
export function indexProblems(cues: PlacedCue[], index?: AudioIndex): string[] {
  const entries = new Map(index?.entries.map((e) => [e.id, e]));
  const problems = cues.flatMap(({ cue, dir }) => {
    const entry = entries.get(cue.id);
    if (!entry) return [`${cue.id} is not in it`];
    return entryProblems(cue, dir, entry).map((p) => `${cue.id}: ${p}`);
  });
  const known = new Set(cues.map(({ cue }) => cue.id));
  const strays = [...entries.keys()].filter((id) => !known.has(id));
  return [...problems, ...strays.map((id) => `${id} has no ${CUE_MANIFEST}`)];
}

function entryProblems(cue: CueT, dir: string, entry: AudioIndexEntry): string[] {
  const { duration, sources, loudness, present: _, ...copied } = entry;
  const wanted: Record<string, unknown> = manifestFields(cue, dir);
  const found: Record<string, unknown> = copied;
  const problems = [...new Set([...Object.keys(wanted), ...Object.keys(found)])]
    .filter((key) => !isDeepStrictEqual(found[key], wanted[key]))
    .map((key) => `its ${key} is not the manifest's`);

  if (!(Math.abs(duration - cue.duration) <= DURATION_TOLERANCE_S))
    problems.push(
      `it lasts ${duration} s and the manifest says ${cue.duration} s; correct whichever is wrong`,
    );
  problems.push(...cueProblems(cue, duration));
  if (!sources.length) return problems;

  const named = sources.map(({ src, type, bitrateKbps }) => ({ src, type, bitrateKbps }));
  if (!isDeepStrictEqual(named, sourcesFor(dir, basename(cue.file, extname(cue.file)))))
    problems.push(`its sources were not encoded from ${cue.file}`);
  if (!sources.every((s) => s.bytes > 0)) problems.push('one of its encodes is empty');
  const mixDb = cue.mixDb ?? 0;
  if (!loudness) problems.push('its loudness was not measured');
  else {
    if (loudness.targetLufs !== targetLufsFor(cue.role) + mixDb)
      problems.push(`it was encoded for ${loudness.targetLufs} LUFS`);
    const problem = loudnessProblem(cue.role, mixDb, loudness.outputLufs);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Files about to be uploaded that are not the encodes the index measured. */
export function unindexedFiles(
  files: { src: string; bytes: number }[],
  index?: AudioIndex,
): string[] {
  const measured = new Map(
    index?.entries.flatMap((e) => e.sources.map((s) => [s.src, s.bytes] as const)),
  );
  return files.filter((f) => measured.get(f.src) !== f.bytes).map((f) => f.src);
}

async function buildOne(
  manifestPath: string,
  indexed: Map<string, AudioIndexEntry>,
  force = false,
): Promise<{ entry: AudioIndexEntry; warnings: string[]; cached?: boolean }> {
  const c: CueT = Cue.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const dir = dirname(manifestPath);
  const rel = relative(AUDIO_ROOT, dir).split('\\').join('/');
  const master = join(dir, c.file);
  const present = existsSync(master);
  const stem = basename(c.file, extname(c.file));
  const mixDb = c.mixDb ?? 0;
  const warnings: string[] = [];

  const entry: AudioIndexEntry = {
    ...manifestFields(c, rel),
    duration: c.duration,
    sources: [],
    present,
  };

  if (!present) {
    const carried = carryEncode(entry, stem, indexed.get(c.id));
    assertArchival(c, carried.duration);
    return { entry: carried, warnings };
  }

  const outDir = join(dir, DERIVED_DIR);
  const opusPath = join(outDir, `${stem}.opus`);
  const m4aPath = join(outDir, `${stem}.m4a`);
  const prev = indexed.get(c.id);
  const target = targetLufsFor(c.role);
  const seconds = Number(probe(master).duration.toFixed(2));
  // The master says how long it is. Even within the tolerance, a clip can lie
  // between its end and the end the manifest gives.
  assertArchival(c, seconds);
  if (
    !force &&
    prev &&
    prev.present &&
    prev.role === c.role &&
    prev.mixDb === mixDb &&
    // An index that gives the manifest's length would hide such a clip later.
    (!c.archivalClips || prev.duration === seconds) &&
    prev.loudness &&
    prev.loudness.targetLufs === target + mixDb &&
    !loudnessProblem(c.role, mixDb, prev.loudness.outputLufs) &&
    existsSync(opusPath) &&
    existsSync(m4aPath)
  ) {
    const srcMtime = Math.max(statSync(master).mtimeMs, statSync(manifestPath).mtimeMs);
    const outMtime = Math.min(statSync(opusPath).mtimeMs, statSync(m4aPath).mtimeMs);
    if (outMtime >= srcMtime) {
      const carried = carryEncode(entry, stem, prev);
      // The loudness kept is that of the files measured, so files of another
      // size, such as a truncated one, are encoded and measured again.
      if (isDeepStrictEqual(carried.sources, encodedSources(rel, stem)))
        return { entry: carried, warnings, cached: true };
    }
  }

  if (Math.abs(seconds - c.duration) > DURATION_TOLERANCE_S)
    warnings.push(
      `${c.id}: manifest says ${c.duration}s, master is ${seconds}s — using the master`,
    );
  entry.duration = seconds;

  mkdirSync(outDir, { recursive: true });
  const measured = measureLoudness(master, target);
  const encodePair = (af: string) => {
    const opusTmp = join(outDir, `.${stem}.tmp.opus`);
    runCapturingStderr([
      '-hide_banner',
      '-nostats',
      '-y',
      '-i',
      master,
      '-af',
      af,
      '-c:a',
      'libopus',
      '-b:a',
      `${OPUS_KBPS}k`,
      '-vbr',
      'on',
      '-application',
      'audio',
      '-ar',
      '48000',
      '-f',
      'ogg',
      opusTmp,
    ]);
    renameSync(opusTmp, opusPath);

    const m4aTmp = join(outDir, `.${stem}.tmp.m4a`);
    runCapturingStderr([
      '-hide_banner',
      '-nostats',
      '-y',
      '-i',
      master,
      '-af',
      af,
      '-c:a',
      'aac',
      '-b:a',
      `${AAC_KBPS}k`,
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      '-f',
      'ipod',
      m4aTmp,
    ]);
    renameSync(m4aTmp, m4aPath);
    return opusPath;
  };

  const filter = loudnormFilter(measured, mixDb, target);
  let opus = encodePair(filter);

  // An encode nobody could measure is not kept, or a later run might publish it.
  const measureEncode = (file: string) => {
    const lufs = integratedLoudness(file);
    if (Number.isFinite(lufs)) return lufs;
    for (const path of [opusPath, m4aPath]) rmSync(path, { force: true });
    throw new Error(`${c.id}: could not measure the loudness of ${file}, so it was deleted`);
  };

  const inputLufs = Number(measured.input_i);
  let outputLufs = measureEncode(opus);
  // Raw un-mastered voice WAVs can have isolated transient peaks that cap linear=true
  // below the -16 LUFS target; apply exact makeup gain + transparent -1.5 dBFS peak limiter.
  if (target === NARRATION_LUFS && Math.abs(outputLufs - (target + mixDb)) > 1.0) {
    const deltaDb = Number((target + mixDb - outputLufs).toFixed(2));
    const trimmedFilter = `${filter},volume=${deltaDb}dB,alimiter=limit=0.84:attack=3:release=40:level=disabled`;
    opus = encodePair(trimmedFilter);
    outputLufs = measureEncode(opus);
  }

  entry.sources = encodedSources(rel, stem);

  entry.loudness = {
    inputLufs,
    outputLufs: Number(outputLufs.toFixed(1)),
    targetLufs: target + mixDb,
  };
  const problem = loudnessProblem(c.role, mixDb, entry.loudness.outputLufs);
  if (problem) warnings.push(`${c.id}: ${problem}`);
  return { entry, warnings };
}

export function readIndex(): AudioIndex | undefined {
  return existsSync(INDEX_FILE)
    ? (JSON.parse(readFileSync(INDEX_FILE, 'utf8')) as AudioIndex)
    : undefined;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const manifests = walkManifests(AUDIO_ROOT);
  const cues = manifests.map((p) => Cue.parse(JSON.parse(readFileSync(p, 'utf8'))));
  // Before anything is encoded, and also on the way to an --upload-only, which
  // sends what an earlier run encoded without building it again.
  for (const c of cues) assertArchival(c);
  const placed = cues.map((cue, i) => ({
    cue,
    dir: relative(AUDIO_ROOT, dirname(manifests[i]!)).split('\\').join('/'),
  }));

  if (args.has('--check')) {
    const index = readIndex();
    const problems = indexProblems(placed, index);
    if (problems.length) {
      console.error(
        `${INDEX_FILE} does not match the manifests — run: npm run audio\n  ${problems.join('\n  ')}`,
      );
      process.exit(1);
    }
    console.log(`audio index covers ${index?.entries.length ?? 0} cues`);
    return;
  }

  const force = args.has('--force');
  const uploadOnly = args.has('--upload-only');

  if (!uploadOnly) {
    const entries: AudioIndexEntry[] = [];
    const allWarnings: string[] = [];
    const indexed = new Map(readIndex()?.entries.map((e) => [e.id, e]));
    for (const p of manifests) {
      const { entry, warnings, cached } = await buildOne(p, indexed, force);
      entries.push(entry);
      allWarnings.push(...warnings);
      const how = entry.sources.length
        ? `${entry.loudness ? `${entry.loudness.inputLufs} → ${entry.loudness.outputLufs} LUFS` : ''} · ${entry.sources.map((s) => `${s.bitrateKbps}k ${Math.round(s.bytes / 1024)}KB`).join(' · ')}${cached ? ' (cached)' : ''}`
        : '(no local master)';
      console.log(`${entry.present ? '✓' : '·'} ${entry.id} ${how}`);
    }

    const index: AudioIndex = {
      generatedAt: new Date().toISOString().slice(0, 10),
      base: '/assets/audio/',
      entries,
    };
    writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + '\n');
    console.log(
      `wrote ${INDEX_FILE} (${entries.length} cues, ${entries.filter((e) => e.sources.length).length} encoded)`,
    );
    for (const w of allWarnings) console.log(`  ! ${w}`);
  }

  if (args.has('--upload') || uploadOnly) {
    // All of this comes before the first call to AWS. The index has the measured
    // lengths and loudness, which an --upload-only has not checked.
    const index = readIndex();
    const problems = indexProblems(placed, index);
    if (problems.length)
      throw new Error(
        `nothing was uploaded, because ${INDEX_FILE} does not match the manifests; run: npm run audio\n  ${problems.join('\n  ')}`,
      );
    const { upload, superseded } = uploadPlan(
      derivativesIn(AUDIO_ROOT),
      placed.map(({ cue, dir }) => ({ dir, file: cue.file })),
    );
    const unindexed = unindexedFiles(
      upload.map((src) => ({ src, bytes: statSync(join(AUDIO_ROOT, src)).size })),
      index,
    );
    if (unindexed.length)
      throw new Error(
        `nothing was uploaded, because ${INDEX_FILE} describes another encode of ${unindexed.join(', ')}. Run npm run audio with the master here, or delete the file`,
      );
    if (superseded.length)
      console.log(`not uploading ${superseded.length} files from earlier takes`);
    if (!upload.length) {
      console.log('nothing to upload: no cue has been encoded on this machine');
      return;
    }

    const profile = resolveAwsProfile();
    console.log(
      `→ aws s3 sync ${AUDIO_ROOT} s3://${BUCKET}/audio (derivatives only${profile ? `, profile=${profile}` : ''})`,
    );
    const env = { ...process.env };
    if (profile) env['AWS_PROFILE'] = profile;
    else delete env['AWS_PROFILE'];
    execFileSync(
      'aws',
      [
        's3',
        'sync',
        AUDIO_ROOT,
        `s3://${BUCKET}/audio`,
        ...uploadFilters(upload),
        '--cache-control',
        'public, max-age=31536000, immutable',
        '--only-show-errors',
      ],
      { stdio: 'inherit', env },
    );
    console.log('uploaded');

    if (!args.has('--no-invalidate')) {
      const distId = resolveDistributionId(env);
      if (distId) {
        console.log(`→ aws cloudfront create-invalidation (${distId}) /assets/audio/*`);
        const invId = execFileSync(
          'aws',
          [
            'cloudfront',
            'create-invalidation',
            '--distribution-id',
            distId,
            '--paths',
            '/assets/audio/*',
            '--query',
            'Invalidation.Id',
            '--output',
            'text',
          ],
          { encoding: 'utf8', env },
        ).trim();
        console.log(`invalidated /assets/audio/* (${invId})`);
      } else {
        console.warn('! could not resolve CloudFront DistributionId — skipped invalidation');
      }
    }
  }
}

if (process.argv[1] && /audio-pipeline\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
