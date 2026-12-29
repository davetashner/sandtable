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
npm run audio -- --check      # index answers for every manifest
```

`npm run audio` needs **ffmpeg** on the PATH. CI only runs `--check`, so
ffmpeg is a contributor's tool, not a build dependency.

Music is normalised to **−20 LUFS** integrated, narration and archival speech to **−16 LUFS**,
both by two-pass EBU R128 `loudnorm` with `linear=true` — matched by gain,
dynamics intact, no compression. The exception is a master whose peaks leave no
room for the gain: `loudnorm` then falls back to riding the level, so leave
headroom in a voice recording. Generated masters arrive far louder and uneven; the pipeline
prints what each one came in at and what it went out at, and warns if a cue
lands more than 1.5 LU from target. For music the target includes its `mixDb`
trim. A voice has to land within 1.5 LU of −16 LUFS whatever its `mixDb`.

`--check` and `--upload` refuse an `index.json` that differs from a manifest in
role, licence, credit, archival recordings or anything else copied from it, is
more than 0.5 s from its `duration`, names a file encoded from another master,
or has a cue outside those loudness limits. `--upload` also refuses a file that
is not the size the index recorded.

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
- **An archival recording is not the narrator.** Turns marked `kind: "archival"`
  are left out of the check against the page and of the check on Dave's voice.
  They are held to `archival-audio.json` instead (below).
- **A cue belongs to one beat.** Import refuses to write over a cue that is not
  already a narration of the same beat.

`--upload` sends only the take each `cue.json` names. Earlier takes left in
`.derived/` are passed over. If there is an encoded file that no manifest
accounts for, such as one whose `cue.json` was deleted, nothing is uploaded until
the manifest is restored or the file is deleted.

`npm run audio` encodes a cue again if either derivative is not the size the
index recorded, because the loudness there was measured on that file.

It keeps the index entry of any cue whose master is not on this machine, so importing a reading does not need the music masters.

## Historical recordings

`content/eras/<era>/archival-audio.json` lists recordings to splice into the
narration, as an array:

| Field                                                  | What it says                                                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `id`, `beatId`                                         | a slug for the recording, and the beat it goes in                                               |
| `afterTurnId` or `afterTextMatch`                      | the turn it follows (`t002`, or `__end__`), or words of that turn, not a date or number (below) |
| `file`                                                 | its plain relative path in the Audio Studio project's `archival/` directory; never committed    |
| `trimStartSec`, `trimDurationSec`                      | the part to use                                                                                 |
| `vintageEq`, `gainOffsetDb`, `fadeInSec`, `fadeOutSec` | how it sounds; on, −1 dB from the narration, 0.3 and 0.45 when absent                           |
| `pauseBeforeSec`, `pauseAfterSec`                      | the silence round it; 1.3 and 1.5 when absent                                                   |
| `title`, `speaker`, `date`, `source`                   | what it is, who speaks, when it was made, and the archive as credited                           |
| `archiveUrl`, `licence`                                | the `https://` page of the archive record, and the public-domain basis it states                |
| `transcript`, `language`, `translation`                | the words verbatim, their BCP 47 language, and English where they are not                       |

Open the archive's page and listen to the recording before writing any of the
last three rows. Only the public domain clears a recording, so CC BY, CC BY-SA
and the Open Government Licence are refused, as is "Public domain" with no
basis. `licence` must be one of the statements in
`src/packs/validate/archival.ts`, such as `CC0 1.0`, `Public Domain Mark 1.0`,
`PD-USGov` or `Public domain: a work of the US government`. If the archive's
page supports none of them, leave the recording out. `Public domain: published
before 1923` is refused for a recording whose `date` is 1923 or later, and
`Public domain: copyright expired` for one made in 1926 or later, which US law
still protects. A placeholder such as `TBD` or `UNKNOWN` is refused in every one
of these fields, and in the `title`, `credit` and `provenance` of the cue. If the archive does not
name the speaker, say so in words: "Unidentified announcer".

- **`afterTextMatch` must be the same in print and aloud.** Audio Studio looks
  for it in the prose as printed when it renders and in `spoken_override` when it
  re-stitches, and puts a clip it cannot place at the end of the chapter. Export
  refuses words that do not find the same turn both ways, such as "0600" or "oh
  six hundred". Use other words, or `afterTurnId`.
- **Export** writes each one into its chapter as an `archival_clips` entry, the
  form `tools/archival_clips.py` reads. Exporting again keeps any field changed
  in Audio Studio, any clip added there, and the absence of one deleted there.
  Recordings that follow the same turn play in the order listed here, unless
  they were put in another order in Audio Studio.
- **Import** works out when each is heard from the pauses and lengths in the
  render, and writes them to the cue as `archivalClips`. `npm run audio` copies
  them from there to `index.json`. Import refuses a recording the list does not
  have, one cut from another file or from a file the render does not name, and
  one with another title, speaker, date, source or transcript. If you change a
  trim in Audio Studio, import refuses the recording until `trimStartSec` and
  `trimDurationSec` here say the same; write the transcript of the new part with
  them, then export and render again. A render older than its chapter's script is refused too.
- **The part used has to be on record.** Audio Studio keeps each stretch it cuts
  in `renders/chNN/archival_cache/`, named from the file, the trims and the
  fades. Import works out that name from the script and from the recording in
  `archival/`, and refuses if there is no such stretch or if there is any other
  of the same recording. After changing a trim, a fade or the recording, delete
  that `archival_cache/` folder and re-stitch.
- Import also refuses a render whose `transcript.json` and `meta.json` differ on
  what a recording is, or on the length of any turn or pause. It warns about a
  recording that was left out or landed after another turn.
- While one is heard the player shows who is speaking, the archive, the
  transcript and the translation.

A recording can also stand alone, on a document card: a cue with
`role: "archival"`, named by the document's `audio`. It needs `archivalClips`
too, with at least one entry saying what is heard, and a `provenance.licence`
that is one of the same public-domain statements. `npm run audio` refuses to
encode, check or upload anything while a cue breaks these rules. With the master
here it holds each clip to the master's own length, not the manifest's, and it
stops if it cannot measure the loudness of what it encoded. Music
(`cue` and `bed`) cannot have `archivalClips`, because nothing on screen would
say who is speaking.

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
