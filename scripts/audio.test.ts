/**
 * The audio pipeline's pure parts (sand-1l0.34.1). The transcode itself needs
 * ffmpeg and real files, so it is exercised by running `npm run audio`; what
 * is tested here is everything that decides *what* ffmpeg is asked to do, plus
 * the manifests actually in the tree.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AUDIO_ROOT,
  DERIVED_DIR,
  INDEX_FILE,
  OPUS_KBPS,
  AAC_KBPS,
  TARGET_LUFS,
  NARRATION_LUFS,
  assertArchival,
  carryEncode,
  derivativesIn,
  indexProblems,
  loudnessProblem,
  loudnormFilter,
  selectAwsProfile,
  sourcesFor,
  targetLufsFor,
  unindexedFiles,
  uploadFilters,
  uploadPlan,
  type AudioIndex,
  type AudioIndexEntry,
  type LoudnormMeasurement,
} from './audio-pipeline.js';
import { ArchivalSplice, Cue } from '../src/packs/schema/audio.js';
import { provenanceProblems } from '../src/packs/validate/archival.js';
import { archivalClip } from '../src/packs/validate/archival-fixture.js';

const measured: LoudnormMeasurement = {
  input_i: '-14.38',
  input_tp: '-0.20',
  input_lra: '10.20',
  input_thresh: '-24.60',
  target_offset: '-0.31',
};

const indexOf = (...entries: AudioIndexEntry[]): AudioIndex => ({
  generatedAt: '',
  base: '',
  entries,
});

/** The command itself, in `cwd`. The empty PATH keeps a failure here from reaching the real bucket. */
function runPipeline(cwd: string, args: string[], path = '') {
  const tsx = pathToFileURL(resolve('node_modules/tsx/dist/loader.mjs')).href;
  return spawnSync(
    process.execPath,
    ['--import', tsx, resolve('scripts/audio-pipeline.ts'), ...args],
    { cwd, env: { PATH: path }, encoding: 'utf8', timeout: 25_000 },
  );
}

describe('targetLufsFor', () => {
  it('puts the score at -20 LUFS and a narrating voice 4 dB above it', () => {
    expect(targetLufsFor('cue')).toBe(-20);
    expect(targetLufsFor('bed')).toBe(-20);
    expect(targetLufsFor('narration')).toBe(-16);
    expect(targetLufsFor('archival')).toBe(-16);
  });
});

describe('loudnessProblem', () => {
  it.each(['narration', 'archival'] as const)('holds %s to -16 LUFS whatever its trim', (role) => {
    for (const lufs of [-17.5, -16, -14.5]) expect(loudnessProblem(role, 0, lufs)).toBeUndefined();
    for (const lufs of [-17.6, -14.4, NaN]) expect(loudnessProblem(role, 0, lufs)).toBeTruthy();
    expect(loudnessProblem(role, -8, -24)).toMatch(/-24 LUFS, .* from -16, with mixDb -8/);
    expect(loudnessProblem(role, -1, -17)).toBeUndefined();
  });

  it('holds the score to its target with the trim', () => {
    expect(loudnessProblem('bed', -9, -28.9)).toBeUndefined();
    expect(loudnessProblem('bed', -9, -20)).toMatch(/from -29/);
    expect(loudnessProblem('cue', 0, -22)).toMatch(/from -20/);
  });
});

