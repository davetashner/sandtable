// @vitest-environment node
/** Section 4 of `check-content.sh`, on archival clips (`sand-4ft.9`). */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { archivalClip } from '../src/packs/validate/archival-fixture.js';

const root = mkdtempSync(join(tmpdir(), 'sandtable-check-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** What the script says of these clips, in a cue and as an era's splices. */
function complaints(clips: object[], role = 'narration'): { cue: string[]; era: string[] } {
  const cue = join(root, 'content/shared/audio/read');
  const era = join(root, 'content/eras/1914-test');
  for (const dir of [cue, era]) mkdirSync(dir, { recursive: true });
  const provenance = { tool: 'Microphone', voice: 'A reader', licence: 'CC BY 4.0' };
  const manifest = { id: 'cue:read', title: 'R', file: 'r', role, duration: 60, loop: false };
  writeFileSync(
    join(cue, 'cue.json'),
    JSON.stringify({ ...manifest, credit: 'c', provenance, archivalClips: clips }),
  );
  writeFileSync(join(era, 'archival-audio.json'), JSON.stringify(clips));
  const { stdout } = spawnSync('bash', [resolve('scripts/check-content.sh')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 20_000,
  });
  expect(stdout).toContain('5) no tracked audio binaries');
  const of = (file: string) =>
    stdout.split('\n').flatMap((l) => (l.includes(`${file}: `) ? [l.split(`${file}: `)[1]!] : []));
  return { cue: of('cue.json'), era: of('archival-audio.json') };
}

describe('check-content.sh on archival clips', () => {
  it('passes one with its provenance', () => {
    expect(complaints([archivalClip()])).toEqual({ cue: [], era: [] });
  });

  it('refuses missing fields, a placeholder licence and a plain http address', () => {
    const { source: _, ...rest } = archivalClip({
      transcript: ' ',
      licence: 'tbd',
      archiveUrl: 'http://archive.example.org/x',
    });
    const expected = [
      'missing .source',
      'missing .transcript',
      '.archiveUrl is not an https:// address',
      '.licence is a placeholder',
    ].map((m) => `archival clip test-speech: ${m}`);
    expect(complaints([rest])).toEqual({ cue: expected, era: expected });
  });

  it('refuses a placeholder in any field, and takes the same words in earnest', () => {
    const flagged = { speaker: 'unknown', title: 'TBD', transcript: '[todo]', translation: 'TODO' };
    const expected = Object.keys(flagged).map(
      (field) => `archival clip test-speech: .${field} is a placeholder`,
    );
    expect(complaints([archivalClip(flagged)])).toEqual({ cue: expected, era: expected });
    const meant = { title: 'The Unknown Warrior', transcript: 'Мы: we hold the line.' };
    expect(complaints([archivalClip(meant)])).toEqual({ cue: [], era: [] });
  });

  it.each([
    ['speaker', 'TBD_speaker'],
    ['title', 'Speech, date tbd'],
    ['transcript', 'Transcript unverified'],
  ])('refuses the %s %j', (field, value) => {
    const expected = [`archival clip test-speech: .${field} is a placeholder`];
    expect(complaints([archivalClip({ [field]: value })])).toEqual({
      cue: expected,
      era: expected,
    });
  });

  it('refuses a stretch the cue does not have, and an archival cue with no clips', () => {
    const { cue, era } = complaints([archivalClip({ endSec: 61 })]);
    expect(cue).toEqual([expect.stringContaining('not a stretch of the cue')]);
    expect(era).toEqual([]);
    expect(complaints([], 'archival').cue).toEqual(['an archival cue needs .archivalClips']);
  });

  it.each(['cue', 'bed'])('refuses them on a %s, which shows no attribution', (role) => {
    expect(complaints([archivalClip()], role).cue).toEqual([
      '.archivalClips is only for narration and archival cues',
    ]);
  });
});

describe('check-content.sh on media image-review metadata (sand-y0u.7)', () => {
  function mediaComplaints(manifest: object): string[] {
    const mediaRoot = mkdtempSync(join(tmpdir(), 'sandtable-media-check-'));
    try {
      const dir = join(mediaRoot, 'content/shared/media/scenes/test');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'media.json'), JSON.stringify(manifest));
      const { stdout } = spawnSync('bash', [resolve('scripts/check-content.sh')], {
        cwd: mediaRoot,
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(stdout).toContain('3) no tracked image binaries');
      return stdout
        .split('\n')
        .flatMap((l) => (l.includes('media.json: ') ? [l.split('media.json: ')[1]!] : []));
    } finally {
      rmSync(mediaRoot, { recursive: true, force: true });
    }
  }

  const baseMedia = {
    id: 'media:scene/test/photo',
    file: 'photo.jpg',
    width: 800,
    height: 600,
    colorized: false,
    original: { licence: 'public domain', archive_url: 'https://example.org/item' },
    colorization: { status: 'not colorized' },
    content_policy: 'ok',
    caption: 'A period photograph.',
    credit: 'Archive; public domain.',
  };

  const okChecks = {
    caption: 'high',
    date: 'high',
    identification: 'high',
    provenance: 'high',
    colorization: 'not_applicable',
  };

  it('passes a reviewed manifest with matching confidence and checks', () => {
    expect(
      mediaComplaints({
        ...baseMedia,
        confidence: 'high',
        review: { reviewedOn: '2026-12-30', frameChecked: true, checks: okChecks },
      }),
    ).toEqual([]);
  });

  it('refuses invalid confidence, missing caveat notes, and contradicting checks', () => {
    expect(mediaComplaints({ ...baseMedia, confidence: 'certain' })).toEqual([
      'invalid .confidence (expected high, medium, low, or contested)',
    ]);
    expect(
      mediaComplaints({
        ...baseMedia,
        confidence: 'low',
        review: {
          reviewedOn: '2026-12-30',
          frameChecked: true,
          checks: { ...okChecks, provenance: 'low' },
        },
      }),
    ).toEqual([
      'low or contested confidence requires .review.notes or .notes explaining the caveat',
    ]);
    expect(
      mediaComplaints({
        ...baseMedia,
        colorized: true,
        caption: 'A colorized photograph.',
        confidence: 'high',
        review: {
          reviewedOn: '2026-12-30',
          frameChecked: true,
          checks: { ...okChecks, date: 'contested' },
        },
      }),
    ).toEqual([
      'colorized=true cannot have review.checks.colorization="not_applicable"',
      'confidence cannot be "high" when a review check is "low" or "contested"',
    ]);
  });
});
