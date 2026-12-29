/**
 * The audio manifests: a cue, and the historical recordings in one.
 *
 * Kept out of `index.ts`, which exports only the types, because the app never
 * parses these: `npm run audio` does, and the app reads the index it writes.
 * Importing them there would put them in the campaign's cold load (ADR 0016).
 */
import { z } from 'zod';
import { Id, Slug, When } from './primitives.js';

const Said = z.string().regex(/\S/, { message: 'must not be blank' });

/**
 * What a reader is owed about a historical recording (`sand-4ft.9`): who is
 * speaking, when, where the recording is kept, on what terms it may be used,
 * and the words. `src/packs/validate/archival.ts` holds the licence rule.
 */
const archivalProvenance = {
  title: Said,
  speaker: Said,
  date: When.describe('When the recording was made'),
  source: Said.describe('The archive or collection, as it is credited to the reader'),
  archiveUrl: z
    .url({ hostname: /\./ })
    .regex(/^https:\/\//, { message: 'must be an https:// URL' })
    .describe('https:// page of the archive record'),
  licence: Said.describe('The public-domain basis the archive record states'),
  transcript: Said.describe('What is heard, verbatim, in the language spoken'),
  language: z.string().optional().describe('BCP 47 of the transcript, e.g. de, ru'),
  translation: Said.optional(),
};

/** A stretch of a cue that is a historical recording. */
export const ArchivalClip = z
  .object({
    id: Slug,
    startSec: z.number().min(0).describe('Seconds into the cue'),
    endSec: z.number().positive(),
    ...archivalProvenance,
  })
  .strict();

/**
 * A plain relative path, spelled one way. Audio Studio strips the value and
 * expands `~` before looking, so " /tmp/x.wav" would be read from /tmp. Every
 * part starts with a letter, digit or underscore, which leaves no room for
 * that, nor for `..`, an empty part or a hidden file.
 */
export const ArchivalFile = z
  .string()
  .regex(
    /^[A-Za-z0-9_]([A-Za-z0-9 _.,()'&+-]*[A-Za-z0-9_)])?(\/[A-Za-z0-9_]([A-Za-z0-9 _.,()'&+-]*[A-Za-z0-9_)])?)*$/,
    {
      message:
        "must be a plain path inside the Audio Studio project's archival/ directory, with no space round it",
    },
  );

const Seconds = z.number().min(0).optional();

/**
 * `archival-audio.json`: a recording to splice into the narration of a beat.
 * `npm run narration:export` writes it into the Audio Studio project as an
 * `archival_clips` entry, and fills in what is left out with the defaults of
 * Audio Studio's `tools/archival_clips.py`.
 */
export const ArchivalSplice = z
  .object({
    id: Slug,
    beatId: Id,
    afterTurnId: z
      .string()
      .min(1)
      .optional()
      .describe('The turn it follows, e.g. t002, or __end__ for the last'),
    afterTextMatch: Said.optional().describe('Or words of that turn, the same as printed and as read aloud'),
    file: ArchivalFile.describe(
      "In the Audio Studio project's archival/ directory; never committed here",
    ),
    trimStartSec: Seconds,
    trimDurationSec: z.number().positive().optional(),
    vintageEq: z
      .boolean()
      .optional()
      .describe('Band-limit it to 110-7000 Hz; on unless this is false'),
    gainOffsetDb: z
      .number()
      .min(-24)
      .max(12)
      // `clip.get("gain_offset_db") or -1.0`
      .refine((db) => db !== 0, { message: 'Audio Studio reads 0 as its default, -1; use 0.01' })
      .optional()
      .describe('Relative to the loudness of the narration; -1 when absent'),
    fadeInSec: Seconds,
    fadeOutSec: Seconds,
    pauseBeforeSec: Seconds,
    pauseAfterSec: Seconds,
    ...archivalProvenance,
  })
  .strict()
  .refine((s) => s.afterTurnId !== undefined || s.afterTextMatch !== undefined, {
    message: 'needs afterTurnId or afterTextMatch, or it would land at the end of the chapter',
  });

/**
 * A piece of the background score (sand-1l0.34), or a recorded reading of a
 * beat or tour step (sand-vys.15). One manifest per cue, in
 * content/shared/audio/<slug>/cue.json, with the master beside it as a
 * git-ignored staging copy — the same arrangement as media.json and for the
 * same reason (decision 0004; the binaries live in the assets bucket).
 *
 * Cues are shared, not pack-scoped: a score written for 1914 can underscore
 * another era, and which cue plays when is the pack's business, not the
 * asset's. `provenance` is the audio counterpart of a photograph's archive
 * record — for generated music the questions are which tool, which prompt and
 * which licence, and they are answered here or the cue does not ship.
 */
export const Cue = z.looseObject({
  $comment: z.string().optional(),
  id: Id.describe('cue:<slug>'),
  title: z.string().min(1),
  /** Position in the score, when it has one: A, B, C… */
  letter: z.string().max(2).optional(),
  /** Master file beside the manifest; the extension may be absent. */
  file: z.string().min(1),
  /**
   * cue = stage music, one at a time, crossfaded on a stage change.
   * bed = an overlay that fades in *under* whatever cue is playing.
   * narration = a voice reading a beat or a tour step aloud, played only when
   * the reader asks; the other two duck under it.
   * archival = a historical recording on its own, played from a document card
   * on the same terms as narration.
   */
  role: z.enum(['cue', 'bed', 'narration', 'archival']).default('cue'),
  /** Seconds, from the master; the pipeline fills it and warns on drift. */
  duration: z.number().positive(),
  /** True when the tail joins the head cleanly enough to repeat. */
  loop: z.boolean(),
  /**
   * Trim in dB applied on top of the common loudness target — negative for a
   * bed that must sit under a cue. 0 for stage music.
   */
  mixDb: z.number().min(-24).max(6).optional(),
  /** What the score says it is, for the player and for anyone reading. */
  musical: z
    .looseObject({
      key: z.string().optional(),
      bpm: z.number().positive().optional(),
      notes: z.string().optional(),
    })
    .optional(),
  /** Where the sound came from. Required: generated audio still needs a record. */
  provenance: z.looseObject({
    tool: z.string().min(1).describe('Suno, a performer, a library…'),
    model: z.string().optional(),
    prompt: z.string().optional(),
    voice: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Whose voice is heard, whether it is read or cloned, and on whose consent; required of narration',
      ),
    excludes: z.string().optional(),
    generatedAt: z.string().optional(),
    licence: z.string().min(1),
  }),
  /** The historical recordings heard in it, in order; required of `archival`, and refused on `cue` and `bed`. */
  archivalClips: z.array(ArchivalClip).min(1).optional(),
  /** Rendered wherever the cue is credited. */
  credit: z.string().min(1),
  /** Intended placements — beats, battles, branches. */
  used_by: z.array(Id).optional(),
  notes: z.string().optional(),
});

export type Cue = z.infer<typeof Cue>;
export type ArchivalClip = z.infer<typeof ArchivalClip>;
export type ArchivalSplice = z.infer<typeof ArchivalSplice>;
