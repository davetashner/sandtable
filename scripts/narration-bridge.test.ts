// @vitest-environment node
/**
 * The Audio Studio bridge (`sand-vys.16`), without Audio Studio: renders are
 * stand-in files and a transcript shaped like the ones it writes, and the two
 * steps that need ffmpeg are replaced. Everything is written to a temp
 * directory; `content/` is only read.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { check } from 'prettier';
import {
  chooseMaster,
  cueSlug,
  exportProject,
  importProject,
  main,
  readEra,
  projectTimings,
  readingDrift,
  turnTimings,
  wireNarration,
  type Chapter,
  type ImportOptions,
} from './narration-bridge.js';
import { readContent } from './lib/read-content.js';
import { glossaryFor } from './lib/narration-glossary.js';
import { heardWords, markdownToSpoken, printedParagraphs, speakable } from './lib/spoken-text.js';
import { splitFrontMatter } from '../src/packs/validate/frontmatter.js';
import { validateContent } from '../src/packs/validate/validate.js';
import { Cue } from '../src/packs/schema/index.js';

const ERA = '1941-pearl-harbor';

const temps: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sandtable-narration-'));
  temps.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const readJson = <T>(...path: string[]) => JSON.parse(readFileSync(join(...path), 'utf8')) as T;

describe('printedParagraphs', () => {
  it('unwraps entity links and takes out footnotes without leaving a gap', () => {
    expect(
      printedParagraphs(
        '[Nagumo Chūichi](person:nagumo-chuichi) left [Hitokappu Bay](place:hitokappu-bay).[^a][^b-1941] He sailed [^c], then turned.',
      ),
    ).toEqual(['Nagumo Chūichi left Hitokappu Bay. He sailed, then turned.']);
  });

  it('strips emphasis and code, and leaves underscores inside a word', () => {
    expect(
      printedParagraphs("**Hypothetical.** *Akagi*'s bridge, the _marsouins_, `code` and a_b_c"),
    ).toEqual(["Hypothetical. Akagi's bridge, the marsouins, code and a_b_c"]);
    expect(printedParagraphs('[*Prince of Wales* and *Repulse*](1941:force-z) sank')).toEqual([
      'Prince of Wales and Repulse sank',
    ]);
  });

  it('makes one turn of each paragraph, joining wrapped lines', () => {
    expect(printedParagraphs('One\nline.\n\nTwo.\n\n\nThree.')).toEqual([
      'One line.',
      'Two.',
      'Three.',
    ]);
  });

  it('reads headings, quotations and list items, and skips apparatus', () => {
    expect(
      printedParagraphs(
        '## A heading\n\n> Quoted\n> words.\n\n- one\n- two\n\n---\n\n![alt](x.png)\n\n<!-- note -->\n\n[^a]: A source.',
      ),
    ).toEqual(['A heading', 'Quoted words.', 'one', 'two']);
  });

  it('leaves no comment behind when taking one out makes another', () => {
    expect(printedParagraphs('Before <!<!-- a -->-- unsaid --> after.')).toEqual(['Before after.']);
  });
});

describe('speakable', () => {
  it.each([
    ['XVII Corps and II Cavalry Corps', 'Seventeenth Corps and Second Cavalry Corps'],
    ["Kluck's III, IV and IX Corps", "Kluck's Third, Fourth and Ninth Corps"],
    ["Haig's I Corps, when I was there", "Haig's First Corps, when I was there"],
    ['Nicholas II and Plan XVII', 'Nicholas the Second and Plan Seventeen'],
    ['on 25–26 August', 'on 25 to 26 August'],
    ['1892–94 and 1915–1919', '1892 to 1894 and 1915 to 1919'],
    ['the night of 5/6 August', 'the night of 5 to 6 August'],
    ['At 0755, 0702 and 0600', 'At oh seven fifty-five, oh seven oh two and oh six hundred'],
    ['42° north, 7° E', '42 degrees north, 7 degrees east'],
    ['30.5 cm mortars, 12 km away', '30.5 centimetre mortars, 12 kilometres away'],
    ['Dock No. 2 at St Petersburg', 'Dock Number 2 at Saint Petersburg'],
    [
      'Gen. Short and Dr. Hall, c. 1914, etc.',
      'General Short and Doctor Hall, circa 1914, et cetera.',
    ],
    ['"[the] fleet […] sailed"', '"the fleet … sailed"'],
    // As Audio Studio's plan_turns said them.
    [
      'in docs/historiography-1917.md, Brest/Verdun and/or US/Soviet, at 300 miles/hour, B-17/B-24',
      'in docs or historiography-1917.md, Brest or Verdun and or US and Soviet, at 300 miles per hour, B-17 or B-24',
    ],
  ])('%s', (printed, spoken) => {
    expect(speakable(printed)).toBe(spoken);
    expect(speakable(spoken)).toBe(spoken);
  });

  it.each([
    'He said no. The fleet sailed.',
    'in 1941, 1,050 men and 0.75 of a mile',
    'U.S. Navy',
    '5/6, 1/2, A/B, https://example.org/one/two and one/two/three',
  ])('leaves alone: %s', (text) => expect(speakable(text)).toBe(text));
});

describe('every beat in the tree', () => {
  it('converts with no markup left, and the same way twice', () => {
    for (const dir of readdirSync('content/eras'))
      for (const beat of readEra(dir).beats) {
        const paragraphs = markdownToSpoken(beat.body);
        expect(paragraphs.length, beat.file).toBeGreaterThan(0);
        for (const p of paragraphs) {
          expect(p.text, beat.file).not.toMatch(/[*`[\]]|\[\^|\]\(|(?<!\w)_|_(?!\w)/);
          expect(speakable(p.spoken), beat.file).toBe(p.spoken);
        }
      }
  });
});

describe('glossaryFor', () => {
  it('takes whole words only, and an initialism only in capitals', () => {
    expect(glossaryFor("Agana's Chūichi")).toEqual({ Agana: 'Aganya', Chūichi: 'Chuichi' });
    expect(glossaryFor('Monsoon, bef')).toEqual({});
    expect(glossaryFor('the BEF at Épinal')).toHaveProperty('Épinal');
  });

  it('normalizes macrons to plain ASCII, and knows an aircraft in the plural', () => {
    expect(glossaryFor("Hiryū, and carrier Shōkaku's air group")).toEqual({
      Hiryū: 'Hiryu',
      Shōkaku: 'Shokaku',
    });
    expect(glossaryFor('a flight of B-17s')).toEqual({ 'B-17s': 'B seventeens' });
    expect(glossaryFor('the dry dock YFD-2')).toMatchObject({ 'YFD-2': 'Wye Eff Dee two' });
  });
});

describe('exportProject', () => {
  const chapterOf = (out: string, id: string) => readJson<Chapter>(out, 'scripts', `${id}.json`);

  it('writes the files Audio Studio reads', () => {
    const out = join(temp(), 'p');
    const report = exportProject({ era: ERA, out });
    expect(report.chapters).toBe(readdirSync(`content/eras/${ERA}/beats`).length);

    expect(readJson(out, 'project.json')).toMatchObject({
      kind: 'audiobook',
      title: '1941: Pearl Harbor',
      narrator: 'Dave',
      sandtable: { era: ERA },
    });
    expect(readJson(out, 'config/book.json')).toMatchObject({
      speech_engine: 'voxcpm2',
      shared_voices_dir: '~/Studio/voices',
      media_url: 'http://127.0.0.1:8090',
      data_dir: out,
      language: 'English',
    });
    expect(readJson(out, 'voices/cast.json')).toMatchObject({
      roles: {
        dave: { custom_voice: 'dave', voice_prompt: expect.stringMatching(/\S/) as string },
      },
    });
    expect(readJson(out, 'glossary.json')).toHaveProperty('Chūichi');
  });

  it('writes a chapter per beat with sequential turns in the cast voice', () => {
    const out = join(temp(), 'p');
    const { chapters } = exportProject({ era: ERA, out });
    const beats = new Set<string>();
    for (let n = 1; n <= chapters; n++) {
      const c = chapterOf(out, `ch${String(n).padStart(2, '0')}`);
      beats.add(c.sandtable_beat_id);
      expect(c).toMatchObject({ number: n, narrator_role: 'dave', turn_count: c.turns.length });
      expect(c.turns.map((t) => t.id)).toEqual(
        c.turns.map((_, i) => `t${String(i + 1).padStart(3, '0')}`),
      );
      expect(c.turns.every((t) => t.speaker === 'dave' && t.text)).toBe(true);
      expect(c.turns.filter((t) => t.chapter)).toEqual([c.turns[0]]);
    }
    expect(beats.size).toBe(chapters);
    const runIn = chapterOf(out, 'ch03');
    expect(runIn.turns[2]!.text).toContain('because 0600 in Honolulu was 0130');
    expect(runIn.turns[2]!.spoken_override).toContain(
      'oh six hundred in Honolulu was oh one thirty',
    );
    expect(runIn.turns[0]).not.toHaveProperty('spoken_override');
  });

  it('orders the main strip, then zoom-ins, then counterfactual branches', () => {
    const tiers = readEra(ERA).beats.map((b) =>
      b.meta.branch?.endsWith(':third-wave') ? 2 : b.meta.focus ? 1 : 0,
    );
    expect(tiers).toEqual([...tiers].sort());
    expect(new Set(tiers).size).toBe(3);
  });

  it('is deterministic, and finds an era by its id prefix', () => {
    const [a, b] = [join(temp(), 'p'), join(temp(), 'p')];
    exportProject({ era: '1914', out: a });
    exportProject({ era: '1914-schlieffen-marne', out: b });
    for (const name of readdirSync(join(a, 'scripts')))
      expect(readFileSync(join(a, 'scripts', name))).toEqual(
        readFileSync(join(b, 'scripts', name)),
      );
  });

  it('refuses a directory it did not make, an unknown era and an odd voice', () => {
    const other = temp();
    writeFileSync(join(other, 'project.json'), '{"title":"DUSK"}');
    expect(() => exportProject({ era: ERA, out: other, force: true })).toThrow(/not a Sandtable/);
    expect(readdirSync(other)).toEqual(['project.json']);
    expect(() => exportProject({ era: '1066', out: temp() })).toThrow(/no era "1066"/);
    expect(() => exportProject({ era: ERA, out: temp(), voice: '../x' })).toThrow(/voice/);
  });

  describe('over an existing project', () => {
    let root: string;
    let out: string;
    const beatFile = () => join(root, 'eras', ERA, 'beats/01-the-two-clocks.md');

    beforeEach(() => {
      root = temp();
      cpSync(join('content/eras', ERA), join(root, 'eras', ERA), { recursive: true });
      out = join(root, 'project');
      exportProject({ era: ERA, out, root });
    });

    it('leaves chapters and glossary entries edited by ear alone', () => {
      const path = join(out, 'scripts/ch01.json');
      const edited = chapterOf(out, 'ch01');
      edited.turns[1]!.retake = 3;
      writeFileSync(path, JSON.stringify(edited));
      writeFileSync(join(out, 'glossary.json'), '{"Chūichi":"Chooichi"}');
      const report = exportProject({ era: ERA, out, root });
      expect(report.written).toEqual([]);
      expect(chapterOf(out, 'ch01')).toEqual(edited);
      expect(readJson(out, 'glossary.json')).toMatchObject({
        Chūichi: 'Chooichi',
        Agana: 'Aganya',
      });
    });

    it('rewrites only what changed in a beat, under the same number', () => {
      const edited = chapterOf(out, 'ch01');
      edited.turns[1]!.retake = 3;
      writeFileSync(join(out, 'scripts/ch01.json'), JSON.stringify(edited));
      writeFileSync(
        beatFile(),
        readFileSync(beatFile(), 'utf8') + '\n\nA new closing paragraph.\n',
      );
      expect(exportProject({ era: ERA, out, root }).written).toEqual(['ch01']);
      const after = chapterOf(out, 'ch01');
      expect(after.turns.slice(0, -1)).toEqual(edited.turns);
      expect(after.turns.at(-1)).toMatchObject({ id: 't005', text: 'A new closing paragraph.' });
    });

    it('reports a chapter whose beat has gone, and never reuses its number', () => {
      const text = readFileSync(beatFile(), 'utf8');
      writeFileSync(beatFile(), text.replace('beat-the-two-clocks', 'beat-renamed'));
      const report = exportProject({ era: ERA, out, root });
      expect(report.orphaned).toEqual(['ch01']);
      expect(report.written).toEqual(['ch14']);
      expect(chapterOf(out, 'ch01').sandtable_beat_id).toBe(`${ERA}:beat-the-two-clocks`);
    });

    it('recasts only when forced', () => {
      expect(() => exportProject({ era: ERA, out, root, voice: 'norah' })).toThrow(/--force/);
      exportProject({ era: ERA, out, root, voice: 'norah', force: true });
      expect(chapterOf(out, 'ch01').turns[0]!.speaker).toBe('norah');
      expect(readJson(out, 'voices/cast.json')).toMatchObject({
        roles: { norah: { custom_voice: 'norah' } },
      });
    });
  });
});

describe('chooseMaster', () => {
  const dirWith = (...names: string[]) => {
    const dir = temp();
    for (const n of names) writeFileSync(join(dir, n), '');
    return dir;
  };

  it('takes the file the render names, then the mastered episode', () => {
    const dir = dirWith('episode.m4a', 'episode_raw.wav', 'transcript.json');
    expect(chooseMaster(dir)).toBe(join(dir, 'episode.m4a'));
    expect(chooseMaster(dir, { audio_file: 'episode_raw.wav' })).toBe(join(dir, 'episode_raw.wav'));
  });

  it('takes the voice alone when music was mixed in, or refuses', () => {
    const dir = dirWith('episode.m4a', 'episode_raw.wav');
    const meta = { audio_file: 'episode.m4a', sound_design: { bed: 'x' } };
    expect(chooseMaster(dir, meta)).toBe(join(dir, 'episode_raw.wav'));
    expect(() => chooseMaster(dirWith('episode.m4a'), meta)).toThrow(/music/);
  });

  it('finds nothing in a chapter not rendered, and does not guess among several', () => {
    expect(chooseMaster(join(temp(), 'ch09'))).toBeUndefined();
    expect(() => chooseMaster(dirWith('a.wav', 'b.wav'))).toThrow(/several/);
  });
});

describe('readingDrift', () => {
  it('forgives punctuation, pauses and the spoken form of a number', () => {
    expect(
      readingDrift('At 0755, XVII Corps', 'At oh seven fifty-five [pause 1.0s] XVII Corps.'),
    ).toBe(undefined);
    expect(heardWords('It’s')).toEqual(['it', 's']);
  });

  it('shows where the words part, including a reading cut short', () => {
    expect(readingDrift('the fleet sailed north', 'the fleet sailed south')).toMatch(
      /north.*south/,
    );
    expect(readingDrift('one two three', 'one two')).toMatch(/three/);
    expect(readingDrift('one two', 'one two three')).toMatch(/three/);
  });
});

describe('readingDrift with a glossary', () => {
  const pronounce = {
    Nagumo: 'Nah-goo-moh',
    'Kota Bharu': 'Koh-tah Bah-roo',
    PBY: 'patrol bomber',
    '—': '',
  };

  it('takes a respelling where its term is on the page', () => {
    const page = "Nagumo's PBY left Kota Bharu. A PBY followed Nagumo.";
    const read = "Nah-goo-moh's patrol bomber left Koh-tah Bah-roo. A P B Y followed Nagumo.";
    expect(readingDrift(page, read, pronounce)).toBeUndefined();
    expect(readingDrift(page, read)).toMatch(/nagumo.*nah goo moh/);
  });

  it('refuses one anywhere else, and any other change beside it', () => {
    expect(readingDrift('Yamamoto sailed', 'Nah-goo-moh sailed', pronounce)).toMatch(/yamamoto/);
    expect(readingDrift('Nagumo sailed north', 'Nah-goo-moh sailed south', pronounce)).toMatch(
      /north.*south/,
    );
    expect(readingDrift('Nagumo sailed', 'Nah-goo sailed', pronounce)).toBeDefined();
    expect(readingDrift('Nagumo sailed', 'Nah-goo-moh', pronounce)).toMatch(/sailed/);
  });
});

describe('cueSlug', () => {
  it('drops beat-, and keeps apart ids that differ only by it or by punctuation', () => {
    expect(cueSlug(ERA, `${ERA}:beat-example`)).toBe(`narration-${ERA}-example`);
    const ids = [
      'beat-example',
      'example',
      'beat-beat-example',
      'beat-a.b',
      'beat-a/b',
      'beat-a-b',
    ];
    const slugs = ids.map((id) => cueSlug(ERA, `${ERA}:${id}`));
    expect(new Set(slugs).size).toBe(ids.length);
    for (const s of [...slugs, cueSlug(ERA, `${ERA}:a/../../b`)]) expect(s).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('wireNarration', () => {
  const beat =
    '---\nid: x:beat-a\nfrom: 1\nlinks:\n  people: []\nsources:\n  - source: s\n---\n\nBody.\n';

  it('adds one line, and replaces it the next time', () => {
    const wired = wireNarration(beat, 'cue:a');
    expect(wired).toBe(beat.replace('links:', 'narration: cue:a\nlinks:'));
    expect(wireNarration(wired, 'cue:a')).toBe(wired);
    expect(wireNarration(wired, 'cue:b')).toBe(wired.replace('cue:a', 'cue:b'));
  });
});

describe('importProject', () => {
  let root: string;
  let from: string;
  let voicesDir: string;
  const encode = vi.fn();
  const tools = { duration: () => 81.236, encode };
  const slug = cueSlug(ERA, `${ERA}:beat-the-two-clocks`);

  /** A render as Audio Studio leaves one: a master, and what was read. */
  const recordOf = (id: string) =>
    readJson<Chapter>(from, 'scripts', `${id}.json`).turns.map((t) => ({
      id: t.id,
      speaker: t.speaker,
      display_text: t.spoken_override ?? t.text,
      spoken_text: (t.spoken_override ?? t.text).replaceAll('Oahu', 'Oh-ah-hoo'),
      qa: { engine: 'voxcpm2', mode: 'clone' },
    }));
  /** The copies Audio Studio keeps of the clips a render was cloned from. */
  const DESIGNED = 'dave-0123456789ab.wav';
  const digest = createHash('sha256').update('RIFF one').update('One.').digest('hex');
  const CLIP = `dave-ref1-${digest.slice(0, 12)}.wav`;
  const clips = (id: string, ...names: string[]) => {
    const dir = join(from, 'renders', id, 'voices');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const n of names) writeFileSync(join(dir, n), '');
  };
  const render = (id: string, over: Record<string, unknown> = {}, name = 'transcript.json') => {
    const dir = join(from, 'renders', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'episode.m4a'), `master of ${id}`);
    writeFileSync(
      join(dir, name),
      JSON.stringify({
        audio_file: 'episode.m4a',
        pronounce: { Oahu: 'Oh-ah-hoo' },
        turns: recordOf(id),
        ...over,
      }),
    );
    clips(id, CLIP);
  };
  const run = (over: Partial<ImportOptions> = {}) =>
    importProject({ era: ERA, from, root, voicesDir, ...over }, tools);
  const cueOf = (s = slug) => Cue.parse(readJson(root, 'shared/audio', s, 'cue.json'));
  const audio = () => join(root, 'shared/audio');

  beforeEach(() => {
    root = temp();
    cpSync(join('content/eras', ERA), join(root, 'eras', ERA), { recursive: true });
    // The real beats name their recordings; these start without, so wiring shows.
    const beats = join(root, 'eras', ERA, 'beats');
    for (const n of readdirSync(beats)) {
      const text = readFileSync(join(beats, n), 'utf8');
      writeFileSync(join(beats, n), text.replace(/^narration:.*\n(?:mapCues:\n(?: .*\n)+)?/m, ''));
    }
    from = join(root, 'project');
    exportProject({ era: ERA, out: from, root });
    voicesDir = join(root, 'voices');
    mkdirSync(join(voicesDir, 'dave'), { recursive: true });
    writeFileSync(join(voicesDir, 'dave/ref1.wav'), 'RIFF one');
    writeFileSync(join(voicesDir, 'dave/ref1.txt'), 'One.\n');
    encode.mockClear();
  });

  it('round-trips a beat into a cue the validator accepts', async () => {
    render('ch01');
    render('ch03', {}, 'meta.json');
    const report = await run({ wire: true });
    expect(report.imported.map((i) => i.chapter)).toEqual(['ch01', 'ch03']);
    expect(report.unrendered).toHaveLength(11);
    expect(encode).toHaveBeenCalledOnce();

    const cue = cueOf();
    expect(cue).toMatchObject({
      id: `cue:${slug}`,
      role: 'narration',
      loop: false,
      duration: 81.24,
      used_by: [`${ERA}:beat-the-two-clocks`],
      provenance: { tool: 'Audio Studio', model: 'VoxCPM2' },
    });
    expect(cue.provenance.voice).toMatch(/Dave Tashner, cloned .* consent/);
    expect(readFileSync(join(audio(), slug, cue.file), 'utf8')).toBe('master of ch01');
    const manifest = join(audio(), slug, 'cue.json');
    expect(
      await check(readFileSync(manifest, 'utf8'), {
        parser: 'json',
        printWidth: 100,
      }),
    ).toBe(true);

    const beat = readFileSync(join(root, 'eras', ERA, 'beats/01-the-two-clocks.md'), 'utf8');
    expect(splitFrontMatter(beat)!.data).toMatchObject({ narration: cue.id });

    // The real tree with this era and these cues in it, in place of any
    // recording of the same beats it already has.
    const real = readContent('content').content;
    const mine = readContent(root).content;
    const messages = (content: typeof real) => {
      const { errors, warnings } = validateContent(content);
      return [...errors, ...warnings].map((p) => `${p.level} ${p.path} ${p.message}`);
    };
    const idOf = (f: { data: unknown }) => (f.data as { id: string }).id;
    const made = new Set(mine.shared.audio.map(idOf));
    const withMine = (audio: typeof real.shared.audio) => [
      ...audio.filter((f) => !made.has(idOf(f))),
      ...mine.shared.audio,
    ];
    const merged = {
      ...real,
      packs: real.packs.map((p) => mine.packs.find((m) => m.dir === p.dir) ?? p),
      shared: { ...real.shared, audio: withMine(real.shared.audio) },
    };
    expect(messages(merged)).toEqual(messages(real));
    // And again once those recordings have landed.
    const landed = {
      ...merged,
      shared: { ...merged.shared, audio: withMine(merged.shared.audio) },
    };
    expect(messages(landed)).toEqual(messages(real));
  });

  it('refuses a reading that is not the page, and writes nothing at all', async () => {
    render('ch01');
    const other = 'Something else entirely.';
    render('ch02', {
      turns: [{ ...recordOf('ch02')[0], display_text: other, spoken_text: other }],
    });
    await expect(run({ wire: true })).rejects.toThrow(/ch02: the reading is not the page/);
    expect(existsSync(audio())).toBe(false);
    expect(encode).not.toHaveBeenCalled();
    expect((await run({ chapters: ['ch01'] })).imported).toHaveLength(1);
  });

  it('refuses a render made before the beat was rewritten', async () => {
    render('ch01');
    const file = join(root, 'eras', ERA, 'beats/01-the-two-clocks.md');
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('six aircraft carriers', 'six carriers'),
    );
    exportProject({ era: ERA, out: from, root });
    await expect(run()).rejects.toThrow(/not the page/);
  });

  it('refuses speech that differs from the page behind a display text that does not', async () => {
    const turns = recordOf('ch01');
    turns[1]!.spoken_text = 'An earlier draft of this paragraph.';
    render('ch01', { turns });
    await expect(run()).rejects.toThrow(/not the page: .*an earlier draft/);
    expect(existsSync(audio())).toBe(false);
  });

  it('needs the respelling to be in the glossary the render used', async () => {
    const turns = recordOf('ch01');
    expect(turns.some((t) => t.spoken_text.includes('Oh-ah-hoo'))).toBe(true);
    render('ch01', { pronounce: {} });
    await expect(run()).rejects.toThrow(/not the page/);
    render('ch01');
    expect((await run()).imported).toHaveLength(1);
  });

  it('does not let an incomplete meta.json hide the transcript', async () => {
    const stale = recordOf('ch01');
    stale[0]!.spoken_text = 'Stale words.';
    render('ch01', { turns: stale });
    const meta = join(from, 'renders/ch01/meta.json');
    for (const partial of [{}, { turns: [] }, { turns: [{ display_text: 'x' }] }]) {
      writeFileSync(meta, JSON.stringify({ audio_file: 'episode.m4a', ...partial }));
      await expect(run()).rejects.toThrow(/not the page: .*stale words/);
    }
    writeFileSync(meta, JSON.stringify({ turns: recordOf('ch01') }));
    await expect(run()).rejects.toThrow(/different readings/);
    render('ch01');
    expect((await run()).imported).toHaveLength(1);
  });

  it('refuses a master with no complete record of what was spoken', async () => {
    render('ch01', { turns: undefined });
    await expect(run()).rejects.toThrow(/no transcript\.json/);
    render('ch01', { turns: recordOf('ch01').map(({ spoken_text: _, ...t }) => t) });
    await expect(run()).rejects.toThrow(/no transcript\.json/);
    rmSync(join(from, 'renders/ch01/transcript.json'));
    await expect(run()).rejects.toThrow(/no transcript\.json/);
    expect(existsSync(audio())).toBe(false);
  });

  it('will not credit Dave with a render kept from before a recast', async () => {
    exportProject({ era: ERA, out: from, root, voice: 'norah', force: true });
    render('ch01');
    exportProject({ era: ERA, out: from, root, voice: 'dave', force: true });
    const refusal = /read by norah, but the project is now cast as dave/;
    await expect(run({ wire: true })).rejects.toThrow(refusal);
    await expect(run({ voiceNote: 'Anyone, with permission' })).rejects.toThrow(refusal);
    expect(existsSync(audio())).toBe(false);

    // Nor when both are in the cast, or one role was given another's voice.
    const cast = (roles: object) =>
      writeFileSync(join(from, 'voices/cast.json'), JSON.stringify({ roles }));
    cast({ dave: { custom_voice: 'dave' }, norah: { custom_voice: 'norah' } });
    await expect(run()).rejects.toThrow(refusal);
    render('ch01');
    for (const dave of [{ custom_voice: 'norah' }, {}]) {
      cast({ dave });
      await expect(run()).rejects.toThrow(/--voice-note/);
    }
  });

  it('gives a retake a new file name, and keeps a trim set by hand', async () => {
    render('ch01');
    await run();
    const first = cueOf();
    const manifest = join(audio(), slug, 'cue.json');
    writeFileSync(manifest, JSON.stringify({ ...first, mixDb: -1 }));
    writeFileSync(join(from, 'renders/ch01/episode.m4a'), 'a better take');
    await run();
    expect(cueOf().file).not.toBe(first.file);
    expect(cueOf().mixDb).toBe(-1);
  });

  it('refuses a master rendered again while it was being imported', async () => {
    render('ch01');
    const master = join(from, 'renders/ch01/episode.m4a');
    // Measuring the length comes after the take is identified and before the copy.
    const racing = {
      duration: () => {
        writeFileSync(master, 'another take');
        return 81.24;
      },
      encode,
    };
    await expect(
      importProject({ era: ERA, from, root, voicesDir, wire: true }, racing),
    ).rejects.toThrow(/rendered again during the import/);
    expect(readdirSync(join(audio(), slug))).toEqual([]);
    expect(readFileSync(join(root, 'eras', ERA, 'beats/01-the-two-clocks.md'), 'utf8')).not.toMatch(
      /^narration:/m,
    );
    expect(encode).not.toHaveBeenCalled();
    expect((await run()).imported).toHaveLength(1);
  });

  it('credits Dave only with a render cloned from the clips Dave recorded', async () => {
    render('ch01');
    const refused = async (why: RegExp) => {
      await expect(run({ wire: true })).rejects.toThrow(why);
      await expect(run()).rejects.toThrow(/--voice-note/);
      expect(existsSync(audio())).toBe(false);
    };
    clips('ch01', DESIGNED);
    await refused(/may not be Dave's voice: .*dave-0123456789ab/);
    clips('ch01', CLIP, DESIGNED);
    await refused(/delete .* render again/);
    clips('ch01', 'dave-ref1-0123456789ab.wav');
    await refused(/which is not from/);
    clips('ch01');
    await refused(/no record of the clips/);
    clips('ch01', CLIP);
    await expect(run({ voicesDir: temp() })).rejects.toThrow(/no reference clips/);
    for (const mode of ['design', undefined]) {
      render('ch01', {
        turns: recordOf('ch01').map((t) => ({ ...t, qa: { engine: 'voxcpm2', mode } })),
      });
      await refused(/does not say that every passage was cloned/);
    }

    // Another role's clips are no concern of this one.
    render('ch01');
    clips('ch01', CLIP, 'norah-0123456789ab.wav');
    await run();
    expect(cueOf().provenance.voice).toMatch(/^Dave Tashner, cloned/);
    clips('ch01', DESIGNED);
    await run({ voiceNote: 'A synthetic voice, nobody in particular' });
    expect(cueOf().provenance.voice).toBe('A synthetic voice, nobody in particular');
    expect(JSON.stringify(cueOf())).not.toContain('Dave');
  });

  it('asks who read a passage recorded in person', async () => {
    const read = recordOf('ch01').map((t, i) => ({ ...t, manual: i === 0 }));
    render('ch01', { turns: read });
    await expect(run()).rejects.toThrow(/1 of 4 passages were recorded in person.*--voice-note/);
    const voiceNote = 'Dave Tashner, reading in person, with consent';
    await run({ voiceNote });
    expect(cueOf().provenance).toMatchObject({ voice: voiceNote, model: 'VoxCPM2' });
    render('ch01', { turns: read.map((t) => ({ ...t, manual: true })) });
    await run({ voiceNote });
    expect(cueOf().provenance).not.toHaveProperty('model');
  });

  it('accepts what the planner made of a slash, whichever text it was given', async () => {
    const file = join(root, 'eras', ERA, 'beats/01-the-two-clocks.md');
    const text = readFileSync(file, 'utf8');
    const printed = 'The register in docs/historiography-1917.md says what would be needed.';
    writeFileSync(file, `${text.slice(0, text.indexOf('\n---', 3) + 5)}\n${printed}\n`);
    exportProject({ era: ERA, out: from, root });
    // spoken_text is verbatim from plan_turns in Audio Studio's podcast_produce.py.
    const planned = 'The register in docs or historiography-1917.md says what would be needed.';
    expect(recordOf('ch01').map((t) => t.spoken_text)).toEqual([planned]);
    for (const display_text of [printed, planned]) {
      render('ch01', { turns: [{ ...recordOf('ch01')[0], display_text, spoken_text: planned }] });
      expect((await run()).imported).toHaveLength(1);
    }
    const spoken_text = planned.replace('needed', 'nice');
    render('ch01', { turns: [{ ...recordOf('ch01')[0], spoken_text }] });
    await expect(run()).rejects.toThrow(/not the page/);
  });

  it('gives beats named beat-example and example a recording each', async () => {
    const beats = ['01-the-two-clocks.md', '02-the-northern-route.md'].map((n) =>
      join(root, 'eras', ERA, 'beats', n),
    );
    const names = ['beat-example', 'example'];
    beats.forEach((f, i) =>
      writeFileSync(f, readFileSync(f, 'utf8').replace(/^id: .*$/m, `id: ${ERA}:${names[i]}`)),
    );
    from = join(root, 'renamed');
    exportProject({ era: ERA, out: from, root });
    render('ch01');
    render('ch02');
    const { imported } = await run({ wire: true });
    expect(new Set(imported.map((i) => i.cue)).size).toBe(2);
    imported.forEach((i, n) => {
      const cue = cueOf(i.cue.slice('cue:'.length));
      expect(cue.used_by).toEqual([i.beat]);
      expect(readFileSync(join(audio(), i.cue.slice(4), cue.file), 'utf8')).toBe(
        `master of ${i.chapter}`,
      );
      expect(splitFrontMatter(readFileSync(beats[n]!, 'utf8'))!.data).toMatchObject({
        id: i.beat,
        narration: i.cue,
      });
    });
  });

  it('will not write over a cue that belongs to something else', async () => {
    render('ch01');
    await run();
    const manifest = join(audio(), slug, 'cue.json');
    const mine = cueOf();
    for (const other of [
      { used_by: ['1941:beat-other'] },
      { used_by: undefined },
      { role: 'bed' },
    ]) {
      const theirs = JSON.stringify({ ...mine, ...other });
      writeFileSync(manifest, theirs);
      writeFileSync(join(from, 'renders/ch01/episode.m4a'), 'another take');
      await expect(run({ wire: true })).rejects.toThrow(/is not a reading of/);
      expect(readFileSync(manifest, 'utf8')).toBe(theirs);
      expect(readdirSync(join(audio(), slug)).sort()).toEqual(['cue.json', mine.file].sort());
    }
  });

  it('will not vouch for another voice or another engine', async () => {
    exportProject({ era: ERA, out: from, root, voice: 'norah', force: true });
    render('ch01');
    await expect(run()).rejects.toThrow(/--voice-note/);
    await run({ voiceNote: 'A test voice, cloned, with permission' });
    expect(cueOf().provenance.voice).toBe('A test voice, cloned, with permission');
    const by = (qa: object) => ({ turns: recordOf('ch01').map((t) => ({ ...t, qa })) });
    render('ch01', by({ engine: 'other' }));
    await expect(run({ voiceNote: 'x' })).rejects.toThrow(/rendered with other/);
    render('ch01', by({ mode: 'cached' }));
    await expect(run({ voiceNote: 'x' })).rejects.toThrow(/does not name/);
  });

  it('warns about a render nobody approved, and accepts one somebody did', async () => {
    render('ch01');
    expect((await run()).warnings).toEqual(['ch01: not marked approved in Audio Studio']);
    writeFileSync(join(from, 'reviews.json'), '{"chapters":{"ch01":{"approved":true}}}');
    expect((await run()).warnings).toEqual([]);
    writeFileSync(
      join(from, 'reviews.json'),
      '{"chapters":{"ch01":{"approved":true,"audioMtimeNs":1797998441889997328}}}',
    );
    expect((await run()).warnings).toEqual(['ch01: rendered again since it was approved']);
  });

  it('refuses another era, a missing chapter and a project with no renders', async () => {
    await expect(run({ chapters: ['ch99'] })).rejects.toThrow(/no ch99/);
    await expect(run()).rejects.toThrow(/no rendered chapters/);
    writeFileSync(join(from, 'project.json'), '{"sandtable":{"era":"1942-midway"}}');
    await expect(run()).rejects.toThrow(/not a project exported from/);
  });
});

