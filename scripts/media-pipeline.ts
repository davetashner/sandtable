#!/usr/bin/env tsx
/**
 * Media pipeline (sand-y0u.3, ADR 0007).
 *
 * For every content/shared/media/** /media.json whose image sits beside it
 * (a git-ignored local staging copy), this script:
 *   1. validates the manifest against the Media schema,
 *   2. makes WebP derivatives at several widths (sharp), next to the original
 *      in a git-ignored `.derived/` directory,
 *   3. with --upload, syncs originals + derivatives to the assets bucket under
 *      media/ (aws CLI, preferring AWS_PROFILE, sandtable-deployer, or default),
 *      so the app can fetch /assets/media/<path>,
 *   4. writes content/shared/media/index.json — the attribution manifest the
 *      app renders: per image the variants, size, caption, credit, licence,
 *      colorized flag and the link to the original (tracked in git). Newly
 *      staged binaries are marked `present: true` only after `--upload`
 *      succeeds, so a local-only or failed run cannot publish broken entries.
 *
 *   npm run media                           # derivatives + metadata refresh (no present promotion)
 *   npm run media -- --upload               # sync to S3 first, then promote present: true in index.json
 *   npm run media -- --upload --verify-remote # …and verify HTTP 200 on every published asset
 *   npm run media -- --check                # structural index check (CI / offline)
 *   npm run media -- --check --remote       # structural + live HTTP HEAD check against production
 *   npm run media -- --verify-remote        # alias for --check --remote
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { Media, type Media as MediaT } from '../src/packs/schema/index.js';

export const MEDIA_ROOT = 'content/shared/media';
export const INDEX_FILE = join(MEDIA_ROOT, 'index.json');
export const DERIVED_DIR = '.derived';
export const WIDTHS = [320, 640, 1024];
export const AWS_PROFILE_TIMEOUT_MS = 10_000;
export const AWS_UPLOAD_TIMEOUT_MS = 300_000;
export const REMOTE_CHECK_TIMEOUT_MS = 10_000;
export const REMOTE_CHECK_CONCURRENCY = 8;
export const DEFAULT_MEDIA_ORIGIN = 'https://sandtable.davetashner.com';
export const UPLOADABLE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif']);
const BUCKET = process.env['ASSETS_BUCKET'] ?? 'sandtable-assets-205074708100';

/**
 * Build a case-insensitive fnmatch glob for a file extension (e.g. `.jpg` ->
 * `*.[jJ][pP][gG]`). AWS CLI `s3 sync --include` uses case-sensitive fnmatch
 * (`[sequence]` character classes are supported), so a lowercase literal like
 * `*.jpg` would skip `.JPG` / `.PNG` files that `assetPathsForEntry` treats as
 * uploadable.
 */
export function caseInsensitiveExtensionGlob(ext: string): string {
  const pattern = [...ext]
    .map((ch) => (/[a-z]/i.test(ch) ? `[${ch.toLowerCase()}${ch.toUpperCase()}]` : ch))
    .join('');
  return `*${pattern}`;
}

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

type ProfileLookupRunner = (
  command: string,
  args: readonly string[],
  options: { encoding: 'utf8'; timeout: number },
) => Pick<ReturnType<typeof spawnSync>, 'status' | 'stdout' | 'error'>;

type UploadRunner = (
  command: string,
  args: readonly string[],
  options: { stdio: 'inherit'; env: NodeJS.ProcessEnv; timeout: number },
) => unknown;

function isTimeoutError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ETIMEDOUT'
  );
}