describe('loudnormFilter', () => {
  it('normalises to the target it is given', () => {
    expect(loudnormFilter(measured, 0, targetLufsFor('cue'))).toMatch(/^loudnorm=I=-20:/);
    expect(loudnormFilter(measured, -9, targetLufsFor('bed'))).toMatch(/^loudnorm=I=-20:/);
    expect(loudnormFilter(measured, 0, NARRATION_LUFS)).toMatch(/^loudnorm=I=-16:/);
  });

  it('feeds the first pass measurements back in, and stays linear', () => {
    const f = loudnormFilter(measured, 0, TARGET_LUFS);
    expect(f).toContain(`I=${TARGET_LUFS}`);
    expect(f).toContain('measured_I=-14.38');
    expect(f).toContain('measured_TP=-0.20');
    expect(f).toContain('measured_LRA=10.20');
    expect(f).toContain('measured_thresh=-24.60');
    expect(f).toContain('offset=-0.31');
    // linear=true is the whole point: match by gain, do not ride the level.
    expect(f).toContain('linear=true');
  });

  it('adds no volume stage when the cue takes no trim', () => {
    expect(loudnormFilter(measured, 0, TARGET_LUFS)).not.toContain('volume=');
  });

  it('appends the trim after loudnorm, so a bed sits under its cue', () => {
    const f = loudnormFilter(measured, -9, TARGET_LUFS);
    expect(f).toMatch(/loudnorm=.*,volume=-9dB$/);
  });
});

describe('sourcesFor', () => {
  it('offers Opus first and AAC as the fallback', () => {
    const s = sourcesFor('forty-days', 'the-clockwork-minute');
    expect(s.map((x) => x.type)).toEqual(['audio/ogg; codecs=opus', 'audio/mp4; codecs=mp4a.40.2']);
    expect(s[0]!.src).toBe(`forty-days/${DERIVED_DIR}/the-clockwork-minute.opus`);
    expect(s[1]!.src).toBe(`forty-days/${DERIVED_DIR}/the-clockwork-minute.m4a`);
    expect(s[0]!.bitrateKbps).toBe(OPUS_KBPS);
    expect(s[1]!.bitrateKbps).toBe(AAC_KBPS);
  });
});

describe('carryEncode', () => {
  const fresh: AudioIndexEntry = {
    id: 'cue:ground',
    dir: 'ground',
    title: 'A new title',
    role: 'cue',
    duration: 10,
    loop: true,
    mixDb: 0,
    sources: [],
    credit: 'c',
    licence: 'l',
    present: false,
  };
  const indexed: AudioIndexEntry = {
    ...fresh,
    title: 'Ground',
    duration: 229.2,
    sources: sourcesFor('ground', 'ground').map((s) => ({ ...s, bytes: 1 })),
    loudness: { inputLufs: -14, outputLufs: -20, targetLufs: -20 },
    present: true,
  };

  it('keeps an encode made on another machine when the master is not here', () => {
    expect(carryEncode(fresh, 'ground', indexed)).toEqual({ ...indexed, title: 'A new title' });
  });

  it('claims nothing for a cue never encoded, or one whose master was renamed', () => {
    expect(carryEncode(fresh, 'ground')).toEqual(fresh);
    expect(carryEncode(fresh, 'ground-2', indexed)).toEqual(fresh);
  });
});