describe('turnTimings', () => {
  const turns = [
    { id: 't001', display_text: 'One. Two.', pause_before_s: 0, duration_s: 10, start_s: 3.5 },
    { id: 't002', display_text: 'Three.', pause_before_s: 0.5, duration_s: 4, start_s: 14 },
  ];
  const starts = (meta: Parameters<typeof turnTimings>[0]) => turnTimings(meta).map((t) => t.start);

  it('adds up the pauses and durations', () => {
    const plain = turns.map(({ start_s: _start, ...t }) => t);
    expect(turnTimings({ turns: plain })).toMatchObject([
      { id: 't001', start: 0, end: 10, sentences: [{ start: 0 }, { start: 5.56, text: 'Two.' }] },
      { id: 't002', start: 10.5, end: 14.5, text: 'Three.' },
    ]);
  });

  it('counts a lead-in only where the imported master has one', () => {
    expect(starts({ turns })).toEqual([3.5, 14]);
    // Music mixed in: import takes the voice-only WAV, which has none.
    expect(starts({ turns, sound_design: {} })).toEqual([0, 10.5]);
  });

  it('refuses a render with no durations', () => {
    expect(() => turnTimings({ turns: [{ id: 't001' }] })).toThrow(/t001 has no duration_s/);
    expect(() => turnTimings({})).toThrow(/no turns/);
  });
});