export function resolveAwsProfile(
  env: NodeJS.ProcessEnv = process.env,
  run: ProfileLookupRunner = spawnSync,
  timeoutMs = AWS_PROFILE_TIMEOUT_MS,
): string | undefined {
  const explicit = env['AWS_PROFILE']?.trim();
  if (explicit) return explicit;
  const res = run('aws', ['configure', 'list-profiles'], {
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  if (isTimeoutError(res.error)) {
    throw new Error(`aws configure list-profiles timed out after ${timeoutMs}ms`, {
      cause: res.error,
    });
  }
  const stdout = typeof res.stdout === 'string' ? res.stdout : '';
  const configured =
    res.status === 0 && stdout
      ? stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  return selectAwsProfile(undefined, configured);
}

export function syncMediaToS3(
  options: {
    bucket?: string;
    mediaRoot?: string;
    env?: NodeJS.ProcessEnv;
    profile?: string;
    timeoutMs?: number;
  } = {},
  run: UploadRunner = execFileSync,
): void {
  const bucket = options.bucket ?? BUCKET;
  const mediaRoot = options.mediaRoot ?? MEDIA_ROOT;
  assertSafeRealDir(mediaRoot, 'media root');
  const timeoutMs = options.timeoutMs ?? AWS_UPLOAD_TIMEOUT_MS;
  const uploadEnv = { ...(options.env ?? process.env) };
  if (options.profile) uploadEnv['AWS_PROFILE'] = options.profile;
  else delete uploadEnv['AWS_PROFILE'];

  try {
    run(
      'aws',
      [
        's3',
        'sync',
        mediaRoot,
        `s3://${bucket}/media`,
        '--no-follow-symlinks',
        '--exclude',
        '*',
        ...[...UPLOADABLE_EXTENSIONS].flatMap((ext) => [
          '--include',
          caseInsensitiveExtensionGlob(ext),
        ]),
        '--cache-control',
        'public, max-age=31536000, immutable',
        '--only-show-errors',
      ],
      { stdio: 'inherit', env: uploadEnv, timeout: timeoutMs },
    );
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(`aws s3 sync timed out after ${timeoutMs}ms`, { cause: err });
    }
    throw err;
  }
}

export interface MediaVariant {
  /** Path under /assets/media/, e.g. people/joffre-joseph/.derived/portrait-colorized.w640.webp */
  src: string;
  width: number;
  height: number;
  type: 'image/webp' | 'image/png' | 'image/jpeg';
}

export interface MediaIndexEntry {
  id: string;
  /** Directory under content/shared/media, e.g. people/joffre-joseph */
  dir: string;
  original: MediaVariant;
  variants: MediaVariant[];
  width: number;
  height: number;
  caption: string;
  credit: string;
  licence: string;
  colorized: boolean;
  /** Where the unaltered original can be seen (archive item page). */
  originalUrl?: string;
  /**
   * Derivatives of the unaltered original, when the manifest names a copy of
   * it beside itself (`original.file`). Their presence is what turns "show
   * original" from a link out to the archive into a toggle in place
   * (ADR 0012).
   */
  unaltered?: MediaVariant[];
  /** Relative path to `original.file` (`<dir>/<original.file>`) when `unaltered` was built. */
  unalteredSrc?: string;
  focalPoint?: { x: number; y: number };
  cameraLocation?: [number, number];
  cameraBearing?: number;
  cameraBasis?: 'verified' | 'estimated';
  person?: string;
  /** Everyone the manifest identifies, for a photograph of more than one (sand-y0u.18). */
  people?: string[];
  /** True when derivatives have been built from the binary, on this machine or an earlier one. */
  present: boolean;
}

export interface MediaIndex {
  generatedAt: string;
  base: string;
  entries: MediaIndexEntry[];
}

function assertSafeRealDir(dir: string, label: string): string {
  const st = lstatSync(dir);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to use symlinked ${label}: ${dir}`);
  }
  if (!st.isDirectory()) {
    throw new Error(`Expected ${label} to be a directory: ${dir}`);
  }
  return realpathSync(dir);
}

/**
 * True when `fileRef` is a plain single-segment filename beside `media.json`
 * (no path separators, traversal segments, absolute paths, or null bytes).
 */
export function isSafeManifestFileName(fileRef: string): boolean {
  if (!fileRef || fileRef === '.' || fileRef === '..') return false;
  if (isAbsolute(fileRef)) return false;
  if (fileRef.includes('/') || fileRef.includes('\\') || fileRef.includes('\0')) return false;
  return basename(fileRef) === fileRef;
}

/**
 * Validate a manifest source path (`file` or `original.file`) before reading
 * or deriving from it. Rejects path traversal / non-local filenames even when
 * missing on disk, rejects symlinked (including dangling) or non-regular files,
 * and ensures the canonical file sits directly inside the real `mediaDir`.
 *
 * Returns the canonical path when the file exists locally, or `undefined` when
 * the binary is simply not staged on this machine.
 */
export function resolveSafeSourceFile(
  mediaDir: string,
  fileRef: string,
  fieldName = 'file',
): string | undefined {
  if (!isSafeManifestFileName(fileRef)) {
    throw new Error(
      `Invalid manifest ${fieldName} path (must be a plain filename inside the media directory): ${fileRef}`,
    );
  }
  const realMediaDir = assertSafeRealDir(mediaDir, 'media directory');
  const candidate = resolve(realMediaDir, fileRef);
  if (dirname(candidate) !== realMediaDir || !isContainedPath(realMediaDir, candidate)) {
    throw new Error(`Manifest ${fieldName} escapes media directory: ${fileRef}`);
  }
  let st;
  try {
    st = lstatSync(candidate);
  } catch (err) {
    if (isEnoent(err)) return undefined;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to process symlinked source file (${fieldName}): ${candidate}`);
  }
  if (!st.isFile()) {
    throw new Error(`Expected source file (${fieldName}) to be a regular file: ${candidate}`);
  }
  const realCandidate = realpathSync(candidate);
  if (dirname(realCandidate) !== realMediaDir) {
    throw new Error(`Source file (${fieldName}) escapes media directory: ${candidate}`);
  }
  return realCandidate;
}

