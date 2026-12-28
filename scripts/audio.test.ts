/**
 * The audio pipeline's pure parts (sand-1l0.34.1). The transcode itself needs
 * ffmpeg and real files, so it is exercised by running `npm run audio`; what
 * is tested here is everything that decides *what* ffmpeg is asked to do, plus
 * the manifests actually in the tree.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  AUDIO_ROOT,
  DERIVED_DIR,
  INDEX_FILE,
  OPUS_KBPS,
  AAC_KBPS,
  TARGET_LUFS,
  NARRATION_LUFS,
  UPLOAD_FILTERS,
  carryEncode,
  loudnormFilter,
  selectAwsProfile,
  sourcesFor,
  targetLufsFor,
  type AudioIndexEntry,
  type LoudnormMeasurement,
} from './audio-pipeline.js';
import { Cue } from '../src/packs/schema/index.js';

const measured: LoudnormMeasurement = {
  input_i: '-14.38',
  input_tp: '-0.20',
  input_lra: '10.20',
  input_thresh: '-24.60',
  target_offset: '-0.31',
};

describe('targetLufsFor', () => {
  it('puts the score at -20 LUFS and a narrating voice 4 dB above it', () => {
    expect(targetLufsFor('cue')).toBe(-20);
    expect(targetLufsFor('bed')).toBe(-20);
    expect(targetLufsFor('narration')).toBe(-16);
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

describe('UPLOAD_FILTERS', () => {
  it('uploads derivatives only, since a narration master can be an .m4a too', () => {
    const included = UPLOAD_FILTERS.filter((_, i) => UPLOAD_FILTERS[i - 1] === '--include');
    expect(included).toEqual([`*/${DERIVED_DIR}/*.opus`, `*/${DERIVED_DIR}/*.m4a`]);
  });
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
  });

  it('gives every cue a unique id', () => {
    const ids = dirs.map(
      (d) => Cue.parse(JSON.parse(readFileSync(join(AUDIO_ROOT, d, 'cue.json'), 'utf8'))).id,
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has an index covering every manifest', () => {
    if (!existsSync(INDEX_FILE)) return;
    const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8')) as {
      base: string;
      entries: { id: string; loudness?: { outputLufs: number; targetLufs: number } }[];
    };
    expect(index.base).toBe('/assets/audio/');
    for (const dir of dirs) {
      const c = Cue.parse(JSON.parse(readFileSync(join(AUDIO_ROOT, dir, 'cue.json'), 'utf8')));
      expect(
        index.entries.some((e) => e.id === c.id),
        `${c.id} missing from index`,
      ).toBe(true);
      const e = index.entries.find((x) => x.id === c.id);
      if (e?.loudness) expect(e.loudness.targetLufs).toBe(targetLufsFor(c.role) + (c.mixDb ?? 0));
    }
    // Whatever came in, everything should leave at its role's loudness.
    for (const e of index.entries) {
      if (!e.loudness) continue;
      expect(Math.abs(e.loudness.outputLufs - e.loudness.targetLufs)).toBeLessThanOrEqual(1.5);
    }
  });
});
