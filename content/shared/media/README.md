# Shared media

Photographs, maps and documents referenced by every scenario pack.

## What is in git and what is not

- **Tracked:** one `media.json` manifest per image (provenance, licence, credit,
  caption, colorization notes, placement). The manifest is the source of truth.
- **Not tracked:** the image binaries (`*.png`, `*.jpg`, `*.webp`, …). They live
  in the S3 assets bucket (see decision `sand-a55.4`) under the same
  relative path as the manifest, e.g.
  `media/people/schlieffen-alfred-von/portrait-c1906-colorized.png`.
  A copy beside the manifest on a developer's machine is a local staging copy
  only; `.gitignore` keeps it out of commits.

The media pipeline — `npm run media` (`scripts/media-pipeline.ts`) — makes
WebP derivatives (320/640/1024 px, in a git-ignored `.derived/` beside the
original), writes the attribution manifest the app renders (`index.json`,
tracked), and with `-- --upload` syncs originals and derivatives to the assets
bucket (`/assets/media/<path>`). `MediaFigure` renders every image with its
credit, the colorized label and the way to the original (ADR 0007).

A manifest may also name `original.file` — a copy of the **unaltered original**
beside the colorization, kept out of git the same way. The pipeline derives it
at the same widths, and "show original" then swaps the picture in place
instead of linking out to the archive ([ADR 0012](../../../docs/decisions/0012-photographs.md)).

## Layout

```text
media/
  people/<slug>/                portraits — one directory per Person
  people/<slug>/<file-stem>/    …one directory per image, when a Person has more
                                than one portrait (e.g. moltke-helmuth-von-elder)
  scenes/<yyyy>-<slug>/         group photographs, places, events
  documents/<slug>/             scans of orders, memoranda, maps   (future)
```

A manifest is found by walking for files named exactly `media.json`, so a
directory holds at most one image. A Person photographed at different points in
their life therefore gets a directory per image, named for the file stem; a
Person with a single portrait keeps the flat layout.

## Rules (from the imagery policy, [ADR 0007](../../../docs/decisions/0007-imagery.md))

- Open-licence or public-domain originals only; archive, photographer, date and
  licence recorded per image. Bundesarchiv images are CC-BY-SA — the credit
  string is mandatory and colorizations inherit the licence.
- Colorizations are labelled **colorized (AI-assisted)**, the original is one
  click away, and colour is the only thing changed — nothing added or removed.
- No gore: no dead or mutilated bodies, no atrocity imagery.
- **One picture per beat** ([ADR 0012](../../../docs/decisions/0012-photographs.md)).
  `used_by` records intended placements; two manifests naming the same beat is
  a validator error, as is a Markdown image in a beat body. The beat's picture
  is its `media` hero slot, which is what renders the caption and the credit.
- **Image review & confidence** ([`docs/fact-check.md`](../../../docs/fact-check.md),
  `sand-y0u.7`). Every reviewed manifest carries a top-level `confidence`
  (`high`, `medium`, `low`, or `contested`) and a `review` block recording
  `reviewedOn`, `frameChecked` (true only after looking at the image itself),
  per-dimension `checks` (`caption`, `date`, `identification`, `provenance`,
  `colorization`), and `notes`. The validator refuses a `review` without
  `confidence`, a `high` rating when any check is `low` or `contested`, a
  `low`/`contested` rating without an explanatory note, or a mismatch between
  `colorized` and `checks.colorization`.

## The Phase 1 shot list

[`docs/imagery-phase-1.md`](../../../docs/imagery-phase-1.md) records what the
1914 pack's imagery covers, what it still lacks, and what was rejected and why —
including the licence and provenance calls that kept particular photographs out.
[`docs/image-review-phase-1.md`](../../../docs/image-review-phase-1.md) records
the visual fact-check review of all 90 Phase 1 / WWI manifests. Read both
before going looking for images: the gaps and caveats are documented so nobody
has to find them twice.