function assertSafeDerivedSource(file: string, dir: string): string {
  const resolvedDir = resolve(dir);
  const realMediaDir = assertSafeRealDir(resolvedDir, 'media directory');
  const resolvedFile = resolve(file);
  const parentDir = dirname(resolvedFile);
  if (parentDir !== resolvedDir && parentDir !== realMediaDir) {
    throw new Error(`Source file escapes media directory: ${file}`);
  }
  const st = lstatSync(resolvedFile);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to process symlinked source file: ${file}`);
  }
  if (!st.isFile()) {
    throw new Error(`Expected source file to be a regular file: ${file}`);
  }
  const realFile = realpathSync(resolvedFile);
  if (dirname(realFile) !== realMediaDir) {
    throw new Error(`Source file escapes media directory: ${file}`);
  }
  return realFile;
}

export function walkManifests(dir: string, out: string[] = []): string[] {
  assertSafeRealDir(dir, 'media directory');
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) {
      if (name === 'media.json') {
        throw new Error(`Refusing to read symlinked manifest: ${p}`);
      }
      if (name === 'index.json') {
        throw new Error(`Refusing to use symlinked index file: ${p}`);
      }
      if (name === DERIVED_DIR) {
        throw new Error(`Refusing to traverse symlinked output directory: ${p}`);
      }
      let targetIsDir = false;
      try {
        targetIsDir = statSync(p).isDirectory();
      } catch {
        // dangling non-manifest symlink; source files are validated per-manifest,
        // and syncMediaToS3 passes --no-follow-symlinks.
      }
      if (targetIsDir) {
        throw new Error(`Refusing to traverse symlinked directory: ${p}`);
      }
      continue;
    }
    if (st.isDirectory()) {
      if (name !== DERIVED_DIR) walkManifests(p, out);
    } else if (name === 'media.json') {
      if (!st.isFile()) {
        throw new Error(`Expected manifest to be a regular file: ${p}`);
      }
      out.push(p);
    }
  }
  return out;
}

const mime = (file: string): MediaVariant['type'] =>
  extname(file).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';

const DERIVED_VARIANT_RE = /^(.+)\.w\d+\.webp$/;

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function isContainedPath(parentReal: string, childReal: string): boolean {
  const rel = relative(parentReal, childReal);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Validate that a `.derived` output directory is a real directory (never a
 * symlink) contained within its parent directory and, when given, strictly
 * within the intended `mediaDir`. Returns the canonical realpath when the
 * directory exists, or `undefined` when it does not exist yet.
 */
export function assertSafeDerivedDir(outDir: string, mediaDir?: string): string | undefined {
  let outStat;
  try {
    outStat = lstatSync(outDir);
  } catch (err) {
    if (isEnoent(err)) return undefined;
    throw err;
  }
  if (outStat.isSymbolicLink()) {
    throw new Error(`Refusing to use symlinked output directory: ${outDir}`);
  }
  if (!outStat.isDirectory()) {
    throw new Error(`Expected output path to be a directory: ${outDir}`);
  }

  const resolvedOutDir = resolve(outDir);
  const realOutDir = realpathSync(resolvedOutDir);
  const realParent = realpathSync(dirname(resolvedOutDir));
  if (!isContainedPath(realParent, realOutDir)) {
    throw new Error(`Output directory escapes its parent directory: ${outDir}`);
  }

  if (mediaDir !== undefined) {
    const mediaStat = lstatSync(mediaDir);
    if (mediaStat.isSymbolicLink() || !mediaStat.isDirectory()) {
      throw new Error(`Expected media directory to be a real directory: ${mediaDir}`);
    }
    const realMediaDir = realpathSync(mediaDir);
    if (!isContainedPath(realMediaDir, realOutDir)) {
      throw new Error(`Output directory ${outDir} is outside media directory ${mediaDir}`);
    }
    if (basename(realOutDir) !== DERIVED_DIR) {
      throw new Error(`Output directory ${outDir} must be named ${DERIVED_DIR}`);
    }
  }

  return realOutDir;
}

/**
 * Remove `.derived/<stem>.w<N>.webp` files that no longer belong to the
 * manifest's current `file` / `original.file` stems, or widths that are no
 * longer produced for a freshly derived stem.
 *
 * Refuses symlinked output directories, symlinked candidate files, and any
 * path that resolves outside `mediaDir` (or the output directory's parent).
 */
export function pruneStaleDerived(
  outDir: string,
  allowedStems: ReadonlySet<string>,
  writtenByStem?: ReadonlyMap<string, ReadonlySet<string>>,
  mediaDir?: string,
): void {
  const realOutDir = assertSafeDerivedDir(outDir, mediaDir);
  if (!realOutDir) return;
  for (const existing of readdirSync(realOutDir)) {
    const match = DERIVED_VARIANT_RE.exec(existing);
    if (!match) continue;
    const stem = match[1]!;
    const written = writtenByStem?.get(stem);
    const shouldDelete = !allowedStems.has(stem) || Boolean(written && !written.has(existing));
    if (!shouldDelete) continue;

    const candidate = join(realOutDir, existing);
    const candidateStat = lstatSync(candidate);
    if (candidateStat.isSymbolicLink() || !candidateStat.isFile()) {
      throw new Error(`Refusing to delete non-regular or symlinked derived file: ${candidate}`);
    }
    const realCandidate = realpathSync(candidate);
    if (dirname(realCandidate) !== realOutDir) {
      throw new Error(`Refusing to delete file outside output directory: ${candidate}`);
    }
    unlinkSync(realCandidate);
  }
}

/**
 * Write `data` to an exclusively created temporary file in `realOutDir` and
 * atomically replace `join(realOutDir, filename)` via `renameSync`.
 *
 * POSIX `rename` replaces the destination directory entry itself without
 * following symlinks, so a pre-existing symlink at a current variant filename
 * can never redirect the write outside `realOutDir`.
 */
function writeAtomicExclusive(realOutDir: string, filename: string, data: Buffer): void {
  if (!filename || filename === '.' || filename === '..' || basename(filename) !== filename) {
    throw new Error(`Invalid output filename: ${filename}`);
  }
  const dest = join(realOutDir, filename);
  const flags =
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  let fd: number | undefined;
  let tmpPath: string | undefined;
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = join(
        realOutDir,
        `.${filename}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`,
      );
      try {
        fd = openSync(candidate, flags, 0o644);
        tmpPath = candidate;
        break;
      } catch (err) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as NodeJS.ErrnoException).code === 'EEXIST'
        ) {
          continue;
        }
        throw err;
      }
    }
    if (fd === undefined || tmpPath === undefined) {
      throw new Error(`Unable to create exclusive temporary file in ${realOutDir}`);
    }
    let offset = 0;
    while (offset < data.length) {
      offset += writeSync(fd, data, offset, data.length - offset);
    }
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, dest);
    tmpPath = undefined;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore close failure during cleanup
      }
    }
    if (tmpPath !== undefined) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

/** WebP derivatives of one file, written atomically into the directory's .derived/. */
export async function derive(
  file: string,
  dir: string,
  rel: string,
): Promise<{ variants: MediaVariant[]; stem: string; written: Set<string> }> {
  const safeFile = assertSafeDerivedSource(file, dir);
  const stem = basename(safeFile, extname(safeFile));
  const outDir = join(dir, DERIVED_DIR);
  let realOutDir = assertSafeDerivedDir(outDir, dir);
  if (!realOutDir) {
    assertSafeRealDir(dir, 'media directory');
    mkdirSync(outDir);
    realOutDir = assertSafeDerivedDir(outDir, dir)!;
  }
  const meta = await sharp(safeFile).metadata();
  const variants: MediaVariant[] = [];
  const written = new Set<string>();
  for (const w of WIDTHS) {
    if (meta.width && w > meta.width) continue;
    const name = `${stem}.w${w}.webp`;
    const { data, info } = await sharp(safeFile)
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    writeAtomicExclusive(realOutDir, name, data);
    written.add(name);
    variants.push({
      src: `${rel}/${DERIVED_DIR}/${name}`,
      width: info.width,
      height: info.height,
      type: 'image/webp',
    });
  }
  return { variants, stem, written };
}

function matchesOriginal(entry: MediaIndexEntry, previous: MediaIndexEntry): boolean {
  return (
    previous.original.src === entry.original.src &&
    previous.original.width === entry.original.width &&
    previous.original.height === entry.original.height
  );
}

function matchesUnaltered(
  entry: MediaIndexEntry,
  previous: MediaIndexEntry,
  unalteredFile: string | undefined,
): boolean {
  if (!unalteredFile || !previous.unaltered?.length) return false;
  const expectedSrc = `${entry.dir}/${unalteredFile}`;
  if (previous.unalteredSrc !== undefined) {
    return previous.unalteredSrc === expectedSrc;
  }
  const stem = basename(unalteredFile, extname(unalteredFile));
  const prefix = `${entry.dir}/${DERIVED_DIR}/${stem}.w`;
  return previous.unaltered.every((v) => v.src === `${prefix}${v.width}.webp`);
}

/**
 * The binaries are not in git, so a machine rarely holds all of them. An image
 * that is not staged here keeps what the last build recorded about it, as long
 * as the manifest still names the same file and dimensions: otherwise adding
 * one photograph from a fresh worktree would turn every other picture into a
 * placeholder. Unaltered original-image variants (`original.file`) are carried
 * over only when the manifest still names the same `original.file` and no fresh
 * local build replaced them.
 */
export function carryOver(
  entry: MediaIndexEntry,
  previous?: MediaIndexEntry,
  unalteredFile?: string,
): MediaIndexEntry {
  const canReusePrevious = Boolean(previous?.present && matchesOriginal(entry, previous));
  const carriedPrimary = !entry.present && canReusePrevious;
  const present = entry.present || carriedPrimary;
  if (!present || !previous) return entry;

  const hasFreshUnaltered = Boolean(entry.unaltered?.length);
  const shouldCarryUnaltered =
    !hasFreshUnaltered && canReusePrevious && matchesUnaltered(entry, previous, unalteredFile);

  if (!carriedPrimary && !shouldCarryUnaltered) return entry;

  return {
    ...entry,
    present: true,
    variants: carriedPrimary ? previous.variants : entry.variants,
    ...(shouldCarryUnaltered && previous.unaltered
      ? {
          unaltered: previous.unaltered,
          unalteredSrc: `${entry.dir}/${unalteredFile}`,
        }
      : {}),
  };
}

/**
 * Combine a locally built entry with the previous index entry while ensuring
 * newly staged or modified local binaries are NEVER promoted to `present: true`
 * until `--upload` has actually succeeded.
 */
export function resolvePublishedEntry(
  built: MediaIndexEntry,
  previous: MediaIndexEntry | undefined,
  options: { uploaded: boolean; unalteredFile?: string | undefined },
): MediaIndexEntry {
  if (options.uploaded) {
    return carryOver(built, previous, options.unalteredFile);
  }
  const { unaltered: _u, unalteredSrc: _us, ...rest } = built;
  const unpublished: MediaIndexEntry = { ...rest, present: false, variants: [] };
  return carryOver(unpublished, previous, options.unalteredFile);
}

export interface BuiltEntry {
  entry: MediaIndexEntry;
  unalteredFile?: string;
}

export interface LoadedManifest {
  manifest: MediaT;
  dir: string;
}

/**
 * Structural check of `index.json` against every `media.json` manifest.
 * Safe to run offline in CI and sandboxes.
 */
export function checkMediaIndex(
  manifests: readonly LoadedManifest[],
  index: MediaIndex | undefined,
): string[] {
  if (!index) return ['media index is missing — run: npm run media'];

  const problems: string[] = [];
  const byId = new Map<string, MediaIndexEntry>();
  for (const e of index.entries) {
    if (byId.has(e.id)) {
      problems.push(`${e.id}: duplicate entry in ${INDEX_FILE}`);
      continue;
    }
    byId.set(e.id, e);
  }

  const manifestIds = new Set<string>();
  for (const { manifest: m, dir } of manifests) {
    manifestIds.add(m.id);
    if (!isSafeManifestFileName(m.file)) {
      problems.push(`${m.id}: invalid file path "${m.file}" (must be a plain filename)`);
    }
    if (m.original.file && !isSafeManifestFileName(m.original.file)) {
      problems.push(
        `${m.id}: invalid original.file path "${m.original.file}" (must be a plain filename)`,
      );
    }
    const e = byId.get(m.id);
    if (!e) {
      problems.push(`${m.id}: missing from ${INDEX_FILE} — run: npm run media`);
      continue;
    }
    if (e.dir !== dir) {
      problems.push(`${m.id}: dir mismatch (index has ${e.dir}, manifest is in ${dir})`);
    }
    const expectedOriginalSrc = `${dir}/${m.file}`;
    if (
      e.original.src !== expectedOriginalSrc ||
      e.original.width !== m.width ||
      e.original.height !== m.height ||
      e.width !== m.width ||
      e.height !== m.height
    ) {
      problems.push(
        `${m.id}: original file or dimensions in ${INDEX_FILE} do not match media.json`,
      );
    }
    const derivedPrefix = `${dir}/${DERIVED_DIR}/`;
    if (e.present) {
      if (!e.variants.length) {
        problems.push(`${m.id}: present=true but variants is empty`);
      }
      for (const v of e.variants) {
        if (!v.src.startsWith(derivedPrefix)) {
          problems.push(`${m.id}: variant ${v.src} is outside ${derivedPrefix}`);
        }
      }
      if (e.unaltered?.length) {
        const unalteredFile = m.original.file;
        if (!unalteredFile) {
          problems.push(
            `${m.id}: index carries unaltered variants without original.file in media.json`,
          );
        } else {
          const expectedUnalteredSrc = `${dir}/${unalteredFile}`;
          if (e.unalteredSrc !== undefined && e.unalteredSrc !== expectedUnalteredSrc) {
            problems.push(
              `${m.id}: unalteredSrc ${e.unalteredSrc} does not match ${expectedUnalteredSrc}`,
            );
          }
          const stem = basename(unalteredFile, extname(unalteredFile));
          const unalteredPrefix = `${derivedPrefix}${stem}.w`;
          for (const v of e.unaltered) {
            if (!v.src.startsWith(unalteredPrefix) || !v.src.endsWith('.webp')) {
              problems.push(`${m.id}: unaltered variant ${v.src} does not match ${unalteredFile}`);
            }
          }
        }
      }
    } else {
      if (e.variants.length) {
        problems.push(`${m.id}: present=false must not carry variants`);
      }
      if (e.unaltered?.length || e.unalteredSrc) {
        problems.push(`${m.id}: present=false must not carry unaltered variants`);
      }
    }
  }

  for (const e of index.entries) {
    if (!manifestIds.has(e.id)) {
      problems.push(`${e.id}: present in ${INDEX_FILE} but has no media.json manifest`);
    }
  }

  return problems;
}

/**
 * Return every published asset path that a `present: true` entry claims is live
 * in S3 (browser-served variants plus uploadable originals; non-web master
 * formats like `.tif` are excluded by `syncMediaToS3` and served via `.webp`
 * derivatives).
 */
export function assetPathsForEntry(entry: MediaIndexEntry): string[] {
  if (!entry.present) return [];
  const paths = new Set<string>();
  const isUploadable = (src: string) => UPLOADABLE_EXTENSIONS.has(extname(src).toLowerCase());
  if (!entry.variants.length || isUploadable(entry.original.src)) {
    paths.add(entry.original.src);
  }
  for (const v of entry.variants) paths.add(v.src);
  if (entry.unalteredSrc && (!entry.unaltered?.length || isUploadable(entry.unalteredSrc))) {
    paths.add(entry.unalteredSrc);
  }
  for (const v of entry.unaltered ?? []) paths.add(v.src);
  return [...paths];
}

export interface RemoteCheckFailure {
  id: string;
  src: string;
  url: string;
  status?: number;
  error?: string;
}

export interface RemoteCheckResult {
  checked: number;
  failures: RemoteCheckFailure[];
}

/**
 * Verify via HTTP HEAD that every `present: true` entry's original and derived
 * image variants are actually reachable on the deployed assets host.
 */
export async function verifyPublishedMedia(
  index: MediaIndex,
  options: {
    origin?: string;
    timeoutMs?: number;
    concurrency?: number;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<RemoteCheckResult> {
  const origin = (options.origin ?? process.env['MEDIA_ORIGIN'] ?? DEFAULT_MEDIA_ORIGIN).replace(
    /\/+$/,
    '',
  );
  const base = index.base.startsWith('/') ? index.base : `/${index.base}`;
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const timeoutMs = options.timeoutMs ?? REMOTE_CHECK_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency ?? REMOTE_CHECK_CONCURRENCY);
  const fetchImpl = options.fetchImpl ?? fetch;

  const tasks: { id: string; src: string; url: string }[] = [];
  for (const e of index.entries) {
    for (const src of assetPathsForEntry(e)) {
      tasks.push({ id: e.id, src, url: `${origin}${normalizedBase}${src}` });
    }
  }

  const failures: RemoteCheckFailure[] = [];
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++]!;
      try {
        const res = await fetchImpl(task.url, {
          method: 'HEAD',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          failures.push({ id: task.id, src: task.src, url: task.url, status: res.status });
        } else {
          const contentType = res.headers.get('content-type');
          if (contentType && !contentType.toLowerCase().startsWith('image/')) {
            failures.push({
              id: task.id,
              src: task.src,
              url: task.url,
              status: res.status,
              error: `unexpected content-type: ${contentType}`,
            });
          }
        }
      } catch (err) {
        failures.push({
          id: task.id,
          src: task.src,
          url: task.url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  failures.sort((a, b) => a.id.localeCompare(b.id) || a.src.localeCompare(b.src));
  return { checked: tasks.length, failures };
}

export async function buildOne(
  manifestPath: string,
  opts: { derive: boolean; mediaRoot?: string },
): Promise<BuiltEntry> {
  const mediaRoot = opts.mediaRoot ?? MEDIA_ROOT;
  const realMediaRoot = assertSafeRealDir(mediaRoot, 'media root');
  const manifestStat = lstatSync(manifestPath);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    throw new Error(`Refusing to read non-regular or symlinked manifest: ${manifestPath}`);
  }
  const realManifestPath = realpathSync(manifestPath);
  if (!isContainedPath(realMediaRoot, realManifestPath)) {
    throw new Error(`Manifest escapes media root: ${manifestPath}`);
  }
  const m: MediaT = Media.parse(JSON.parse(readFileSync(realManifestPath, 'utf8')));
  const dir = dirname(realManifestPath);
  const rel = relative(realMediaRoot, dir).split('\\').join('/');
  const safeFile = resolveSafeSourceFile(dir, m.file, 'file');
  const unalteredFile = m.original.file;
  const safeOriginalFile = unalteredFile
    ? resolveSafeSourceFile(dir, unalteredFile, 'original.file')
    : undefined;
  const present = safeFile !== undefined;
  const writtenByStem = new Map<string, Set<string>>();
  const primaryDerived = safeFile && opts.derive ? await derive(safeFile, dir, rel) : undefined;
  if (primaryDerived) writtenByStem.set(primaryDerived.stem, primaryDerived.written);
  const variants: MediaVariant[] = primaryDerived?.variants ?? [];
  // The same treatment for the unaltered original when the project holds one:
  // it is shown in the same frames, so it needs the same sizes (ADR 0012).
  const unalteredDerived =
    safeOriginalFile && opts.derive ? await derive(safeOriginalFile, dir, rel) : undefined;
  if (unalteredDerived) writtenByStem.set(unalteredDerived.stem, unalteredDerived.written);
  const unaltered = unalteredDerived?.variants ?? [];
  if (opts.derive) {
    const allowedStems = new Set([basename(m.file, extname(m.file))]);
    if (unalteredFile) allowedStems.add(basename(unalteredFile, extname(unalteredFile)));
    pruneStaleDerived(join(dir, DERIVED_DIR), allowedStems, writtenByStem, dir);
  }
  const entry: MediaIndexEntry = {
    id: m.id,
    dir: rel,
    original: { src: `${rel}/${m.file}`, width: m.width, height: m.height, type: mime(m.file) },
    variants,
    width: m.width,
    height: m.height,
    caption: m.caption,
    credit: m.credit,
    licence: m.original.licence,
    colorized: m.colorized,
    present,
  };
  const originalUrl = m.original.archive_url ?? m.original.uncropped_url;
  if (originalUrl) entry.originalUrl = originalUrl;
  if (unaltered.length) {
    entry.unaltered = unaltered;
    if (unalteredFile) entry.unalteredSrc = `${rel}/${unalteredFile}`;
  }
  if (m.focal_point) entry.focalPoint = m.focal_point;
  if (m.cameraLocation) entry.cameraLocation = m.cameraLocation;
  if (m.cameraBearing !== undefined) entry.cameraBearing = m.cameraBearing;
  if (m.cameraBasis) entry.cameraBasis = m.cameraBasis;
  if (m.person) entry.person = m.person;
  if (Array.isArray(m.people) && m.people.length) entry.people = m.people as string[];
  return unalteredFile ? { entry, unalteredFile } : { entry };
}

export interface SafeIndexTarget {
  realDir: string;
  fileName: string;
  path: string;
  exists: boolean;
}

/**
 * Validate an index file target before reading or writing.
 *
 * Rejects symlinked parent directories, live or dangling symlinks at the index
 * path, non-regular files, and (when `mediaRoot` is provided and `indexFile` is
 * lexically inside it) any path whose canonical location escapes `mediaRoot`.
 */
export function assertSafeIndexFile(indexFile: string, mediaRoot?: string): SafeIndexTarget {
  if (!indexFile || indexFile.endsWith('/') || indexFile.endsWith('\\')) {
    throw new Error(`Invalid index file path: ${indexFile}`);
  }
  const resolvedIndex = resolve(indexFile);
  const fileName = basename(resolvedIndex);
  if (!fileName || fileName === '.' || fileName === '..') {
    throw new Error(`Invalid index file path: ${indexFile}`);
  }
  const realDir = assertSafeRealDir(dirname(resolvedIndex), 'index directory');
  const candidate = join(realDir, fileName);

  if (mediaRoot !== undefined) {
    const resolvedMediaRoot = resolve(mediaRoot);
    const realMediaRoot = assertSafeRealDir(mediaRoot, 'media root');
    if (
      isContainedPath(resolvedMediaRoot, resolvedIndex) &&
      !isContainedPath(realMediaRoot, candidate)
    ) {
      throw new Error(`Index file escapes media root: ${indexFile}`);
    }
  }

  let st;
  try {
    st = lstatSync(candidate);
  } catch (err) {
    if (isEnoent(err)) {
      return { realDir, fileName, path: candidate, exists: false };
    }
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to use symlinked index file: ${indexFile}`);
  }
  if (!st.isFile()) {
    throw new Error(`Expected index file to be a regular file: ${indexFile}`);
  }
  const realCandidate = realpathSync(candidate);
  if (dirname(realCandidate) !== realDir) {
    throw new Error(`Index file escapes its directory: ${indexFile}`);
  }
  return { realDir, fileName, path: realCandidate, exists: true };
}