describe('projectTimings', () => {
  it('reads meta.json, writes nothing, and says when the render is not the recording', async () => {
    const from = join(temp(), 'project');
    exportProject({ era: ERA, out: from });
    expect(() => projectTimings({ era: ERA, from })).toThrow(/no rendered chapters/);
    const dir = join(from, 'renders', 'ch01');
    mkdirSync(dir, { recursive: true });
    const meta = (duration_s: number) =>
      writeFileSync(
        join(dir, 'meta.json'),
        JSON.stringify({ turns: [{ id: 't001', display_text: 'One.', duration_s }] }),
      );
    const cue = readJson<Cue>(
      `content/shared/audio/${cueSlug(ERA, `${ERA}:beat-the-two-clocks`)}/cue.json`,
    );
    meta(cue.duration);
    const [ch01, ...others] = projectTimings({ era: ERA, from });
    expect(others).toEqual([]);
    expect(ch01).toMatchObject({ chapter: 'ch01', beat: `${ERA}:beat-the-two-clocks` });
    expect(ch01).not.toHaveProperty('warning');

    meta(cue.duration + 5);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await main(['timings', '--era', ERA, '--from', from, '--chapter', 'ch01']);
    const printed = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(printed).toMatch(/these are not its times/);
    expect(printed).toMatch(/0\.00 {2}One\./);
    expect(readdirSync(dir)).toEqual(['meta.json']);
    expect(() => projectTimings({ era: ERA, from, chapters: ['ch99'] })).toThrow(/no ch99/);
  });
});

describe('the command line', () => {
  it('names what is missing', async () => {
    await expect(main(['export'])).rejects.toThrow(/--era is required/);
    await expect(main(['import', '--era', ERA])).rejects.toThrow(/--from is required/);
    await expect(main(['export', '--nope'])).rejects.toThrow(/usage/);
    await expect(main([])).rejects.toThrow(/usage/);
  });
});
