import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { Media as MediaT } from '../src/packs/schema/index.js';
import {
  assertSafeIndexFile,
  assetPathsForEntry,
  AWS_PROFILE_TIMEOUT_MS,
  AWS_UPLOAD_TIMEOUT_MS,
  buildOne,
  carryOver,
  caseInsensitiveExtensionGlob,
  checkMediaIndex,
  derive,
  DERIVED_DIR,
  INDEX_FILE,
  pruneStaleDerived,
  readIndex,
  resolveAwsProfile,
  resolvePublishedEntry,
  resolveSafeSourceFile,
  runPipeline,
  selectAwsProfile,
  syncMediaToS3,
  verifyPublishedMedia,
  walkManifests,
  writeIndexFile,
  type MediaIndex,
  type MediaIndexEntry,
} from './media-pipeline.js';

const entry = (over: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
  id: 'media:scene/a/b',
  dir: 'scenes/a',
  original: { src: 'scenes/a/b.jpg', width: 740, height: 610, type: 'image/jpeg' },
  variants: [],
  width: 740,
  height: 610,
  caption: 'New caption.',
  credit: 'Credit.',
  licence: 'public domain',
  colorized: false,
  present: false,
  ...over,
});
const variants: MediaIndexEntry['variants'] = [
  { src: 'scenes/a/.derived/b.w320.webp', width: 320, height: 264, type: 'image/webp' },
];

const unalteredVariants: MediaIndexEntry['variants'] = [
  { src: 'scenes/a/.derived/raw.w320.webp', width: 320, height: 264, type: 'image/webp' },
];

describe('carryOver', () => {
  it('keeps the derivatives of an image not staged on this machine, with the new metadata', () => {
    const previous = entry({ caption: 'Old caption.', present: true, variants });
    expect(carryOver(entry(), previous)).toEqual(entry({ present: true, variants }));
  });

  it('does not vouch for a new image, a renamed file, changed dimensions, or one never built', () => {
    const renamed = entry({
      present: true,
      variants,
      original: { src: 'scenes/a/old.jpg', width: 740, height: 610, type: 'image/jpeg' },
    });
    const resized = entry({
      present: true,
      variants,
      original: { src: 'scenes/a/b.jpg', width: 800, height: 610, type: 'image/jpeg' },
    });
    for (const previous of [undefined, renamed, resized, entry()])
      expect(carryOver(entry(), previous)).toEqual(entry());
  });

  it('prefers a fresh build', () => {
    const built = entry({ present: true, variants });
    expect(carryOver(built, entry({ present: true }))).toBe(built);
  });

  it('carries over unaltered variants only when original.file still matches', () => {
    const previous = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
      unalteredSrc: 'scenes/a/raw.jpg',
    });
    expect(carryOver(entry(), previous, 'raw.jpg')).toEqual(
      entry({
        present: true,
        variants,
        unaltered: unalteredVariants,
        unalteredSrc: 'scenes/a/raw.jpg',
      }),
    );
  });

  it('supports legacy previous entries without unalteredSrc when variant stems match original.file', () => {
    const previous = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
    });
    expect(carryOver(entry(), previous, 'raw.jpg')).toEqual(
      entry({
        present: true,
        variants,
        unaltered: unalteredVariants,
        unalteredSrc: 'scenes/a/raw.jpg',
      }),
    );
  });

  it('drops stale unaltered variants when original.file is removed, renamed, or changes extension', () => {
    const previous = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
      unalteredSrc: 'scenes/a/raw.jpg',
    });
    expect(carryOver(entry(), previous, undefined)).toEqual(entry({ present: true, variants }));
    expect(carryOver(entry(), previous, 'raw-v2.jpg')).toEqual(entry({ present: true, variants }));
    expect(carryOver(entry(), previous, 'raw.png')).toEqual(entry({ present: true, variants }));

    const legacyPrevious = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
    });
    expect(carryOver(entry(), legacyPrevious, undefined)).toEqual(
      entry({ present: true, variants }),
    );
    expect(carryOver(entry(), legacyPrevious, 'raw-v2.jpg')).toEqual(
      entry({ present: true, variants }),
    );
  });

  it('keeps freshly derived unaltered variants instead of overwriting them with previous ones', () => {
    const freshUnaltered: MediaIndexEntry['variants'] = [
      { src: 'scenes/a/.derived/raw-v2.w320.webp', width: 320, height: 264, type: 'image/webp' },
    ];
    const previous = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
      unalteredSrc: 'scenes/a/raw.jpg',
    });
    const built = entry({
      present: false,
      unaltered: freshUnaltered,
      unalteredSrc: 'scenes/a/raw-v2.jpg',
    });
    expect(carryOver(built, previous, 'raw-v2.jpg')).toEqual(
      entry({
        present: true,
        variants,
        unaltered: freshUnaltered,
        unalteredSrc: 'scenes/a/raw-v2.jpg',
      }),
    );
  });

  it('carries over matching unaltered variants when only the primary binary is rebuilt locally, and drops them if original.file changed', () => {
    const previous = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
      unalteredSrc: 'scenes/a/raw.jpg',
    });
    const rebuiltPrimary = entry({ present: true, variants });
    expect(carryOver(rebuiltPrimary, previous, 'raw.jpg')).toEqual(
      entry({
        present: true,
        variants,
        unaltered: unalteredVariants,
        unalteredSrc: 'scenes/a/raw.jpg',
      }),
    );
    expect(carryOver(rebuiltPrimary, previous, 'raw-v2.jpg')).toBe(rebuiltPrimary);
    expect(carryOver(rebuiltPrimary, previous, undefined)).toBe(rebuiltPrimary);
  });
});