export function readIndex(indexFile = INDEX_FILE, mediaRoot?: string): MediaIndex | undefined {
  const safe = assertSafeIndexFile(indexFile, mediaRoot);
  if (!safe.exists) return undefined;
  const fd = openSync(safe.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return JSON.parse(readFileSync(fd, 'utf8')) as MediaIndex;
  } finally {
    closeSync(fd);
  }
}

/**
 * Atomically write `index` to `indexFile` via an exclusive temporary file and
 * `renameSync`, refusing live or dangling symlinks so writes can never follow
 * a link outside the target directory.
 */
export function writeIndexFile(indexFile: string, index: MediaIndex, mediaRoot?: string): void {
  const safe = assertSafeIndexFile(indexFile, mediaRoot);
  const payload = Buffer.from(JSON.stringify(index, null, 2) + '\n', 'utf8');
  writeAtomicExclusive(safe.realDir, safe.fileName, payload);
}

export interface PipelineDeps {
  buildEntries?: (manifestPaths: readonly string[]) => Promise<BuiltEntry[]>;
  readExistingIndex?: () => MediaIndex | undefined;
  writeIndex?: (index: MediaIndex) => void;
  resolveProfile?: () => string | undefined;
  upload?: (profile: string | undefined) => void;
  verifyRemote?: (index: MediaIndex, origin?: string) => Promise<RemoteCheckResult>;
  nowDate?: () => string;
  log?: (line: string) => void;
}