describe('archival clips', () => {
  const cue = Cue.parse({
    id: 'cue:read',
    title: 'Read',
    file: 'read.m4a',
    role: 'narration',
    duration: 60,
    loop: false,
    provenance: { tool: 'Microphone', licence: 'CC BY 4.0' },
    credit: 'c',
    archivalClips: [archivalClip()],
  });

  it('stops the pipeline when one is not cleared, or runs past the recording', () => {
    expect(() => assertArchival(cue)).not.toThrow();
    expect(() => assertArchival({ ...cue, archivalClips: undefined })).not.toThrow();
    expect(() => assertArchival(cue, 20)).toThrow(/cue:read: .*20 s cue/);
    const unclear = [archivalClip({ licence: 'UNVERIFIED' })];
    expect(() => assertArchival({ ...cue, archivalClips: unclear })).toThrow(/licence is flagged/);
  });

  const alone: Cue = {
    ...cue,
    role: 'archival',
    provenance: { ...cue.provenance, licence: 'CC0 1.0' },
  };

  it('holds a recording that stands alone to the rules of its role', () => {
    expect(() => assertArchival(alone)).not.toThrow();
    for (const archivalClips of [undefined, []])
      expect(() => assertArchival({ ...alone, archivalClips })).toThrow(/needs archivalClips/);
    expect(() => assertArchival({ ...alone, provenance: cue.provenance })).toThrow(
      /provenance\.licence "CC BY 4\.0" is not a public-domain/,
    );
    expect(() => assertArchival({ ...alone, loop: true })).toThrow(/must not loop/);
  });

  it.each(['cue', 'bed'] as const)('stops the pipeline on a %s that has one', (role) => {
    expect(() => assertArchival({ ...cue, role })).toThrow(/cannot have archivalClips/);
  });

  it.each([[], ['--check'], ['--upload'], ['--upload-only']])(
    'stops the command itself before it encodes or uploads: %s',
    (...args) => {
      const dir = mkdtempSync(join(tmpdir(), 'audio-'));
      try {
        // Derivatives from an earlier run, and no master: the entry is carried.
        const derived = join(dir, AUDIO_ROOT, 'read', DERIVED_DIR);
        mkdirSync(derived, { recursive: true });
        writeFileSync(join(derived, 'read.opus'), 'x');
        const { archivalClips: _, ...bare } = alone;
        writeFileSync(join(dir, AUDIO_ROOT, 'read/cue.json'), JSON.stringify(bare));
        const { status, stderr } = runPipeline(dir, args);
        expect(stderr).toMatch(/cue:read: an archival cue needs archivalClips/);
        expect(status).toBe(1);
        expect(existsSync(join(dir, INDEX_FILE))).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );

  describe('against the index', () => {
    const entry: AudioIndexEntry = {
      id: cue.id,
      dir: 'read',
      title: cue.title,
      role: 'narration',
      duration: 60,
      loop: false,
      mixDb: 0,
      sources: sourcesFor('read', 'read').map((s) => ({ ...s, bytes: 1 })),
      credit: cue.credit,
      licence: cue.provenance.licence,
      archivalClips: cue.archivalClips,
      loudness: { inputLufs: -20, outputLufs: -16.2, targetLufs: -16 },
      present: true,
    };
    const problems = (over: Partial<AudioIndexEntry> = {}, c: Cue = cue) =>
      indexProblems([{ cue: c, dir: 'read' }], indexOf({ ...entry, ...over }));

    it('accepts an entry that is what the manifest says, encoded or not', () => {
      expect(problems()).toEqual([]);
      expect(problems({ duration: 60.4 })).toEqual([]);
      expect(problems({ sources: [], loudness: undefined, present: false })).toEqual([]);
    });

    it.each<[string, Partial<AudioIndexEntry>, RegExp]>([
      ['role', { role: 'cue' }, /its role/],
      ['licence', { licence: 'CC0 1.0' }, /its licence/],
      ['credit', { credit: 'Somebody else' }, /its credit/],
      ['directory', { dir: 'other' }, /its dir/],
      ['clips', { archivalClips: [archivalClip({ speaker: 'Another' })] }, /its archivalClips/],
      ['clips, having none', { archivalClips: undefined }, /its archivalClips/],
      [
        'take',
        { sources: sourcesFor('read', 'old').map((s) => ({ ...s, bytes: 1 })) },
        /read\.m4a/,
      ],
      ['pair of files', { sources: entry.sources.slice(0, 1) }, /its sources/],
      ['length', { duration: 58 }, /lasts 58 s and the manifest says 60 s/],
      ['target', { loudness: { ...entry.loudness!, targetLufs: -20 } }, /encoded for -20/],
      ['level', { loudness: { ...entry.loudness!, outputLufs: -18 } }, /landed at -18/],
      ['level, unmeasured', { loudness: undefined }, /not measured/],
    ])('refuses one with another %s', (_, over, why) => {
      expect(problems(over)).toEqual([expect.stringMatching(why)]);
    });

    it('refuses a clip that ends after the recording that was indexed', () => {
      expect(problems({ duration: 15 })).toEqual([
        expect.stringContaining('lasts 15 s'),
        expect.stringContaining('12.5-24 s is not a stretch of a 15 s cue'),
      ]);
    });

    it('refuses a voice trimmed out of its range, though it hit the trimmed target', () => {
      const loudness = { inputLufs: -20, outputLufs: -24, targetLufs: -24 };
      expect(problems({ mixDb: -8, loudness }, { ...cue, mixDb: -8 })).toEqual([
        expect.stringMatching(/landed at -24 LUFS/),
      ]);
    });

    it('refuses a cue it does not have, and one with no manifest', () => {
      expect(indexProblems([{ cue, dir: 'read' }])).toEqual(['cue:read is not in it']);
      expect(indexProblems([], indexOf(entry))).toEqual(['cue:read has no cue.json']);
    });

    it('refuses an empty encode, whatever its loudness is said to be', () => {
      const [opus, aac] = entry.sources;
      expect(problems({ sources: [{ ...opus!, bytes: 0 }, aac!] })).toEqual([
        'cue:read: one of its encodes is empty',
      ]);
    });

    it('knows the encodes it measured by name and size', () => {
      const [opus, aac] = entry.sources;
      expect(unindexedFiles([opus!, { ...aac!, bytes: 2 }], indexOf(entry))).toEqual([aac!.src]);
      expect(unindexedFiles([opus!])).toEqual([opus!.src]);
    });

    it.each<[string, Partial<AudioIndexEntry>, string, RegExp]>([
      ['a shorter recording', { duration: 15 }, '--check', /lasts 15 s/],
      ['a shorter recording', { duration: 15 }, '--upload-only', /nothing was uploaded.*\n.*15 s/],
      ['another encode', {}, '--upload-only', /describes another encode of read\/\.derived/],
    ])(
      'stops the command when it describes %s: %s %s',
      (_, over, flag, why) => {
        const dir = mkdtempSync(join(tmpdir(), 'audio-'));
        try {
          const derived = join(dir, AUDIO_ROOT, 'read', DERIVED_DIR);
          mkdirSync(derived, { recursive: true });
          writeFileSync(join(derived, 'read.opus'), 'longer than one byte');
          writeFileSync(join(dir, AUDIO_ROOT, 'read/cue.json'), JSON.stringify(cue));
          writeFileSync(join(dir, INDEX_FILE), JSON.stringify(indexOf({ ...entry, ...over })));
          const { status, stderr } = runPipeline(dir, [flag]);
          expect(stderr).toMatch(why);
          expect(status).toBe(1);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
      30_000,
    );
  });

  describe('with the master here', () => {
    /**
     * ffmpeg, ffprobe and aws in one: an encode is `encoded`, and calls are
     * logged. The nth encode measured is as loud as the nth of `lufs`.
     */
    const toolOf = (seconds: number, lufs: string[]) => `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { basename } = require('node:path');
const tool = basename(process.argv[1]);
const args = process.argv.slice(2);
appendFileSync('calls.log', [tool, ...args].join(' ') + '\\n');
if (tool === 'ffprobe') console.log('{"format":{"duration":"${seconds}"},"streams":[{"channels":1}]}');
if (tool === 'ffmpeg' && args.at(-1) !== '-') writeFileSync(args.at(-1), 'encoded');
const nth = readFileSync('calls.log', 'utf8').split('ebur128').length - 2;
if (tool === 'ffmpeg' && args.some((a) => a.startsWith('ebur128')))
  console.error('t: 1 I: -16.0 LUFS\\nSummary:\\n' + ${JSON.stringify(lufs)}[nth]);
else if (tool === 'ffmpeg')
  console.error('{"input_i":"-20","input_tp":"-3","input_lra":"5","input_thresh":"-30","target_offset":"0"}');
`;
    interface Setup {
      seconds?: number;
      lufs?: string[];
      clip?: Parameters<typeof archivalClip>[0];
    }
    /** `--upload`, with an index that measured two encodes of 7 bytes. */
    const attempt = (
      onDisk: { opus: string; m4a: string },
      { seconds = 60, lufs = ['I: -16.1 LUFS'], clip = {} }: Setup = {},
    ) => {
      const archivalClips = [archivalClip(clip)];
      const dir = mkdtempSync(join(tmpdir(), 'audio-'));
      try {
        const cueDir = join(dir, AUDIO_ROOT, 'read');
        const derived = join(cueDir, DERIVED_DIR);
        const bin = join(dir, 'bin');
        for (const d of [derived, bin]) mkdirSync(d, { recursive: true });
        for (const t of ['ffmpeg', 'ffprobe', 'aws'])
          writeFileSync(join(bin, t), toolOf(seconds, lufs), { mode: 0o755 });
        writeFileSync(join(cueDir, 'cue.json'), JSON.stringify({ ...cue, archivalClips }));
        writeFileSync(join(cueDir, cue.file), 'master');
        // Written last, so nothing but the size says that they have changed.
        writeFileSync(join(derived, 'read.opus'), onDisk.opus);
        writeFileSync(join(derived, 'read.m4a'), onDisk.m4a);
        const sources = sourcesFor('read', 'read').map((s) => ({ ...s, bytes: 7 }));
        const entry: AudioIndexEntry = {
          id: cue.id,
          dir: 'read',
          title: cue.title,
          role: 'narration',
          duration: 60,
          loop: false,
          mixDb: 0,
          sources,
          credit: cue.credit,
          licence: cue.provenance.licence,
          archivalClips,
          loudness: { inputLufs: -20, outputLufs: -16.2, targetLufs: -16 },
          present: true,
        };
        writeFileSync(join(dir, INDEX_FILE), JSON.stringify(indexOf(entry)));
        const { status, stderr } = runPipeline(dir, ['--upload', '--no-invalidate'], bin);
        const index = JSON.parse(readFileSync(join(dir, INDEX_FILE), 'utf8')) as AudioIndex;
        return {
          status,
          stderr,
          entry: index.entries[0]!,
          sources,
          calls: readFileSync(join(dir, 'calls.log'), 'utf8'),
          files: readdirSync(derived).map((f) => readFileSync(join(derived, f), 'utf8')),
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const upload = (...args: Parameters<typeof attempt>) => {
      const result = attempt(...args);
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      return result;
    };

    it.each([
      ['an empty Opus file', { opus: '', m4a: 'encoded' }],
      ['a truncated AAC file', { opus: 'encoded', m4a: 'enc' }],
    ])(
      'encodes and measures again, not uploads, %s',
      (_, onDisk) => {
        const { entry, sources, calls, files } = upload(onDisk);
        expect(files).toEqual(['encoded', 'encoded']);
        expect(entry.sources).toEqual(sources);
        expect(entry.loudness!.outputLufs).toBe(-16.1);
        expect(calls.indexOf('ffmpeg')).toBeLessThan(calls.indexOf('aws s3 sync'));
        expect(calls).toContain('aws s3 sync');
      },
      30_000,
    );

    it('uploads the encodes it measured without making them again', () => {
      const { entry, calls } = upload({ opus: 'encoded', m4a: 'encoded' });
      expect(calls).not.toContain('ffmpeg');
      expect(entry.loudness!.outputLufs).toBe(-16.2);
      expect(calls).toContain('aws s3 sync');
    }, 30_000);

    const encoded = { opus: 'encoded', m4a: 'encoded' };

    it.each([
      ['a cached encode', encoded],
      ['a new one', { opus: '', m4a: '' }],
    ])(
      'refuses a clip past the end of the master, though inside the manifest: %s',
      (_, onDisk) => {
        const clip = { startSec: 59.8, endSec: 60 };
        const { status, stderr, calls } = attempt(onDisk, { seconds: 59.6, clip });
        expect(stderr).toMatch(/59\.8-60 s is not a stretch of a 59\.6 s cue/);
        expect(status).toBe(1);
        expect(calls).not.toMatch(/ffmpeg|aws/);
      },
      30_000,
    );

    it("indexes the master's length, in place of a manifest's that was cached", () => {
      const { entry, calls } = upload(encoded, { seconds: 59.6 });
      expect(entry.duration).toBe(59.6);
      expect(calls).toContain('ffmpeg');
    }, 30_000);

    it.each([
      ['nothing', ['']],
      ['nan', ['I: nan LUFS']],
      ['-inf', ['I: -inf LUFS']],
      ['nan, once its level was corrected', ['I: -20.0 LUFS', 'I: nan LUFS']],
    ])(
      'keeps and uploads no encode whose loudness is measured as %s',
      (_, lufs) => {
        const { status, stderr, calls, files, entry } = attempt({ opus: '', m4a: '' }, { lufs });
        expect(stderr).toMatch(/cue:read: could not measure the loudness/);
        expect(status).toBe(1);
        expect(files).toEqual([]);
        expect(calls.split('ebur128')).toHaveLength(lufs.length + 1);
        expect(calls).not.toContain('aws');
        // The index is left as it was, not given the loudness of the master.
        expect(entry.loudness!.outputLufs).toBe(-16.2);
      },
      30_000,
    );
  });

  it('are cleared in every era that lists some to splice', () => {
    for (const era of readdirSync('content/eras')) {
      const file = join('content/eras', era, 'archival-audio.json');
      if (!existsSync(file)) continue;
      const splices = ArchivalSplice.array().parse(JSON.parse(readFileSync(file, 'utf8')));
      expect(splices.flatMap(provenanceProblems), file).toEqual([]);
    }
  });
});

describe('uploading', () => {
  const cues = [
    { dir: 'forty-days', file: 'forty-days.wav' },
    { dir: 'narration-x', file: 'narration-x-0123abcd.m4a' },
  ];
  const current = [
    'forty-days/.derived/forty-days.m4a',
    'forty-days/.derived/forty-days.opus',
    'narration-x/.derived/narration-x-0123abcd.opus',
  ];

  it('sends the take each manifest names, and passes over earlier ones', () => {
    const earlier = 'narration-x/.derived/narration-x-89abcdef.opus';
    expect(uploadPlan([...current, earlier], cues)).toEqual({
      upload: current,
      superseded: [earlier],
    });
  });

  it.each([
    'deleted-speech/.derived/deleted-speech.opus',
    'deleted-speech/.derived/deleted-speech-0123abcd.m4a',
    'narration-x/.derived/some-speech.opus',
    'narration-x/part/.derived/part-0123abcd.opus',
    '.derived/loose.opus',
  ])('refuses all of it when no manifest accounts for %s', (path) => {
    expect(() => uploadPlan([...current, path], cues)).toThrow(`accounts for ${path}`);
  });

  it('names each file, so that nothing else can match', () => {
    expect(uploadFilters([current[0]!, 'a/.derived/a [take ?*].opus'])).toEqual([
      '--exclude',
      '*',
      '--include',
      current[0],
      '--include',
      'a/.derived/a [[]take [?][*]].opus',
    ]);
  });

  it('finds derivatives at any depth, and never a master, which can be an .m4a too', () => {
    const root = mkdtempSync(join(tmpdir(), 'audio-'));
    try {
      for (const f of [
        'a/a.m4a',
        'a/.derived/a.m4a',
        'a/.derived/.a.tmp.m4a',
        'b/c/.derived/c.opus',
      ]) {
        mkdirSync(join(root, f, '..'), { recursive: true });
        writeFileSync(join(root, f), 'x');
      }
      expect(derivativesIn(root)).toEqual(['a/.derived/a.m4a', 'b/c/.derived/c.opus']);
      expect(derivativesIn(join(root, 'none'))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['--upload', '--upload-only'])(
    'stops %s before AWS when a recording has lost its manifest',
    (flag) => {
      const dir = mkdtempSync(join(tmpdir(), 'audio-'));
      try {
        const derived = join(dir, AUDIO_ROOT, 'speech', DERIVED_DIR);
        mkdirSync(derived, { recursive: true });
        writeFileSync(join(derived, 'speech.opus'), 'x');
        // An `aws` that leaves a mark if anything calls it.
        const bin = join(dir, 'bin');
        mkdirSync(bin);
        writeFileSync(join(bin, 'aws'), `#!/bin/sh\n: > '${join(dir, 'called')}'\n`, {
          mode: 0o755,
        });
        const { status, stderr } = runPipeline(dir, [flag], bin);
        expect(stderr).toMatch(/no cue\.json accounts for speech\/\.derived\/speech\.opus/);
        expect(status).toBe(1);
        expect(existsSync(join(dir, 'called'))).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});

describe('selectAwsProfile', () => {
  it('honours an explicit AWS_PROFILE override first', () => {
    expect(selectAwsProfile('custom-profile', ['sandtable-deployer', 'default'])).toBe(
      'custom-profile',
    );
  });

  it('prefers sandtable-deployer when configured, else falls back to default or ambient credentials', () => {
    expect(selectAwsProfile(undefined, ['default', 'sandtable-deployer'])).toBe(
      'sandtable-deployer',
    );
    expect(selectAwsProfile(undefined, ['default'])).toBe('default');
    expect(selectAwsProfile(undefined, [])).toBeUndefined();
  });
});

describe('the cues in the tree', () => {
  const dirs = existsSync(AUDIO_ROOT)
    ? readdirSync(AUDIO_ROOT, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    : [];

  it('has at least one cue', () => {
    expect(dirs.length).toBeGreaterThan(0);
  });

  it.each(dirs)('%s parses against the Cue schema and carries provenance', (dir) => {
    const raw = JSON.parse(readFileSync(join(AUDIO_ROOT, dir, 'cue.json'), 'utf8'));
    const c = Cue.parse(raw);
    expect(c.provenance.licence.length).toBeGreaterThan(0);
    expect(c.provenance.tool.length).toBeGreaterThan(0);
    // A generated cue that cannot be regenerated is not documented.
    if (/suno|udio|generated|ai/i.test(c.provenance.tool)) {
      expect(c.provenance.prompt, `${c.id} needs its prompt`).toBeTruthy();
    }
    expect(c.provenance.licence).not.toMatch(/\b(TODO|TBD|UNKNOWN|HOLD)\b/i);
    expect(() => assertArchival(c)).not.toThrow();
  });

  it('gives every cue a unique id', () => {
    const ids = dirs.map(
      (d) => Cue.parse(JSON.parse(readFileSync(join(AUDIO_ROOT, d, 'cue.json'), 'utf8'))).id,
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has an index that answers for every manifest', () => {
    if (!existsSync(INDEX_FILE)) return;
    const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8')) as AudioIndex;
    expect(index.base).toBe('/assets/audio/');
    const cues = dirs.map((dir) => ({
      dir,
      cue: Cue.parse(JSON.parse(readFileSync(join(AUDIO_ROOT, dir, 'cue.json'), 'utf8'))),
    }));
    // Loudness included: whatever came in, everything leaves at its role's.
    expect(indexProblems(cues, index)).toEqual([]);
  });

  it('plays every recording an era lists in the reading of its beat', () => {
    const eras = 'content/eras';
    const cues = new Map(
      dirs.map((d) => {
        const c = Cue.parse(JSON.parse(readFileSync(join(AUDIO_ROOT, d, 'cue.json'), 'utf8')));
        return [c.id, c] as const;
      }),
    );
    const splices = readdirSync(eras).flatMap((era) => {
      const file = join(eras, era, 'archival-audio.json');
      return existsSync(file)
        ? ArchivalSplice.array().parse(JSON.parse(readFileSync(file, 'utf8')))
        : [];
    });
    expect(splices.length).toBeGreaterThan(0);
    for (const s of splices) {
      const reading = [...cues.values()].find(
        (c) => c.role === 'narration' && c.used_by?.includes(s.beatId),
      );
      const heard = reading?.archivalClips?.find((c) => c.id === s.id);
      expect(heard, `${s.id} is not in the narration of ${s.beatId}`).toMatchObject({
        title: s.title,
        speaker: s.speaker,
        date: s.date,
        archiveUrl: s.archiveUrl,
        licence: s.licence,
        transcript: s.transcript,
      });
      // The part heard is the part listed, whose transcript this is.
      if (s.trimDurationSec !== undefined) {
        expect(heard!.endSec - heard!.startSec).toBeCloseTo(s.trimDurationSec, 1);
      }
      // English, or with it.
      expect(s.language === 'en' || Boolean(s.translation), s.id).toBe(true);
    }
  });
});
