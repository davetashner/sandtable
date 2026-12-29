# The score

Background music for the campaign, and recorded readings of its beats and tour
steps, one directory per cue. Policy and the reasoning behind it: [ADR 0008](../../../docs/decisions/0008-audio.md).

## What is in git and what is not

- **Tracked:** one `cue.json` manifest per cue (title, role, duration, loop,
  musical metadata, provenance and credit) and the generated `index.json`.
- **Not tracked:** the WAV master beside the manifest, and the Opus/AAC
  derivatives under `.derived/`. The master is a local staging copy; the
  derivatives live in the S3 assets bucket under the same relative path,
  e.g. `audio/forty-days/.derived/the-clockwork-minute.opus`.

## The pipeline

```bash
npm run audio                 # normalise, transcode, write index.json
npm run audio -- --upload     # …and sync the derivatives to the bucket
npm run audio -- --check      # index covers every manifest (CI)
```

`npm run audio` needs **ffmpeg** on the PATH. CI only runs `--check`, so
ffmpeg is a contributor's tool, not a build dependency.

Music is normalised to **−20 LUFS** integrated and narration to **−16 LUFS**,
both by two-pass EBU R128 `loudnorm` with `linear=true` — matched by gain,
dynamics intact, no compression. The exception is a master whose peaks leave no
room for the gain: `loudnorm` then falls back to riding the level, so leave
headroom in a voice recording. Generated masters arrive far louder and uneven; the pipeline
prints what each one came in at and what it went out at, and warns if a cue
lands more than 1.5 LU from target.

## Narration from Audio Studio

`scripts/narration-bridge.ts` carries an era to Audio Studio, on the Mac Studio,
and brings the readings back. `--era` is the directory under `content/eras/`.

```bash
npm run narration:export -- --era 1941-pearl-harbor
#   writes ~/Studio/projects/sandtable-1941-pearl-harbor (--out, --voice change that)
#   … render, listen and retake in Audio Studio's /audiobooks/ …
npm run narration:import -- --era 1941-pearl-harbor \
  --from ~/Studio/projects/sandtable-1941-pearl-harbor --wire
npm run audio -- --upload     # publish the derivatives, before merging
```

- **Export** writes one chapter per beat and one turn per paragraph. A turn's
  `text` is the prose as printed; `spoken_override` is there when a speech model
  would misread it ("XVII Corps", "0755"). Names are respelled in the project's
  `glossary.json`, which starts from `scripts/lib/narration-glossary.ts`.
- **Timings** (`npm run narration:timings -- --era 1941-pearl-harbor`) prints when
  each paragraph of each render is spoken, for a beat's `mapCues`
  (`docs/authoring.md` §5). It warns when the render is not the recording in use.
- **Exporting again** after a beat changes rewrites that chapter only, and keeps
  its unchanged paragraphs with their retakes. `--force` discards script,
  glossary and settings edits made in Audio Studio. Renders are never touched.
- **Import** takes each rendered chapter's master, writes
  `narration-<era>-<slug>/cue.json` beside a git-ignored copy of it, and runs
  `npm run audio`. `--wire` also sets `narration:` in the beat. `--chapter ch01`
  imports one, and `--no-audio` leaves the encode for later.
- **A reading that is not the page is refused**, because the page is the
  transcript. What is compared is the `spoken_text` in the render's
  `transcript.json`, allowing the respellings in the glossary it was rendered
  with; a render without that record is refused. Respell a name in the glossary.
  `spoken_override` is for the same words written out, and never change a turn's
  `text`.
- **The voice is the one the render names**, not the one the project is cast in
  now. A chapter rendered before a recast has to be rendered again.
- **Dave is credited only on evidence.** Audio Studio makes up a synthetic voice
  when it cannot find the reference clips, so import compares the copies in
  `renders/chNN/voices/` with `~/Studio/voices/dave`, and refuses if there are
  none or any is not Dave's. If the odd one is left from an earlier render,
  delete that `voices/` folder and render again. Another voice, a passage
  recorded in person, or a render that cannot be checked needs `--voice-note`,
  which becomes `provenance.voice`.
- **A cue belongs to one beat.** Import refuses to write over a cue that is not
  already a narration of the same beat.

`npm run audio` keeps the index entry of any cue whose master is not on this
machine, so importing a reading does not need the music masters.

## Layout

```text
audio/
  <slug>/cue.json              the manifest        (tracked)
  <slug>/<master>.wav          local staging only  (ignored)
  <slug>/.derived/*.opus|.m4a  uploaded            (ignored)
  index.json                   what the app reads  (tracked)
```

## Rules

- Provenance is required: tool, model, prompt, excludes, date, licence — and,
  for narration, `voice`: whose it is, read or cloned, and on whose consent. A cue
  whose provenance is a placeholder fails `scripts/check-content.sh`.
- `role: "cue"` is stage music, one at a time. `role: "bed"` is an overlay
  that fades in _under_ the cue and carries a negative `mixDb`.
  `role: "narration"` is a voice reading a beat (`narration` in its front
  matter) or a tour step (`narrationCue`); it never loops, and it reads the
  text on the page.
- Never autoplay, always offer a control, remember the choice, and never
  carry meaning in audio alone.
