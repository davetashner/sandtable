import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { branchNameFor, commitMessageFor, parseArgs, stagePathsFor } from './narration-publish.js';

describe('narration-publish', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('parses required flags, repeated --chapter, and boolean switches', () => {
    expect(
      parseArgs([
        '--era',
        '1941-pearl-harbor',
        '--from',
        '/tmp/project',
        '--chapter',
        'ch01',
        '--chapter',
        'ch03',
        '--push',
        '--no-upload',
      ]),
    ).toEqual({
      era: '1941-pearl-harbor',
      from: '/tmp/project',
      chapters: ['ch01', 'ch03'],
      push: true,
      upload: false,
    });
  });

  it('throws usage when --era or --from is missing', () => {
    expect(() => parseArgs(['--era', '1941-pearl-harbor'])).toThrow(/usage:/);
    expect(() => parseArgs(['--from', '/tmp/project'])).toThrow(/usage:/);
  });

  it('builds a stable per-era publish branch name', () => {
    expect(branchNameFor('1941-pearl-harbor')).toBe('publish/narration-1941-pearl-harbor');
    expect(branchNameFor('1914 schlieffen/marne')).toBe('publish/narration-1914-schlieffen-marne');
  });

  it('formats single, multi-chapter, and full-era commit messages', () => {
    expect(commitMessageFor('1941-pearl-harbor', ['ch03'])).toBe(
      'Publish 1941-pearl-harbor ch03 narration',
    );
    expect(commitMessageFor('1941-pearl-harbor', ['ch01', 'ch03'])).toBe(
      'Publish 1941-pearl-harbor (ch01, ch03) narration',
    );
    expect(commitMessageFor('1941-pearl-harbor', [])).toBe('Publish 1941-pearl-harbor narration');
  });

  it('stages only audio manifests, era beats, and optional score.json', () => {
    const root = mkdtempSync(join(tmpdir(), 'sandtable-pub-'));
    dirs.push(root);
    mkdirSync(join(root, 'content/shared/audio/cue-a'), { recursive: true });
    mkdirSync(join(root, 'content/shared/audio/empty-dir'), { recursive: true });
    mkdirSync(join(root, 'content/eras/1941-pearl-harbor/beats'), { recursive: true });
    writeFileSync(join(root, 'content/shared/audio/cue-a/cue.json'), '{}');
    writeFileSync(join(root, 'content/eras/1941-pearl-harbor/score.json'), '[]');

    expect(stagePathsFor('1941-pearl-harbor', root)).toEqual([
      'content/shared/audio/index.json',
      'content/eras/1941-pearl-harbor/beats',
      'content/eras/1941-pearl-harbor/score.json',
      'content/shared/audio/cue-a/cue.json',
    ]);
  });
});