export interface PipelineOptions {
  upload?: boolean;
  verifyRemote?: boolean;
  origin?: string | undefined;
  mediaRoot?: string;
  indexFile?: string;
}

/**
 * Execute a build (and optional upload + remote publication verification) pass.
 *
 * Upload always runs BEFORE writing `index.json`, and newly staged binaries are
 * promoted to `present: true` only after upload succeeds — so a local-only run
 * or a failed S3 sync never writes `present: true` for unavailable assets.
 */
export async function runPipeline(
  options: PipelineOptions = {},
  deps: PipelineDeps = {},
): Promise<{ index: MediaIndex; staged: number; unpublishedStaged: number }> {
  const mediaRoot = options.mediaRoot ?? MEDIA_ROOT;
  const indexFile = options.indexFile ?? join(mediaRoot, 'index.json');
  const upload = Boolean(options.upload);
  const log = deps.log ?? ((line: string) => console.log(line));
  const manifestPaths = walkManifests(mediaRoot);
  if (!deps.writeIndex) {
    assertSafeIndexFile(indexFile, mediaRoot);
  }
  const previous = new Map(
    (deps.readExistingIndex
      ? deps.readExistingIndex()
      : readIndex(indexFile, mediaRoot)
    )?.entries.map((e) => [e.id, e]),
  );

  const builtEntries = deps.buildEntries
    ? await deps.buildEntries(manifestPaths)
    : await (async () => {
        const out: BuiltEntry[] = [];
        for (const p of manifestPaths) {
          out.push(await buildOne(p, { derive: true, mediaRoot }));
        }
        return out;
      })();

  if (upload) {
    const profile = (deps.resolveProfile ?? (() => resolveAwsProfile()))();
    log(
      `→ aws s3 sync ${mediaRoot} s3://${BUCKET}/media (images only${profile ? `, profile ${profile}` : ''})`,
    );
    if (deps.upload) {
      deps.upload(profile);
    } else {
      syncMediaToS3({ mediaRoot, ...(profile ? { profile } : {}) });
    }
    log('uploaded');
  }

  const entries: MediaIndexEntry[] = [];
  let staged = 0;
  let unpublishedStaged = 0;
  for (const { entry: built, unalteredFile } of builtEntries) {
    if (built.present) staged += 1;
    const prev = previous.get(built.id);
    const e = resolvePublishedEntry(built, prev, { uploaded: upload, unalteredFile });
    if (built.present && !upload && !e.present) unpublishedStaged += 1;
    entries.push(e);
    const status = built.present
      ? upload
        ? `(${e.variants.map((v) => v.width).join('/')}w, uploaded)`
        : e.present
          ? `(${built.variants.map((v) => v.width).join('/')}w local; keeping previously published index)`
          : `(staged locally: ${built.variants.map((v) => v.width).join('/')}w — not uploaded; run: npm run media -- --upload)`
      : e.present
        ? '(no local binary, kept from the last index)'
        : '(no local binary)';
    log(`${e.present ? '✓' : '·'} ${e.id} ${status}`);
  }

  const index: MediaIndex = {
    generatedAt: (deps.nowDate ?? (() => new Date().toISOString().slice(0, 10)))(),
    base: '/assets/media/',
    entries,
  };

  if (upload && options.verifyRemote) {
    const verifier =
      deps.verifyRemote ??
      ((idx: MediaIndex, origin?: string) =>
        verifyPublishedMedia(idx, origin ? { origin } : undefined));
    const remote = await verifier(index, options.origin);
    if (remote.failures.length) {
      const details = remote.failures
        .map((f) => `  ${f.id}: ${f.url} (${f.status ?? f.error ?? 'unavailable'})`)
        .join('\n');
      throw new Error(
        `published media verification failed (${remote.failures.length} of ${remote.checked} asset(s) unavailable):\n${details}`,
      );
    }
    log(`verified ${remote.checked} published media asset(s)`);
  }

  if (deps.writeIndex) {
    deps.writeIndex(index);
  } else {
    writeIndexFile(indexFile, index, mediaRoot);
  }
  log(
    `wrote ${indexFile} (${entries.length} images, ${staged} present locally${unpublishedStaged ? `, ${unpublishedStaged} awaiting --upload` : ''})`,
  );
  return { index, staged, unpublishedStaged };
}