describe('pruneStaleDerived', () => {
  it('removes derived variants for dropped stems and obsolete widths while keeping current ones', () => {
    const mediaDir = mkdtempSync(join(tmpdir(), 'sandtable-media-prune-'));
    const dir = join(mediaDir, DERIVED_DIR);
    mkdirSync(dir);
    try {
      for (const name of [
        'photo.w320.webp',
        'photo.w640.webp',
        'photo.w1024.webp',
        'old-raw.w320.webp',
        'raw.w320.webp',
        'notes.txt',
      ]) {
        writeFileSync(join(dir, name), '');
      }
      pruneStaleDerived(
        dir,
        new Set(['photo', 'raw']),
        new Map([['photo', new Set(['photo.w320.webp', 'photo.w640.webp'])]]),
        mediaDir,
      );
      expect(readdirSync(dir).sort()).toEqual([
        'notes.txt',
        'photo.w320.webp',
        'photo.w640.webp',
        'raw.w320.webp',
      ]);
    } finally {
      rmSync(mediaDir, { recursive: true, force: true });
    }
  });

  it('rejects a symlinked .derived directory and leaves files in its target untouched', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-symlink-'));
    const mediaDir = join(sandbox, 'media-item');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(mediaDir);
    mkdirSync(outsideDir);
    const victimA = join(outsideDir, 'old-raw.w320.webp');
    const victimB = join(outsideDir, 'photo.w1024.webp');
    writeFileSync(victimA, 'keep-a');
    writeFileSync(victimB, 'keep-b');
    const derivedLink = join(mediaDir, DERIVED_DIR);
    symlinkSync(outsideDir, derivedLink, 'dir');

    try {
      expect(() =>
        pruneStaleDerived(
          derivedLink,
          new Set(['photo']),
          new Map([['photo', new Set(['photo.w320.webp'])]]),
          mediaDir,
        ),
      ).toThrow(/symlinked output directory/i);

      // Even without passing mediaDir, a symlinked output dir must be rejected
      expect(() => pruneStaleDerived(derivedLink, new Set(['photo']))).toThrow(
        /symlinked output directory/i,
      );

      expect(existsSync(victimA)).toBe(true);
      expect(existsSync(victimB)).toBe(true);
      expect(readdirSync(outsideDir).sort()).toEqual(['old-raw.w320.webp', 'photo.w1024.webp']);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects a dangling symlinked .derived directory instead of ignoring it', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-dangling-'));
    const mediaDir = join(sandbox, 'media-item');
    mkdirSync(mediaDir);
    const derivedLink = join(mediaDir, DERIVED_DIR);
    symlinkSync(join(sandbox, 'missing-target'), derivedLink, 'dir');

    try {
      expect(() => pruneStaleDerived(derivedLink, new Set(['photo']), undefined, mediaDir)).toThrow(
        /symlinked output directory/i,
      );
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('enforces containment within mediaDir and preserves matching files outside it', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-contain-'));
    const mediaDir = join(sandbox, 'media-item');
    const siblingDerived = join(sandbox, 'sibling', DERIVED_DIR);
    mkdirSync(mediaDir);
    mkdirSync(siblingDerived, { recursive: true });
    const outsideVictim = join(siblingDerived, 'stale.w320.webp');
    writeFileSync(outsideVictim, 'keep-outside');

    try {
      expect(() =>
        pruneStaleDerived(siblingDerived, new Set(['photo']), undefined, mediaDir),
      ).toThrow(/outside media directory/i);
      expect(existsSync(outsideVictim)).toBe(true);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses symlinked files inside .derived and keeps external targets intact', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-filelink-'));
    const mediaDir = join(sandbox, 'media-item');
    const derivedDir = join(mediaDir, DERIVED_DIR);
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(derivedDir, { recursive: true });
    mkdirSync(outsideDir);
    const outsideTarget = join(outsideDir, 'precious.w320.webp');
    writeFileSync(outsideTarget, 'precious');
    symlinkSync(outsideTarget, join(derivedDir, 'stale.w320.webp'), 'file');

    try {
      expect(() => pruneStaleDerived(derivedDir, new Set(['photo']), undefined, mediaDir)).toThrow(
        /symlinked derived file/i,
      );
      expect(existsSync(outsideTarget)).toBe(true);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe('derive', () => {
  async function writeTestPng(filePath: string, width = 700, height = 400): Promise<void> {
    await sharp({
      create: { width, height, channels: 3, background: { r: 120, g: 96, b: 64 } },
    })
      .png()
      .toFile(filePath);
  }

  it('atomically replaces symlinked current variants without writing outside the media directory', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-derive-link-'));
    const mediaDir = join(sandbox, 'scenes', 'test');
    const derivedDir = join(mediaDir, DERIVED_DIR);
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(derivedDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const sourceFile = join(mediaDir, 'photo.png');
    await writeTestPng(sourceFile, 700, 400);

    const externalTarget = join(outsideDir, 'protected.txt');
    writeFileSync(externalTarget, 'DO-NOT-OVERWRITE');
    const danglingExternalTarget = join(outsideDir, 'must-not-be-created.webp');

    const w320Out = join(derivedDir, 'photo.w320.webp');
    const w640Out = join(derivedDir, 'photo.w640.webp');
    symlinkSync(externalTarget, w320Out, 'file');
    symlinkSync(danglingExternalTarget, w640Out, 'file');

    try {
      const result = await derive(sourceFile, mediaDir, 'scenes/test');
      expect(result.stem).toBe('photo');
      expect([...result.written].sort()).toEqual(['photo.w320.webp', 'photo.w640.webp']);
      expect(result.variants.map((v) => v.width)).toEqual([320, 640]);

      // External targets must never be overwritten or created
      expect(readFileSync(externalTarget, 'utf8')).toBe('DO-NOT-OVERWRITE');
      expect(existsSync(danglingExternalTarget)).toBe(false);

      // Both destinations are now real WebP files, not symlinks, with no stray temp files
      for (const outPath of [w320Out, w640Out]) {
        const st = lstatSync(outPath);
        expect(st.isSymbolicLink()).toBe(false);
        expect(st.isFile()).toBe(true);
        const meta = await sharp(outPath).metadata();
        expect(meta.format).toBe('webp');
      }
      expect(readdirSync(derivedDir).sort()).toEqual(['photo.w320.webp', 'photo.w640.webp']);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses a symlinked .derived directory and leaves external targets untouched', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-derive-dirlink-'));
    const mediaDir = join(sandbox, 'scenes', 'test');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(mediaDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const sourceFile = join(mediaDir, 'photo.png');
    await writeTestPng(sourceFile, 400, 300);
    symlinkSync(outsideDir, join(mediaDir, DERIVED_DIR), 'dir');

    try {
      await expect(derive(sourceFile, mediaDir, 'scenes/test')).rejects.toThrow(
        /symlinked output directory/i,
      );
      expect(readdirSync(outsideDir)).toEqual([]);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('cleans up temporary files if atomic replacement fails', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-derive-cleanup-'));
    const mediaDir = join(sandbox, 'scenes', 'test');
    const derivedDir = join(mediaDir, DERIVED_DIR);
    mkdirSync(join(derivedDir, 'photo.w320.webp'), { recursive: true });
    const sourceFile = join(mediaDir, 'photo.png');
    await writeTestPng(sourceFile, 400, 300);

    try {
      await expect(derive(sourceFile, mediaDir, 'scenes/test')).rejects.toThrow();
      expect(readdirSync(derivedDir)).toEqual(['photo.w320.webp']);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects symlinked and escaping source files before creating any derivatives', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-derive-src-'));
    const mediaDir = join(sandbox, 'scenes', 'test');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(mediaDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const outsidePhoto = join(outsideDir, 'secret.png');
    await writeTestPng(outsidePhoto, 400, 300);
    const symlinkedSource = join(mediaDir, 'linked.png');
    symlinkSync(outsidePhoto, symlinkedSource, 'file');

    try {
      await expect(derive(symlinkedSource, mediaDir, 'scenes/test')).rejects.toThrow(
        /symlinked source file/i,
      );
      await expect(derive(outsidePhoto, mediaDir, 'scenes/test')).rejects.toThrow(
        /escapes media directory/i,
      );
      await expect(
        derive(join(mediaDir, '..', '..', 'outside', 'secret.png'), mediaDir, 'scenes/test'),
      ).rejects.toThrow(/escapes media directory/i);
      expect(existsSync(join(mediaDir, DERIVED_DIR))).toBe(false);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe('manifest source path & walkManifests symlink safeguards', () => {
  const writeManifest = (dir: string, over: Record<string, unknown> = {}) => {
    const manifestPath = join(dir, 'media.json');
    const doc = {
      id: 'media:scene/test/photo',
      file: 'photo.png',
      width: 400,
      height: 300,
      colorized: false,
      original: {
        licence: 'public domain',
      },
      content_policy: 'ok',
      caption: 'Test scene.',
      credit: 'Credit.',
      ...over,
    };
    writeFileSync(manifestPath, JSON.stringify(doc, null, 2));
    return manifestPath;
  };

  async function writeTestPng(filePath: string): Promise<void> {
    await sharp({
      create: { width: 400, height: 300, channels: 3, background: { r: 80, g: 90, b: 100 } },
    })
      .png()
      .toFile(filePath);
  }

  it('rejects escaping manifest file and original.file paths even when missing on disk', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-escape-'));
    const mediaRoot = join(sandbox, 'media');
    const mediaDir = join(mediaRoot, 'scenes', 'test');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(mediaDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const outsidePng = join(outsideDir, 'secret.png');
    await writeTestPng(outsidePng);

    try {
      for (const badPath of [
        '../secret.png',
        '../../outside/secret.png',
        outsidePng,
        'sub/photo.png',
        '..\\secret.png',
      ]) {
        expect(() => resolveSafeSourceFile(mediaDir, badPath, 'file')).toThrow(
          /plain filename inside the media directory/i,
        );
        const mp = writeManifest(mediaDir, { file: badPath });
        await expect(buildOne(mp, { derive: true, mediaRoot })).rejects.toThrow(
          /plain filename inside the media directory/i,
        );
        await expect(buildOne(mp, { derive: false, mediaRoot })).rejects.toThrow(
          /plain filename inside the media directory/i,
        );
      }

      const mpOrig = writeManifest(mediaDir, {
        file: 'photo.png',
        original: { licence: 'public domain', file: '../secret.png' },
      });
      await expect(buildOne(mpOrig, { derive: true, mediaRoot })).rejects.toThrow(
        /original\.file.*plain filename/i,
      );
      expect(existsSync(join(mediaDir, DERIVED_DIR))).toBe(false);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects symlinked (live and dangling) manifest file and original.file sources before processing', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-src-link-'));
    const mediaRoot = join(sandbox, 'media');
    const mediaDir = join(mediaRoot, 'scenes', 'test');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(mediaDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const outsidePng = join(outsideDir, 'secret.png');
    await writeTestPng(outsidePng);

    try {
      // Live symlink as primary file
      symlinkSync(outsidePng, join(mediaDir, 'linked.png'), 'file');
      const mpLive = writeManifest(mediaDir, { file: 'linked.png' });
      await expect(buildOne(mpLive, { derive: true, mediaRoot })).rejects.toThrow(
        /symlinked source file \(file\)/i,
      );

      // Dangling symlink as primary file (must not be silently treated as missing)
      symlinkSync(join(outsideDir, 'missing.png'), join(mediaDir, 'dangling.png'), 'file');
      const mpDangling = writeManifest(mediaDir, { file: 'dangling.png' });
      await expect(buildOne(mpDangling, { derive: false, mediaRoot })).rejects.toThrow(
        /symlinked source file \(file\)/i,
      );

      // Live symlink as original.file alongside a real primary file
      await writeTestPng(join(mediaDir, 'real.png'));
      symlinkSync(outsidePng, join(mediaDir, 'raw-link.png'), 'file');
      const mpOrigLink = writeManifest(mediaDir, {
        file: 'real.png',
        original: { licence: 'public domain', file: 'raw-link.png' },
      });
      await expect(buildOne(mpOrigLink, { derive: true, mediaRoot })).rejects.toThrow(
        /symlinked source file \(original\.file\)/i,
      );
      expect(existsSync(join(mediaDir, DERIVED_DIR))).toBe(false);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects symlinked directories and symlinked media.json files during walkManifests', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-walk-'));
    const mediaRoot = join(sandbox, 'media');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(mediaRoot, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeManifest(outsideDir);

    try {
      const dirLink = join(mediaRoot, 'linked-scene');
      symlinkSync(outsideDir, dirLink, 'dir');
      expect(() => walkManifests(mediaRoot)).toThrow(/symlinked directory/i);
      rmSync(dirLink);

      const sceneDir = join(mediaRoot, 'real-scene');
      mkdirSync(sceneDir, { recursive: true });
      const manifestLink = join(sceneDir, 'media.json');
      symlinkSync(join(outsideDir, 'media.json'), manifestLink, 'file');
      expect(() => walkManifests(mediaRoot)).toThrow(/symlinked manifest/i);
      rmSync(manifestLink);

      // Live symlink named index.json inside mediaRoot
      const outsideIndex = join(outsideDir, 'index.json');
      writeFileSync(
        outsideIndex,
        '{"generatedAt":"2026-01-01","base":"/assets/media/","entries":[]}\n',
      );
      const liveIndexLink = join(mediaRoot, 'index.json');
      symlinkSync(outsideIndex, liveIndexLink, 'file');
      expect(() => walkManifests(mediaRoot)).toThrow(/symlinked index file/i);
      rmSync(liveIndexLink);

      // Dangling symlink named index.json inside mediaRoot
      const danglingIndexLink = join(mediaRoot, 'index.json');
      symlinkSync(join(outsideDir, 'missing-index.json'), danglingIndexLink, 'file');
      expect(() => walkManifests(mediaRoot)).toThrow(/symlinked index file/i);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe('resolvePublishedEntry and runPipeline', () => {
  it('never promotes a newly staged binary to present:true without upload', () => {
    const built = entry({ present: true, variants });
    const resolved = resolvePublishedEntry(built, undefined, { uploaded: false });
    expect(resolved).toEqual(entry({ present: false, variants: [] }));
  });

  it('keeps previously published variants without advertising un-uploaded unaltered derivatives on local-only runs', () => {
    const previous = entry({ present: true, variants });
    const built = entry({
      present: true,
      variants: [
        ...variants,
        { src: 'scenes/a/.derived/b.w640.webp', width: 640, height: 528, type: 'image/webp' },
      ],
      unaltered: unalteredVariants,
      unalteredSrc: 'scenes/a/raw.jpg',
    });
    const resolved = resolvePublishedEntry(built, previous, {
      uploaded: false,
      unalteredFile: 'raw.jpg',
    });
    expect(resolved).toEqual(entry({ present: true, variants }));
  });

  it('uploads to S3 before writing index.json and never writes index.json if upload fails', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-run-'));
    try {
      const order: string[] = [];
      const built = entry({ present: true, variants });

      const uploadFailWrite = vi.fn();
      await expect(
        runPipeline(
          { upload: true, mediaRoot: sandbox },
          {
            buildEntries: async () => [{ entry: built }],
            readExistingIndex: () => undefined,
            resolveProfile: () => 'sandtable-deployer',
            upload: () => {
              order.push('upload-fail');
              throw new Error('Your session has expired.');
            },
            writeIndex: uploadFailWrite,
            log: () => {},
          },
        ),
      ).rejects.toThrow('Your session has expired.');
      expect(uploadFailWrite).not.toHaveBeenCalled();

      let written: MediaIndex | undefined;
      order.length = 0;
      const result = await runPipeline(
        { upload: true, mediaRoot: sandbox },
        {
          buildEntries: async () => [{ entry: built }],
          readExistingIndex: () => undefined,
          resolveProfile: () => 'sandtable-deployer',
          upload: (profile) => {
            order.push(`upload:${profile}`);
          },
          writeIndex: (idx) => {
            order.push('writeIndex');
            written = idx;
          },
          nowDate: () => '2027-01-01',
          log: () => {},
        },
      );
      expect(order).toEqual(['upload:sandtable-deployer', 'writeIndex']);
      expect(written?.entries[0]?.present).toBe(true);
      expect(result.unpublishedStaged).toBe(0);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('keeps newly staged entries present:false on a non-upload run', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-local-'));
    try {
      const built = entry({ present: true, variants });
      let written: MediaIndex | undefined;
      const result = await runPipeline(
        { upload: false, mediaRoot: sandbox },
        {
          buildEntries: async () => [{ entry: built }],
          readExistingIndex: () => undefined,
          writeIndex: (idx) => {
            written = idx;
          },
          nowDate: () => '2027-01-01',
          log: () => {},
        },
      );
      expect(result.staged).toBe(1);
      expect(result.unpublishedStaged).toBe(1);
      expect(written?.entries[0]?.present).toBe(false);
      expect(written?.entries[0]?.variants).toEqual([]);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses to write index.json when --upload --verify-remote reports unavailable assets', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-verify-'));
    try {
      const built = entry({ present: true, variants });
      const writeIndex = vi.fn();
      await expect(
        runPipeline(
          { upload: true, verifyRemote: true, mediaRoot: sandbox },
          {
            buildEntries: async () => [{ entry: built }],
            readExistingIndex: () => undefined,
            resolveProfile: () => 'default',
            upload: () => {},
            verifyRemote: async () => ({
              checked: 2,
              failures: [
                {
                  id: built.id,
                  src: built.original.src,
                  url: `https://sandtable.davetashner.com/assets/media/${built.original.src}`,
                  status: 403,
                },
              ],
            }),
            writeIndex,
            log: () => {},
          },
        ),
      ).rejects.toThrow(/published media verification failed/);
      expect(writeIndex).not.toHaveBeenCalled();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('defaults indexFile to join(mediaRoot, "index.json") without reading or overwriting the production index', async () => {
    const prodBefore = readFileSync(INDEX_FILE, 'utf8');
    const prodMtimeBefore = statSync(INDEX_FILE).mtimeMs;
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-isolated-'));
    const sceneDir = join(sandbox, 'scenes', 'isolated');
    const sandboxIndexFile = join(sandbox, 'index.json');
    mkdirSync(sceneDir, { recursive: true });
    writeFileSync(
      join(sceneDir, 'media.json'),
      JSON.stringify(
        {
          id: 'media:scene/isolated/sample',
          file: 'sample.jpg',
          width: 740,
          height: 610,
          colorized: false,
          original: { licence: 'public domain' },
          content_policy: 'ok',
          caption: 'Updated isolated caption.',
          credit: 'Test Archive.',
        },
        null,
        2,
      ),
    );

    try {
      // Fresh temporary mediaRoot without an existing index.json or injected index I/O
      await runPipeline(
        { upload: false, mediaRoot: sandbox },
        { nowDate: () => '2027-01-01', log: () => {} },
      );

      expect(existsSync(sandboxIndexFile)).toBe(true);
      const firstWritten = JSON.parse(readFileSync(sandboxIndexFile, 'utf8')) as MediaIndex;
      expect(firstWritten.generatedAt).toBe('2027-01-01');
      expect(firstWritten.entries).toHaveLength(1);
      expect(firstWritten.entries[0]).toMatchObject({
        id: 'media:scene/isolated/sample',
        caption: 'Updated isolated caption.',
        present: false,
        variants: [],
      });

      // Seed sandbox index.json as previously published to prove readIndex also uses join(mediaRoot, 'index.json')
      const seededVariants: MediaIndexEntry['variants'] = [
        {
          src: 'scenes/isolated/.derived/sample.w320.webp',
          width: 320,
          height: 264,
          type: 'image/webp',
        },
      ];
      writeFileSync(
        sandboxIndexFile,
        JSON.stringify(
          {
            generatedAt: '2026-12-31',
            base: '/assets/media/',
            entries: [
              {
                ...firstWritten.entries[0],
                caption: 'Stale caption.',
                present: true,
                variants: seededVariants,
              },
            ],
          },
          null,
          2,
        ) + '\n',
      );

      await runPipeline(
        { upload: false, mediaRoot: sandbox },
        { nowDate: () => '2027-01-02', log: () => {} },
      );

      const secondWritten = JSON.parse(readFileSync(sandboxIndexFile, 'utf8')) as MediaIndex;
      expect(secondWritten.generatedAt).toBe('2027-01-02');
      expect(secondWritten.entries).toHaveLength(1);
      expect(secondWritten.entries[0]).toMatchObject({
        id: 'media:scene/isolated/sample',
        caption: 'Updated isolated caption.',
        present: true,
        variants: seededVariants,
      });

      expect(readFileSync(INDEX_FILE, 'utf8')).toBe(prodBefore);
      expect(statSync(INDEX_FILE).mtimeMs).toBe(prodMtimeBefore);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects live and dangling index.json symlinks before reading or writing and leaves external targets unchanged', async () => {
    const prodBefore = readFileSync(INDEX_FILE, 'utf8');
    const prodMtimeBefore = statSync(INDEX_FILE).mtimeMs;
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-index-link-'));
    const mediaRoot = join(sandbox, 'media');
    const sceneDir = join(mediaRoot, 'scenes', 'isolated');
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(sceneDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    writeFileSync(
      join(sceneDir, 'media.json'),
      JSON.stringify(
        {
          id: 'media:scene/isolated/link-test',
          file: 'sample.jpg',
          width: 740,
          height: 610,
          colorized: false,
          original: { licence: 'public domain' },
          content_policy: 'ok',
          caption: 'Symlink guard test.',
          credit: 'Test Archive.',
        },
        null,
        2,
      ),
    );

    const sampleIndex: MediaIndex = {
      generatedAt: '2027-01-02',
      base: '/assets/media/',
      entries: [entry()],
    };
    const indexLink = join(mediaRoot, 'index.json');
    const externalTarget = join(outsideDir, 'external-index.json');
    const externalOriginal = '{"sentinel":"DO-NOT-OVERWRITE"}\n';
    writeFileSync(externalTarget, externalOriginal);
    const danglingTarget = join(outsideDir, 'must-not-be-created.json');

    try {
      // 1. Isolated mediaRoot with index.json symlinked to the real production index
      symlinkSync(resolve(INDEX_FILE), indexLink, 'file');
      expect(() => assertSafeIndexFile(indexLink, mediaRoot)).toThrow(/symlinked index file/i);
      expect(() => readIndex(indexLink, mediaRoot)).toThrow(/symlinked index file/i);
      expect(() => writeIndexFile(indexLink, sampleIndex, mediaRoot)).toThrow(
        /symlinked index file/i,
      );
      await expect(
        runPipeline({ upload: false, mediaRoot }, { nowDate: () => '2027-01-02', log: () => {} }),
      ).rejects.toThrow(/symlinked index file/i);
      expect(readFileSync(INDEX_FILE, 'utf8')).toBe(prodBefore);
      expect(statSync(INDEX_FILE).mtimeMs).toBe(prodMtimeBefore);
      rmSync(indexLink);

      // 2. Isolated mediaRoot with index.json symlinked to another external file
      symlinkSync(externalTarget, indexLink, 'file');
      await expect(
        runPipeline({ upload: false, mediaRoot }, { nowDate: () => '2027-01-02', log: () => {} }),
      ).rejects.toThrow(/symlinked index file/i);
      expect(readFileSync(externalTarget, 'utf8')).toBe(externalOriginal);
      rmSync(indexLink);

      // 3. Isolated mediaRoot with a dangling index.json symlink
      symlinkSync(danglingTarget, indexLink, 'file');
      expect(() => assertSafeIndexFile(indexLink, mediaRoot)).toThrow(/symlinked index file/i);
      expect(() => readIndex(indexLink, mediaRoot)).toThrow(/symlinked index file/i);
      expect(() => writeIndexFile(indexLink, sampleIndex, mediaRoot)).toThrow(
        /symlinked index file/i,
      );
      await expect(
        runPipeline({ upload: false, mediaRoot }, { nowDate: () => '2027-01-02', log: () => {} }),
      ).rejects.toThrow(/symlinked index file/i);
      expect(existsSync(danglingTarget)).toBe(false);
      rmSync(indexLink);

      // 4. Explicit options.indexFile pointing to a live or dangling symlink (even with a non-index.json name)
      const customLiveLink = join(sandbox, 'custom-live.json');
      const customDanglingLink = join(sandbox, 'custom-dangling.json');
      symlinkSync(externalTarget, customLiveLink, 'file');
      symlinkSync(danglingTarget, customDanglingLink, 'file');
      const buildEntries = vi.fn();

      await expect(
        runPipeline(
          { upload: false, mediaRoot, indexFile: customLiveLink },
          { buildEntries, nowDate: () => '2027-01-02', log: () => {} },
        ),
      ).rejects.toThrow(/symlinked index file/i);
      await expect(
        runPipeline(
          { upload: false, mediaRoot, indexFile: customDanglingLink },
          {
            buildEntries,
            readExistingIndex: () => undefined,
            nowDate: () => '2027-01-02',
            log: () => {},
          },
        ),
      ).rejects.toThrow(/symlinked index file/i);
      expect(buildEntries).not.toHaveBeenCalled();
      expect(readFileSync(externalTarget, 'utf8')).toBe(externalOriginal);
      expect(existsSync(danglingTarget)).toBe(false);

      // 5. Symlinked parent directory for options.indexFile
      const linkedParent = join(sandbox, 'linked-out');
      symlinkSync(outsideDir, linkedParent, 'dir');
      await expect(
        runPipeline(
          { upload: false, mediaRoot, indexFile: join(linkedParent, 'external-index.json') },
          { nowDate: () => '2027-01-02', log: () => {} },
        ),
      ).rejects.toThrow(/symlinked index directory/i);
      expect(readFileSync(externalTarget, 'utf8')).toBe(externalOriginal);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('replaces index.json atomically without leaving temporary files behind', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-index-atomic-'));
    const sceneDir = join(sandbox, 'scenes', 'atomic');
    const sandboxIndex = join(sandbox, 'index.json');
    mkdirSync(sceneDir, { recursive: true });
    writeFileSync(
      join(sceneDir, 'media.json'),
      JSON.stringify(
        {
          id: 'media:scene/atomic/sample',
          file: 'sample.jpg',
          width: 740,
          height: 610,
          colorized: false,
          original: { licence: 'public domain' },
          content_policy: 'ok',
          caption: 'Atomic write test.',
          credit: 'Test Archive.',
        },
        null,
        2,
      ),
    );

    try {
      await runPipeline(
        { upload: false, mediaRoot: sandbox },
        { nowDate: () => '2027-01-01', log: () => {} },
      );
      const firstStat = lstatSync(sandboxIndex);
      expect(firstStat.isSymbolicLink()).toBe(false);
      expect(firstStat.isFile()).toBe(true);

      await runPipeline(
        { upload: false, mediaRoot: sandbox },
        { nowDate: () => '2027-01-02', log: () => {} },
      );
      const secondStat = lstatSync(sandboxIndex);
      expect(secondStat.isSymbolicLink()).toBe(false);
      expect(secondStat.isFile()).toBe(true);
      // Atomic rename replaces the directory entry with a new inode
      expect(secondStat.ino).not.toBe(firstStat.ino);
      expect(readdirSync(sandbox).sort()).toEqual(['index.json', 'scenes']);
      const parsed = JSON.parse(readFileSync(sandboxIndex, 'utf8')) as MediaIndex;
      expect(parsed.generatedAt).toBe('2027-01-02');
      expect(parsed.entries).toHaveLength(1);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe('checkMediaIndex and verifyPublishedMedia', () => {
  const manifest = (over: Partial<MediaT> = {}): MediaT => ({
    id: 'media:scene/a/b',
    kind: 'scene',
    file: 'b.jpg',
    width: 740,
    height: 610,
    colorized: false,
    original: {
      description: 'Test scene.',
      archive: 'Archive',
      licence: 'public domain',
    },
    colorization: { status: 'not colorized' },
    content_policy: 'ok',
    caption: 'New caption.',
    credit: 'Credit.',
    ...over,
  });

  it('passes when manifests and index entries are consistent', () => {
    const idx: MediaIndex = {
      generatedAt: '2027-01-01',
      base: '/assets/media/',
      entries: [entry({ present: true, variants })],
    };
    expect(checkMediaIndex([{ manifest: manifest(), dir: 'scenes/a' }], idx)).toEqual([]);
  });

  it('catches missing entries, orphans, present/variant mismatches, escaping filenames, and stale unaltered variants', () => {
    const idx: MediaIndex = {
      generatedAt: '2027-01-01',
      base: '/assets/media/',
      entries: [
        entry({ present: true, variants: [] }),
        entry({
          id: 'media:scene/a/orphan',
          present: false,
          variants,
        }),
      ],
    };
    const problems = checkMediaIndex(
      [
        {
          manifest: manifest({
            file: '../escape.jpg',
            original: {
              description: 'Test scene.',
              archive: 'Archive',
              licence: 'public domain',
              file: '../raw-escape.jpg',
            },
          }),
          dir: 'scenes/a',
        },
      ],
      idx,
    );
    expect(problems).toContain(
      'media:scene/a/b: invalid file path "../escape.jpg" (must be a plain filename)',
    );
    expect(problems).toContain(
      'media:scene/a/b: invalid original.file path "../raw-escape.jpg" (must be a plain filename)',
    );
    expect(problems).toContain('media:scene/a/b: present=true but variants is empty');
    expect(problems).toContain(
      'media:scene/a/orphan: present in content/shared/media/index.json but has no media.json manifest',
    );
  });

  it('collects every published asset path and flags unavailable remote variants', async () => {
    const published = entry({
      present: true,
      variants,
      unaltered: unalteredVariants,
      unalteredSrc: 'scenes/a/raw.jpg',
    });
    const unpublished = entry({ id: 'media:scene/a/pending', present: false, variants: [] });

    expect(assetPathsForEntry(published)).toEqual([
      'scenes/a/b.jpg',
      'scenes/a/.derived/b.w320.webp',
      'scenes/a/raw.jpg',
      'scenes/a/.derived/raw.w320.webp',
    ]);
    expect(assetPathsForEntry(unpublished)).toEqual([]);
    const tiffMaster = entry({
      present: true,
      original: { src: 'scenes/a/master.tif', width: 740, height: 610, type: 'image/jpeg' },
      variants,
    });
    expect(assetPathsForEntry(tiffMaster)).toEqual(['scenes/a/.derived/b.w320.webp']);

    const seen: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push(url);
      if (url.endsWith('b.w320.webp')) return new Response(null, { status: 403 });
      if (url.endsWith('raw.jpg')) throw new Error('network down');
      if (url.endsWith('raw.w320.webp')) {
        return new Response(null, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });

    const result = await verifyPublishedMedia(
      {
        generatedAt: '2027-01-01',
        base: '/assets/media/',
        entries: [published, unpublished],
      },
      {
        origin: 'https://sandtable.davetashner.com',
        fetchImpl: fetchMock as unknown as typeof fetch,
      },
    );

    expect(result.checked).toBe(4);
    expect(seen.every((u) => !u.includes('pending'))).toBe(true);
    expect(result.failures).toEqual([
      {
        id: 'media:scene/a/b',
        src: 'scenes/a/.derived/b.w320.webp',
        url: 'https://sandtable.davetashner.com/assets/media/scenes/a/.derived/b.w320.webp',
        status: 403,
      },
      {
        id: 'media:scene/a/b',
        src: 'scenes/a/.derived/raw.w320.webp',
        url: 'https://sandtable.davetashner.com/assets/media/scenes/a/.derived/raw.w320.webp',
        status: 200,
        error: 'unexpected content-type: text/html',
      },
      {
        id: 'media:scene/a/b',
        src: 'scenes/a/raw.jpg',
        url: 'https://sandtable.davetashner.com/assets/media/scenes/a/raw.jpg',
        error: 'network down',
      },
    ]);
  });
});

describe('selectAwsProfile', () => {
  it('honours an explicit AWS_PROFILE over configured defaults', () => {
    expect(selectAwsProfile('custom-profile', ['sandtable-deployer', 'default'])).toBe(
      'custom-profile',
    );
  });

  it('prefers sandtable-deployer when configured, else falls back to default or ambient credentials', () => {
    expect(selectAwsProfile(undefined, ['default', 'sandtable-deployer'])).toBe(
      'sandtable-deployer',
    );
    expect(selectAwsProfile(undefined, ['default'])).toBe('default');
    expect(selectAwsProfile(undefined, ['other'])).toBeUndefined();
  });
});

describe('resolveAwsProfile', () => {
  it('returns an explicit AWS_PROFILE without invoking the aws CLI', () => {
    const run = vi.fn();
    expect(resolveAwsProfile({ AWS_PROFILE: 'custom' }, run)).toBe('custom');
    expect(run).not.toHaveBeenCalled();
  });

  it('passes an explicit finite timeout to aws configure list-profiles', () => {
    const run = vi.fn().mockReturnValue({
      status: 0,
      stdout: 'default\nsandtable-deployer\n',
      error: undefined,
    });
    expect(resolveAwsProfile({}, run)).toBe('sandtable-deployer');
    expect(run).toHaveBeenCalledWith('aws', ['configure', 'list-profiles'], {
      encoding: 'utf8',
      timeout: AWS_PROFILE_TIMEOUT_MS,
    });
  });

  it('throws a clear timeout error when aws configure list-profiles times out', () => {
    const timeoutErr = Object.assign(new Error('spawnSync aws ETIMEDOUT'), { code: 'ETIMEDOUT' });
    const run = vi.fn().mockReturnValue({ status: null, stdout: '', error: timeoutErr });
    expect(() => resolveAwsProfile({}, run, 1234)).toThrow(
      'aws configure list-profiles timed out after 1234ms',
    );
  });
});

describe('syncMediaToS3', () => {
  it('generates case-insensitive fnmatch globs for uploadable image extensions', () => {
    expect(caseInsensitiveExtensionGlob('.jpg')).toBe('*.[jJ][pP][gG]');
    expect(caseInsensitiveExtensionGlob('.jpeg')).toBe('*.[jJ][pP][eE][gG]');
    expect(caseInsensitiveExtensionGlob('.png')).toBe('*.[pP][nN][gG]');
    expect(caseInsensitiveExtensionGlob('.webp')).toBe('*.[wW][eE][bB][pP]');
    expect(caseInsensitiveExtensionGlob('.avif')).toBe('*.[aA][vV][iI][fF]');
  });

  it('passes --no-follow-symlinks, case-insensitive image includes, an explicit finite timeout, and profile env to aws s3 sync', () => {
    const run = vi.fn();
    syncMediaToS3(
      { bucket: 'test-bucket', mediaRoot: 'content/shared/media', env: {}, profile: 'default' },
      run,
    );
    expect(run).toHaveBeenCalledWith(
      'aws',
      [
        's3',
        'sync',
        'content/shared/media',
        's3://test-bucket/media',
        '--no-follow-symlinks',
        '--exclude',
        '*',
        '--include',
        '*.[pP][nN][gG]',
        '--include',
        '*.[jJ][pP][gG]',
        '--include',
        '*.[jJ][pP][eE][gG]',
        '--include',
        '*.[wW][eE][bB][pP]',
        '--include',
        '*.[aA][vV][iI][fF]',
        '--cache-control',
        'public, max-age=31536000, immutable',
        '--only-show-errors',
      ],
      expect.objectContaining({
        stdio: 'inherit',
        timeout: AWS_UPLOAD_TIMEOUT_MS,
        env: expect.objectContaining({ AWS_PROFILE: 'default' }),
      }),
    );
  });

  it('refuses a symlinked mediaRoot before invoking aws s3 sync', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'sandtable-media-sync-root-'));
    const outsideDir = join(sandbox, 'outside');
    mkdirSync(outsideDir, { recursive: true });
    const rootLink = join(sandbox, 'media-link');
    symlinkSync(outsideDir, rootLink, 'dir');
    const run = vi.fn();
    try {
      expect(() =>
        syncMediaToS3({ bucket: 'test-bucket', mediaRoot: rootLink, env: {} }, run),
      ).toThrow(/symlinked media root/i);
      expect(run).not.toHaveBeenCalled();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('throws a clear timeout error when aws s3 sync times out', () => {
    const timeoutErr = Object.assign(new Error('execFileSync aws ETIMEDOUT'), {
      code: 'ETIMEDOUT',
    });
    const run = vi.fn().mockImplementation(() => {
      throw timeoutErr;
    });
    expect(() => syncMediaToS3({ env: {}, timeoutMs: 5678 }, run)).toThrow(
      'aws s3 sync timed out after 5678ms',
    );
  });

  it('rethrows non-timeout upload failures unchanged', () => {
    const authErr = new Error('Your session has expired.');
    const run = vi.fn().mockImplementation(() => {
      throw authErr;
    });
    expect(() => syncMediaToS3({ env: {} }, run)).toThrow(authErr);
  });
});