function parseOriginArg(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--origin') return argv[i + 1];
    if (arg.startsWith('--origin=')) return arg.slice('--origin='.length);
  }
  return undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const origin = parseOriginArg(argv);
  const wantCheck = args.has('--check');
  const wantRemote = args.has('--remote') || args.has('--verify-remote');
  const wantUpload = args.has('--upload');

  if (wantCheck || (wantRemote && !wantUpload)) {
    const manifestPaths = walkManifests(MEDIA_ROOT);
    const manifests: LoadedManifest[] = manifestPaths.map((p) => ({
      manifest: Media.parse(JSON.parse(readFileSync(p, 'utf8'))),
      dir: relative(MEDIA_ROOT, dirname(p)).split('\\').join('/'),
    }));
    const index = readIndex();
    const problems = checkMediaIndex(manifests, index);
    if (problems.length) {
      console.error(`media index check failed:\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`media index covers ${index!.entries.length} images`);
    if (wantRemote) {
      const remote = await verifyPublishedMedia(index!, origin ? { origin } : undefined);
      if (remote.failures.length) {
        console.error(
          `published media check failed — ${remote.failures.length} of ${remote.checked} asset(s) unavailable:`,
        );
        for (const f of remote.failures) {
          console.error(`  ${f.id}: ${f.url} (${f.status ?? f.error ?? 'unavailable'})`);
        }
        process.exit(1);
      }
      console.log(`verified ${remote.checked} published media asset(s)`);
    }
    return;
  }

  await runPipeline({ upload: wantUpload, verifyRemote: wantRemote, origin });
}

if (process.argv[1] && /media-pipeline\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
